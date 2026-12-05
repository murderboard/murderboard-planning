import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProject, openDb, type OpenedDb } from '@murderboard/core';
import { createApp } from '../src/app';
import { registerMcpRoutes } from '../src/mcp';

const RESOURCE = 'https://plot.example/mcp';
let opened: OpenedDb;

const tokens: Record<string, string> = { 'good-token': 'user_me', 'stranger-token': 'user_other' };

function build(readOnly = false) {
  const app = createApp(opened.db);
  registerMcpRoutes(app, opened.db, {
    resourceUrl: RESOURCE,
    isAllowed: async (id) => id === 'user_me',
    readOnly,
    verifyToken: async (token) => {
      const userId = tokens[token];
      return userId ? { token, clientId: 'claude', scopes: ['profile'], expiresAt: Math.floor(Date.now() / 1000) + 600, extra: { userId } } : undefined;
    },
  });
  return app;
}

const rpc = (app: ReturnType<typeof build>, token: string | null, method: string, params: object = {}) =>
  app.request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });

async function toolNames(res: Response): Promise<string[]> {
  const body = await res.text();
  const json = body.startsWith('{') ? body : (body.split('\n').find((l) => l.startsWith('data:')) ?? '').slice(5);
  return (JSON.parse(json).result.tools as { name: string }[]).map((t) => t.name);
}

beforeEach(async () => {
  opened = await openDb(':memory:');
  await createProject(opened.db, { title: 'Test mystery' });
});
afterEach(async () => {
  await opened.close();
});

describe('hosted MCP endpoint', () => {
  it('asks for sign-in without a token, and points to where to get one', async () => {
    const res = await rpc(build(), null, 'tools/list');
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/mcp');
  });

  it('rejects a token that is not valid', async () => {
    expect((await rpc(build(), 'nope', 'tools/list')).status).toBe(401);
  });

  it('refuses a signed-in person who is not on the allowlist', async () => {
    const res = await rpc(build(), 'stranger-token', 'tools/list');
    expect(res.status).toBe(403);
  });

  it('lists tools for the allowed person, with no way to delete anything', async () => {
    const res = await rpc(build(), 'good-token', 'tools/list');
    expect(res.status).toBe(200);
    const names = await toolNames(res);
    expect(names).toContain('get_outline');
    expect(names).toContain('create_card');
    expect(names.filter((n) => /delete|remove/.test(n))).toEqual([]);
  });

  it('offers only the read tools when read-only', async () => {
    const names = await toolNames(await rpc(build(true), 'good-token', 'tools/list'));
    expect(names).toContain('get_outline');
    expect(names).not.toContain('create_card');
  });

  it('publishes protected resource metadata that names this resource', async () => {
    const res = await build().request('/.well-known/oauth-protected-resource/mcp');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { resource: string }).resource).toBe(RESOURCE);
  });

  it('runs a tool for the allowed person', async () => {
    const res = await rpc(build(), 'good-token', 'tools/call', { name: 'list_projects', arguments: {} });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Test mystery');
  });
});
