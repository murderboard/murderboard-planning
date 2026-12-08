import { createClerkClient, verifyToken } from '@clerk/backend';
import type { MiddlewareHandler } from 'hono';

/** Turns a session token into who is signed in, or null when it isn't valid or isn't allowed. */
export type Authenticator = (token: string) => Promise<{ userId: string } | null>;

export interface ClerkAuthConfig {
  secretKey: string;
  /** Clerk user ids allowed in (comma separated in the environment). */
  allowedUserIds?: string[];
  /** Email addresses allowed in. Needs one extra lookup per user, cached. */
  allowedEmails?: string[];
  /** Clerk's public JWT key (PEM). With it, sessions are checked here without a network call to Clerk. */
  jwtKey?: string;
  /** How long to wait for Clerk when checking a session (milliseconds). */
  verifyTimeoutMs?: number;
  /** For tests: stand-ins for Clerk's verification and user lookup. */
  verify?: (token: string) => Promise<{ sub: string }>;
  emailsOf?: (userId: string) => Promise<string[]>;
}

/** Clerk couldn't be asked who this is, so we don't know whether they're allowed. Not the same as "no". */
export class AuthUnavailableError extends Error {
  constructor() {
    super('Could not check sign-in right now.');
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AuthUnavailableError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const list = (value: string | undefined) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Reads the allowlist and Clerk keys from the environment. Returns null when Clerk isn't configured. */
export function clerkConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ClerkAuthConfig | null {
  if (!env.CLERK_SECRET_KEY) return null;
  return { secretKey: env.CLERK_SECRET_KEY, ...(env.CLERK_JWT_KEY ? { jwtKey: env.CLERK_JWT_KEY } : {}), allowedUserIds: list(env.ALLOWED_USER_IDS), allowedEmails: list(env.ALLOWED_EMAILS).map((e) => e.toLowerCase()) };
}

/**
 * Whether a Clerk user is on the allowlist. An empty allowlist lets nobody in: signing in with Clerk alone
 * is not enough, because anyone could create a Clerk account.
 */
export function clerkAllowlist(config: ClerkAuthConfig): (userId: string) => Promise<boolean> {
  const ids = new Set(config.allowedUserIds ?? []);
  const emails = new Set((config.allowedEmails ?? []).map((e) => e.toLowerCase()));
  const clerk = config.emailsOf ? null : createClerkClient({ secretKey: config.secretKey });
  const emailsOf =
    config.emailsOf ??
    (async (userId: string) => {
      const user = await clerk!.users.getUser(userId);
      // Only verified addresses count; an unverified one proves nothing.
      return user.emailAddresses.filter((e) => e.verification?.status === 'verified').map((e) => e.emailAddress);
    });
  const allowedCache = new Map<string, number>();

  return async (userId) => {
    if (ids.has(userId)) return true;
    if (emails.size === 0) return false;
    const cachedUntil = allowedCache.get(userId);
    if (cachedUntil && cachedUntil > Date.now()) return true;
    try {
      if ((await emailsOf(userId)).some((e) => emails.has(e.toLowerCase()))) {
        allowedCache.set(userId, Date.now() + 10 * 60_000);
        return true;
      }
    } catch (err) {
      // Not a refusal: Clerk didn't answer. Saying "not allowed" here would lock the owner out on a blip.
      console.error(`Could not look up the email addresses for ${userId}:`, err);
      throw new AuthUnavailableError();
    }
    console.warn(`Refused ${userId}: no allowed user id or verified email matches. Add the id to ALLOWED_USER_IDS to let them in.`);
    return false;
  };
}

/** Verify a Clerk session token and check the person is on the allowlist. */
export function clerkAuthenticator(config: ClerkAuthConfig): Authenticator {
  const isAllowed = clerkAllowlist(config);
  const verify = config.verify ?? (async (token: string) => verifyToken(token, { secretKey: config.secretKey, ...(config.jwtKey ? { jwtKey: config.jwtKey } : {}) }));
  return async (token) => {
    let userId: string;
    try {
      // Checking a session may need a call out to Clerk (unless CLERK_JWT_KEY is set). Don't wait on it forever.
      userId = (await withTimeout(verify(token), config.verifyTimeoutMs ?? 8000)).sub;
    } catch (err) {
      if (err instanceof AuthUnavailableError) {
        console.error('Clerk did not answer in time while checking a session.');
        throw err;
      }
      return null;
    }
    return (await isAllowed(userId)) ? { userId } : null;
  };
}

/** The session token: a Bearer header, or Clerk's `__session` cookie (which is what images and downloads carry). */
export function tokenFrom(headers: { authorization?: string | undefined; cookie?: string | undefined }): string | null {
  const bearer = /^Bearer\s+(.+)$/i.exec(headers.authorization ?? '');
  if (bearer) return bearer[1]!.trim();
  for (const part of (headers.cookie ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === '__session' && rest.length) return decodeURIComponent(rest.join('='));
  }
  return null;
}

/** Everything under /api needs a signed-in, allowed person, except the health check. */
export function requireAuth(authenticate: Authenticator | null): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.path === '/api/health') return next();
    // Closed by default: hosted without auth configured refuses everything rather than serving it open.
    if (!authenticate) return c.json({ error: 'Sign-in is not configured on this server.' }, 503);
    const token = tokenFrom({ authorization: c.req.header('authorization'), cookie: c.req.header('cookie') });
    let who: { userId: string } | null = null;
    try {
      who = token ? await authenticate(token) : null;
    } catch (err) {
      if (err instanceof AuthUnavailableError) return c.json({ error: 'Could not check your sign-in just now. Try again in a moment.' }, 503);
      throw err;
    }
    if (!who) return c.json({ error: token ? 'Not allowed.' : 'Sign in required.' }, token ? 403 : 401);
    c.set('userId' as never, who.userId as never);
    return next();
  };
}
