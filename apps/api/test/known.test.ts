import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Card, type CardDetail, type KnownData, type OpenedDb, type ProjectTree } from '@murderboard/core';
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
  const ch: string[] = [];
  for (const title of ['Ch 1', 'Ch 2', 'Ch 3']) ch.push((await call<{ node: { id: string } }>('POST', `/api/projects/${pid}/nodes`, { parentId: act.id, kind: 'chapter', title })).body.node.id);
  const card = (await call<{ card: Card }>('POST', `/api/projects/${pid}/cards`, { type: 'evidence', name: 'Note', privateNotes: undefined })).body.card;
  await call('PATCH', `/api/cards/${card.id}`, { privateNotes: 'Jr. wrote it' });
  const fact = (await call<{ fact: { id: string } }>('POST', `/api/cards/${card.id}/facts`, { surfaceText: 'Sr. wrote it', trueText: 'Jr. wrote it', tag: 'misleading' })).body.fact;
  const beat = (nodeId: string, kind: string, targetType: string, targetId: string, extra = {}) => call('POST', '/api/beats', { targetType, targetId, nodeId, kind, ...extra });
  await beat(ch[0]!, 'introduce', 'card', card.id, { audience: 'both' });
  await beat(ch[1]!, 'surface', 'fact', fact.id, { audience: 'reader' });
  await beat(ch[2]!, 'reframe', 'fact', fact.id);
  return { pid, ch, card, fact };
}

describe('known api', () => {
  it('serves what the reader knows at a chapter without the answer key', async () => {
    const { pid, ch } = await setup();
    const k = (await call<KnownData>('GET', `/api/projects/${pid}/known?scope=${ch[1]}&audience=reader`)).body;
    expect(k.cards[0]!.facts[0]).toMatchObject({ phase: 'known', text: 'Sr. wrote it' });
    expect(JSON.stringify(k)).not.toMatch(/Jr\. wrote it|privateNotes|misleading/);
    expect((await call<KnownData>('GET', `/api/projects/${pid}/known?scope=${ch[2]}`)).body.cards[0]!.facts[0]).toMatchObject({ phase: 'reframed', text: 'Jr. wrote it' });
  });

  it('separates protagonist knowledge and supports the whole story', async () => {
    const { pid, ch } = await setup();
    const p = (await call<KnownData>('GET', `/api/projects/${pid}/known?scope=${ch[1]}&audience=protagonist`)).body;
    expect(p.cards[0]!.facts).toEqual([]);
    const all = (await call<KnownData>('GET', `/api/projects/${pid}/known?scope=overview`)).body;
    expect(all.scopeTitle).toBe('Whole story');
  });

  it('returns errors for bad scope or audience', async () => {
    const { pid } = await setup();
    expect((await call('GET', `/api/projects/${pid}/known?audience=nobody`)).status).toBe(400);
    expect((await call('GET', `/api/projects/${pid}/known?scope=nope`)).status).toBe(404);
  });

  it('serves the card drawer with private fields', async () => {
    const { card, fact } = await setup();
    const d = (await call<CardDetail>('GET', `/api/cards/${card.id}/detail`)).body;
    expect(d.card.privateNotes).toBe('Jr. wrote it');
    expect(d.facts[0]!.fact).toMatchObject({ id: fact.id, trueText: 'Jr. wrote it', tag: 'misleading' });
    expect(d.facts[0]!.beats.map((b) => b.beat.kind)).toEqual(['surface', 'reframe']);
    expect((await call('GET', '/api/cards/nope/detail')).status).toBe(404);
  });
});
