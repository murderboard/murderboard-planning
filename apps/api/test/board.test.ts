import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type BoardData, type Card, type OpenedDb, type ProjectTree } from '@murderboard/core';
import { createApp } from '../src/app';

let opened: OpenedDb;
let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  opened = await openDb(':memory:');
  app = createApp(opened.db);
});
afterEach(() => opened.close());

async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as T };
}

async function setup() {
  const tree = (await call<ProjectTree>('POST', '/api/projects', { title: 'M' })).body;
  const pid = tree.project.id;
  const act = tree.structure[0]!.node;
  const chapters: string[] = [];
  for (const title of ['Ch 1', 'Ch 2', 'Ch 3']) {
    chapters.push((await call<{ node: { id: string } }>('POST', `/api/projects/${pid}/nodes`, { parentId: act.id, kind: 'chapter', title })).body.node.id);
  }
  const mk = async (name: string) => (await call<{ card: Card }>('POST', `/api/projects/${pid}/cards`, { type: 'suspect', name })).body.card;
  const a = await mk('A');
  const b = await mk('B');
  for (const c of [a, b]) await call('POST', '/api/beats', { targetType: 'card', targetId: c.id, nodeId: chapters[0], kind: 'introduce' });
  return { pid, chapters, a, b };
}

describe('board api', () => {
  it('pins cards per chapter and carries positions forward', async () => {
    const { pid, chapters, a } = await setup();
    expect((await call('PUT', `/api/projects/${pid}/layout`, { scopeNodeId: chapters[0], cardId: a.id, x: 100, y: 120 })).status).toBe(200);
    expect((await call('PUT', `/api/projects/${pid}/layout`, { scopeNodeId: chapters[2], cardId: a.id, x: 300, y: 40 })).status).toBe(200);

    const at = async (i: number) => (await call<BoardData>('GET', `/api/projects/${pid}/board?scope=${chapters[i]}`)).body.cards.find((c) => c.card.id === a.id)!;
    expect(await at(0)).toMatchObject({ x: 100, y: 120, source: 'pinned' });
    expect(await at(1)).toMatchObject({ x: 100, y: 120, source: 'inherited' });
    expect(await at(2)).toMatchObject({ x: 300, y: 40, source: 'pinned' });

    await call('DELETE', `/api/projects/${pid}/layout?scope=${chapters[2]}&cardId=${a.id}`);
    expect(await at(2)).toMatchObject({ x: 100, y: 120, source: 'inherited' });
  });

  it('serves the overview and pins it separately', async () => {
    const { pid, a } = await setup();
    await call('PUT', `/api/projects/${pid}/layout`, { scopeNodeId: null, cardId: a.id, x: 7, y: 8 });
    const overview = (await call<BoardData>('GET', `/api/projects/${pid}/board?scope=overview`)).body;
    expect(overview.scopeTitle).toBe('Overview');
    expect(overview.cards.find((c) => c.card.id === a.id)).toMatchObject({ x: 7, y: 8, source: 'pinned' });
    expect((await call<BoardData>('GET', `/api/projects/${pid}/board`)).body.scopeNodeId).toBeNull();
  });

  it('connects cards, reveals the link at a chapter, and edits or deletes it', async () => {
    const { pid, chapters, a, b } = await setup();
    const created = await call<{ connection: { id: string } }>('POST', `/api/projects/${pid}/connections`, { fromCardId: a.id, toCardId: b.id, type: 'implicates', label: 'Same ring' });
    expect(created.status).toBe(201);
    const id = created.body.connection.id;
    const boardAt = async (i: number) => (await call<BoardData>('GET', `/api/projects/${pid}/board?scope=${chapters[i]}`)).body;

    expect((await boardAt(1)).connections).toHaveLength(0);
    expect((await call('PUT', `/api/connections/${id}/reveal`, { nodeId: chapters[1] })).status).toBe(200);
    expect((await boardAt(0)).connections).toHaveLength(0);
    expect((await boardAt(1)).connections[0]!.connection.label).toBe('Same ring');

    expect((await call('PATCH', `/api/connections/${id}`, { type: 'alibi', readerShouldInfer: true })).status).toBe(200);
    expect((await boardAt(1)).connections[0]!.connection).toMatchObject({ type: 'alibi', readerShouldInfer: true });
    expect((await call('DELETE', `/api/connections/${id}`)).status).toBe(200);
    expect((await boardAt(2)).connections).toEqual([]);
  });

  it('returns useful errors', async () => {
    const { pid, a, chapters } = await setup();
    const act = ((await call<ProjectTree>('GET', `/api/projects/${pid}`)).body).structure[0]!.node.id;
    expect((await call('GET', `/api/projects/${pid}/board?scope=${act}`)).status).toBe(400);
    expect((await call('GET', `/api/projects/${pid}/board?scope=nope`)).status).toBe(404);
    expect((await call('PUT', `/api/projects/${pid}/layout`, { scopeNodeId: chapters[0], cardId: a.id, x: 'left', y: 1 })).status).toBe(400);
    expect((await call('PUT', `/api/projects/${pid}/layout`, { scopeNodeId: chapters[0], x: 1, y: 1 })).status).toBe(400);
    expect((await call('POST', `/api/projects/${pid}/connections`, { fromCardId: a.id, toCardId: a.id })).status).toBe(400);
    expect((await call('PATCH', '/api/connections/nope', { label: 'x' })).status).toBe(404);
  });
});
