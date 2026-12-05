import { createClerkClient } from '@clerk/backend';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { generateProtectedResourceMetadata, mcpAuth, streamableHttpHandler, type McpAuthOptions } from '@clerk/mcp-tools/hono';
import { fetchAuthorizationServerMetadata } from '@clerk/mcp-tools/server';
import { createServer } from '@murderboard/mcp';
import type { Db } from '@murderboard/core';
import { Hono } from 'hono';
import { AuthUnavailableError } from './auth';
import { cors } from 'hono/cors';

export interface McpRouteOptions {
  /** The exact public URL of the MCP endpoint, e.g. https://plothack.com/mcp. It is also the token audience. */
  resourceUrl: string;
  /** Whether a signed-in Clerk user may use the plan (the same allowlist as the app). */
  isAllowed: (userId: string) => Promise<boolean>;
  /** Leave out the tools that change the plan. */
  readOnly?: boolean;
  /** Clerk keys, used to verify OAuth access tokens. */
  clerk?: { secretKey: string; publishableKey: string };
  /** For tests: stand-in for Clerk's token verification, and the authorization server it names. */
  authServerUrl?: string;
  verifyToken?: (token: string) => Promise<AuthInfo | undefined>;
}

/**
 * Serve the MCP server over HTTPS for claude.ai on the web and the mobile apps. Claude signs in through Clerk's
 * OAuth, and every call carries an access token for this exact URL. The allowlist is checked on top of that,
 * because anyone can create a Clerk account. The same safeguards as the local server apply: nothing can be
 * deleted and published content can't be changed.
 */
export function registerMcpRoutes(app: Hono, db: Db, options: McpRouteOptions): void {
  const url = new URL(options.resourceUrl);
  const authOptions = {
    resourceUrl: options.resourceUrl,
    requiredScopes: ['profile'],
    // Nothing is public: not even the tool list is shown without a token.
    discoverable: false,
    ...(options.verifyToken
      ? { verifyToken: options.verifyToken }
      : { clerkClient: createClerkClient({ secretKey: options.clerk!.secretKey, publishableKey: options.clerk!.publishableKey }) }),
  } satisfies McpAuthOptions;
  const corsMiddleware = cors({ origin: '*', exposeHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'] });
  app.use(url.pathname, corsMiddleware);
  app.use('/.well-known/*', corsMiddleware);

  // Tells Claude which authorization server (Clerk) to sign in with. Uses the keys we were given rather than guessing the environment.
  const properties = { scopes_supported: ['profile'] };
  app.get(`/.well-known/oauth-protected-resource${url.pathname}`, (c) =>
    c.json(
      generateProtectedResourceMetadata(
        options.clerk
          ? { resourceUrl: options.resourceUrl, publishableKey: options.clerk.publishableKey, properties }
          : { resourceUrl: options.resourceUrl, authServerUrl: options.authServerUrl ?? 'https://auth.example', properties },
      ),
    ),
  );
  // Older MCP clients look for the authorization server's details here.
  if (options.clerk) {
    const key = options.clerk.publishableKey;
    app.get('/.well-known/oauth-authorization-server', async (c) => {
      try {
        return c.json(await fetchAuthorizationServerMetadata({ publishableKey: key }));
      } catch {
        return c.json({ error: 'Could not reach the sign-in service.' }, 502);
      }
    });
  }

  app.all(
    url.pathname,
    mcpAuth(authOptions),
    async (c, next) => {
      const info = c.get('mcpAuth' as never) as AuthInfo | undefined;
      const userId = info?.extra?.userId;
      if (typeof userId !== 'string') return c.json({ error: 'Not allowed.' }, 403);
      try {
        if (!(await options.isAllowed(userId))) return c.json({ error: 'Not allowed.' }, 403);
      } catch (err) {
        if (err instanceof AuthUnavailableError) return c.json({ error: 'Could not check sign-in just now. Try again in a moment.' }, 503);
        throw err;
      }
      return next();
    },
    streamableHttpHandler(() => createServer(db, { readOnly: options.readOnly ?? false }), WebStandardStreamableHTTPServerTransport),
  );
}
