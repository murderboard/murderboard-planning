import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Card, type OpenedDb, type ProjectTree } from '@murderboard/core';
import { createApp } from '../src/app';

let opened: OpenedDb;
beforeEach(async () => {
  opened = await openDb(':memory:');
});
afterEach(() => opened.close());

type App = ReturnType<typeof createApp>;
async function call<T = Record<string, unknown>>(app: App, method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as T };
}

async function planned(app: App) {
  const tree = (await call<ProjectTree>(app, 'POST', '/api/projects', { title: 'The Orchard' })).body;
  const pid = tree.project.id;
  const act = tree.structure[0]!.node;
  const ch = (await call<{ node: { id: string } }>(app, 'POST', `/api/projects/${pid}/nodes`, { parentId: act.id, kind: 'chapter', title: 'Ch 1' })).body.node.id;
  const card = (await call<{ card: Card }>(app, 'POST', `/api/projects/${pid}/cards`, { type: 'suspect', name: 'Theo', privateNotes: 'SECRET NOTE: Theo did it' })).body.card;
  const fact = (await call<{ fact: { id: string } }>(app, 'POST', `/api/cards/${card.id}/facts`, { surfaceText: 'Seen at the gate', trueText: 'SECRET TRUTH: he forged the key', tag: 'misleading' })).body.fact;
  await call(app, 'POST', '/api/beats', { targetType: 'card', targetId: card.id, nodeId: ch, kind: 'introduce' });
  await call(app, 'POST', '/api/beats', { targetType: 'fact', targetId: fact.id, nodeId: ch, kind: 'surface' });
  return { pid, ch };
}

describe('share links', () => {
  it('opens published boards for anyone with the link, and shows nothing the reader has not seen', async () => {
    const app = createApp(opened.db, {});
    const { pid, ch } = await planned(app);
    await call(app, 'POST', `/api/nodes/${ch}/publish`);
    const { status, body } = await call<{ share: { id: string; token: string; label: string | null } }>(app, 'POST', `/api/projects/${pid}/shares`, { label: 'Beta readers' });
    expect(status).toBe(201);
    expect(body.share.token.length).toBeGreaterThanOrEqual(40);

    const page = await app.request(`/s/${body.share.token}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(page.headers.get('cache-control')).toBe('no-store');
    const html = await page.text();
    expect(html).toContain('Theo');
    expect(html).toContain('Seen at the gate');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toContain('SECRET');
  });

  it('lists links, and stops working once revoked, looking the same as an unknown link', async () => {
    const app = createApp(opened.db, {});
    const { pid } = await planned(app);
    const a = (await call<{ share: { id: string; token: string } }>(app, 'POST', `/api/projects/${pid}/shares`, {})).body.share;
    const b = (await call<{ share: { id: string; token: string } }>(app, 'POST', `/api/projects/${pid}/shares`, { label: 'Editor' })).body.share;
    expect(a.token).not.toBe(b.token);
    expect((await call<{ shares: { id: string; label: string | null }[] }>(app, 'GET', `/api/projects/${pid}/shares`)).body.shares.map((s) => s.label)).toEqual([null, 'Editor']);

    expect((await call(app, 'DELETE', `/api/shares/${a.id}`)).status).toBe(200);
    expect((await call(app, 'DELETE', `/api/shares/${a.id}`)).status).toBe(200);
    expect((await call(app, 'DELETE', '/api/shares/nope')).status).toBe(404);
    const revoked = await app.request(`/s/${a.token}`);
    const unknown = await app.request('/s/' + 'x'.repeat(43));
    expect(revoked.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await revoked.text()).toBe(await unknown.text());
    expect((await app.request(`/s/${b.token}`)).status).toBe(200);
    expect((await call<{ shares: unknown[] }>(app, 'GET', `/api/projects/${pid}/shares`)).body.shares).toHaveLength(1);
    expect((await app.request('/s/short')).status).toBe(404);
  });

  it('validates input and the project', async () => {
    const app = createApp(opened.db, {});
    const { pid } = await planned(app);
    expect((await call(app, 'POST', '/api/projects/nope/shares', {})).status).toBe(404);
    expect((await call(app, 'POST', `/api/projects/${pid}/shares`, { label: 5 })).status).toBe(400);
    expect((await call(app, 'POST', `/api/projects/${pid}/shares`, { label: 'x'.repeat(81) })).status).toBe(400);
  });

  it('is public while the rest of the API stays behind sign-in', async () => {
    const open = createApp(opened.db, {});
    const { pid, ch } = await planned(open);
    await call(open, 'POST', `/api/nodes/${ch}/publish`);
    const token = (await call<{ share: { token: string } }>(open, 'POST', `/api/projects/${pid}/shares`, {})).body.share.token;

    const locked = createApp(opened.db, { authenticate: async (t) => (t === 'me' ? { userId: 'u' } : null), requireAuth: true });
    expect((await locked.request(`/s/${token}`)).status).toBe(200);
    expect((await locked.request(`/api/projects/${pid}/shares`)).status).toBe(401);
    expect((await locked.request(`/api/projects/${pid}/shares`, { method: 'POST' })).status).toBe(401);
    expect((await locked.request('/api/shares/x', { method: 'DELETE' })).status).toBe(401);
    expect((await locked.request(`/api/projects/${pid}/shares`, { headers: { authorization: 'Bearer me' } })).status).toBe(200);
  });

  it('goes away with its project', async () => {
    const app = createApp(opened.db, {});
    const { pid } = await planned(app);
    const token = (await call<{ share: { token: string } }>(app, 'POST', `/api/projects/${pid}/shares`, {})).body.share.token;
    await opened.query('DELETE FROM projects WHERE id = $1', [pid]);
    expect((await app.request(`/s/${token}`)).status).toBe(404);
  });
});
