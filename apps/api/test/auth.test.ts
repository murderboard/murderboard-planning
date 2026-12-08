import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type OpenedDb } from '@murderboard/core';
import { createApp } from '../src/app';
import { AuthUnavailableError, clerkAuthenticator, clerkConfigFromEnv, tokenFrom } from '../src/auth';

let opened: OpenedDb;
beforeEach(async () => {
  opened = await openDb(':memory:');
});
afterEach(() => opened.close());

const verify = async (token: string) => {
  if (token.startsWith('good-')) return { sub: token.slice(5) };
  throw new Error('bad token');
};
const authenticate = (extra: Partial<Parameters<typeof clerkAuthenticator>[0]> = {}) =>
  clerkAuthenticator({ secretKey: 'sk', verify, emailsOf: async (id) => (id === 'user_christina' ? ['Christina@example.com'] : ['x@example.com']), ...extra });

describe('reading the token', () => {
  it('takes a Bearer header or the __session cookie, header first', () => {
    expect(tokenFrom({ authorization: 'Bearer abc' })).toBe('abc');
    expect(tokenFrom({ cookie: 'a=1; __session=tok%2Eone; b=2' })).toBe('tok.one');
    expect(tokenFrom({ authorization: 'Bearer h', cookie: '__session=c' })).toBe('h');
    expect(tokenFrom({ cookie: 'other=1' })).toBeNull();
    expect(tokenFrom({})).toBeNull();
  });
});

describe('the allowlist', () => {
  it('lets in an allowed user id, and refuses everyone else', async () => {
    const a = authenticate({ allowedUserIds: ['user_christina'] });
    expect(await a('good-user_christina')).toEqual({ userId: 'user_christina' });
    expect(await a('good-user_other')).toBeNull();
    expect(await a('forged')).toBeNull();
  });

  it('matches verified emails case-insensitively, and an empty allowlist lets nobody in', async () => {
    const byEmail = authenticate({ allowedEmails: ['christina@example.com'] });
    expect(await byEmail('good-user_christina')).toEqual({ userId: 'user_christina' });
    expect(await byEmail('good-user_other')).toBeNull();
    const nobody = authenticate({});
    expect(await nobody('good-user_christina')).toBeNull();
  });

  it('says it could not check, rather than refusing, when the email lookup fails', async () => {
    const a = authenticate({ allowedEmails: ['christina@example.com'], emailsOf: async () => { throw new Error('clerk down'); } });
    await expect(a('good-user_christina')).rejects.toBeInstanceOf(AuthUnavailableError);
  });

  it('says it could not check when Clerk never answers a session check', async () => {
    const a = clerkAuthenticator({ secretKey: 'sk', allowedUserIds: ['user_christina'], verify: () => new Promise(() => {}), verifyTimeoutMs: 50 });
    await expect(a('anything')).rejects.toBeInstanceOf(AuthUnavailableError);
  });

  it('answers 503 (try again) instead of 403 when the check could not be made', async () => {
    const authenticate503 = async () => {
      throw new AuthUnavailableError();
    };
    const app = createApp(opened.db, { authenticate: authenticate503, requireAuth: true });
    const res = await app.request('/api/projects', { headers: { authorization: 'Bearer anything' } });
    expect(res.status).toBe(503);
  });

  it('reads its settings from the environment', () => {
    expect(clerkConfigFromEnv({})).toBeNull();
    expect(clerkConfigFromEnv({ CLERK_SECRET_KEY: 'sk', ALLOWED_USER_IDS: 'a, b', ALLOWED_EMAILS: 'X@y.com' })).toMatchObject({ allowedUserIds: ['a', 'b'], allowedEmails: ['x@y.com'] });
  });
});

describe('the API behind sign-in', () => {
  const app = () => createApp(opened.db, { authenticate: authenticate({ allowedUserIds: ['user_christina'] }), requireAuth: true });

  it('turns away requests without a session, with a bad one, or from someone not on the list', async () => {
    const a = app();
    expect((await a.request('/api/projects')).status).toBe(401);
    expect((await a.request('/api/projects', { headers: { authorization: 'Bearer forged' } })).status).toBe(403);
    expect((await a.request('/api/projects', { headers: { authorization: 'Bearer good-user_other' } })).status).toBe(403);
    expect((await a.request('/api/projects', { method: 'POST', body: JSON.stringify({ title: 'X' }) })).status).toBe(401);
  });

  it('lets in the allowed user by header or by cookie, and keeps the health check open', async () => {
    const a = app();
    expect((await a.request('/api/projects', { headers: { authorization: 'Bearer good-user_christina' } })).status).toBe(200);
    expect((await a.request('/api/projects', { headers: { cookie: '__session=good-user_christina' } })).status).toBe(200);
    expect((await a.request('/api/health')).status).toBe(200);
  });

  it('protects files, downloads and exports too', async () => {
    const a = app();
    for (const path of ['/api/files/boards/a.png', '/api/projects/x/export.zip', '/api/projects/x/boards.zip', '/api/snapshots/x/board.png', '/api/projects/x/interactive.html']) {
      expect((await a.request(path)).status, path).toBe(401);
    }
  });

  it('is closed when it must have sign-in but none is configured', async () => {
    const closed = createApp(opened.db, { requireAuth: true });
    expect((await closed.request('/api/projects')).status).toBe(503);
    expect((await closed.request('/api/health')).status).toBe(200);
  });

  it('stays open for the local tool, which has no sign-in', async () => {
    expect((await createApp(opened.db, {}).request('/api/projects')).status).toBe(200);
  });
});
