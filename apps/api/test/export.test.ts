import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { memoryStore, openDb, type Card, type CardDetail, type OpenedDb, type ProjectTree } from '@murderboard/core';
import { createApp } from '../src/app';

let opened: OpenedDb;
let app: ReturnType<typeof createApp>;
let out: string;
beforeEach(async () => {
  opened = await openDb(':memory:');
  out = mkdtempSync(join(tmpdir(), 'mb-api-'));
  app = createApp(opened.db, { outputDir: out });
});
afterEach(() => opened.close());

async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, a = app) {
  const res = await a.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as T };
}

async function setup() {
  const tree = (await call<ProjectTree>('POST', '/api/projects', { title: 'M' })).body;
  const pid = tree.project.id;
  const act = tree.structure[0]!.node;
  const ch: string[] = [];
  for (const title of ['Ch 1', 'Ch 2']) ch.push((await call<{ node: { id: string } }>('POST', `/api/projects/${pid}/nodes`, { parentId: act.id, kind: 'chapter', title })).body.node.id);
  const card = (await call<{ card: Card }>('POST', `/api/projects/${pid}/cards`, { type: 'suspect', name: 'Theo' })).body.card;
  await call('POST', '/api/beats', { targetType: 'card', targetId: card.id, nodeId: ch[0], kind: 'introduce' });
  return { pid, ch, card };
}

describe('suspicion', () => {
  it('sets, shows in card detail, and clears', async () => {
    const { ch, card } = await setup();
    expect((await call('PUT', `/api/cards/${card.id}/suspicion`, { nodeId: ch[1], level: 'prime_suspect', note: 'Lied' })).status).toBe(200);
    const detail = (await call<CardDetail>('GET', `/api/cards/${card.id}/detail`)).body;
    expect(detail.suspicion).toEqual([{ nodeId: ch[1], nodeTitle: 'Ch 2', level: 'prime_suspect', note: 'Lied' }]);
    await call('DELETE', `/api/cards/${card.id}/suspicion/${ch[1]}`);
    expect((await call<CardDetail>('GET', `/api/cards/${card.id}/detail`)).body.suspicion).toEqual([]);
  });

  it('rejects an unknown level and an act', async () => {
    const { pid, card } = await setup();
    const tree = (await call<ProjectTree>('GET', `/api/projects/${pid}`)).body;
    expect((await call('PUT', `/api/cards/${card.id}/suspicion`, { nodeId: tree.structure[0]!.node.id, level: 'suspected' })).status).toBe(400);
    expect((await call('PUT', `/api/cards/${card.id}/suspicion`, { nodeId: tree.structure[0]!.children[0]!.node.id, level: 'nope' })).status).toBe(400);
  });
});

describe('timeline', () => {
  it('creates, edits, reorders and deletes events', async () => {
    const { pid, card } = await setup();
    const a = (await call<{ entry: { event: { id: string } } }>('POST', `/api/projects/${pid}/timeline`, { whenLabel: 'Friday', publicVersion: 'Left', cardIds: [card.id] })).body.entry.event.id;
    const b = (await call<{ entry: { event: { id: string } } }>('POST', `/api/projects/${pid}/timeline`, { whenLabel: 'Saturday' })).body.entry.event.id;
    await call('POST', `/api/timeline/${b}/move`, { direction: 'earlier' });
    await call('PATCH', `/api/timeline/${a}`, { trueVersion: 'Taken' });
    const list = (await call<{ events: { event: { id: string; trueVersion: string | null }; cardIds: string[] }[] }>('GET', `/api/projects/${pid}/timeline`)).body.events;
    expect(list.map((e) => e.event.id)).toEqual([b, a]);
    expect(list[1]!.event.trueVersion).toBe('Taken');
    expect(list[1]!.cardIds).toEqual([card.id]);
    expect((await call('POST', `/api/timeline/${a}/move`, { direction: 'sideways' })).status).toBe(400);
    await call('DELETE', `/api/timeline/${a}`);
    expect((await call<{ events: unknown[] }>('GET', `/api/projects/${pid}/timeline`)).body.events).toHaveLength(1);
  });
});

describe('export', () => {
  it('previews a chapter briefing', async () => {
    const { pid, ch } = await setup();
    const md = (await call<{ markdown: string }>('GET', `/api/projects/${pid}/briefing/${ch[0]}`)).body.markdown;
    expect(md).toContain('# Chapter 1 briefing: Ch 1');
    expect(md).toContain('**Theo** (suspect)');
    expect((await call('GET', `/api/projects/${pid}/briefing/nope`)).status).toBe(404);
  });

  it('lists the files and writes them to the output folder', async () => {
    const { pid } = await setup();
    const preview = (await call<{ files: { path: string }[]; outputDir: string }>('GET', `/api/projects/${pid}/export`)).body;
    expect(preview.outputDir).toBe(out);
    expect(preview.files.map((f) => f.path)).toContain('bible/characters/theo.md');
    expect(existsSync(join(out, 'project.json'))).toBe(false);

    const written = (await call<{ written: string[] }>('POST', `/api/projects/${pid}/export`)).body;
    expect(written.written).toContain('project.json');
    expect(JSON.parse(readFileSync(join(out, 'project.json'), 'utf8')).format).toBe('murderboard-project');
    expect((await call<{ written: string[]; unchanged: string[] }>('POST', `/api/projects/${pid}/export`)).body.written).toEqual([]);
  });

  it('refuses to write when no folder is configured', async () => {
    const bare = createApp(opened.db);
    const { pid } = await setup();
    expect((await call('POST', `/api/projects/${pid}/export`, undefined, bare)).status).toBe(400);
  });
});

describe('publishing', () => {
  it('publishes a chapter, lists snapshots and serves the images', async () => {
    const { pid, ch } = await setup();
    const res = await call<{ snapshot: { id: string; cardCount: number; imagePath: string }; warnings: string[]; files: string[] }>('POST', `/api/nodes/${ch[0]}/publish`);
    expect(res.status).toBe(201);
    expect(res.body.snapshot).toMatchObject({ cardCount: 1, imagePath: 'boards/01-ch-1.png' });
    expect(existsSync(join(out, 'boards/01-ch-1.png'))).toBe(true);

    const list = (await call<{ snapshots: { id: string }[] }>('GET', `/api/projects/${pid}/snapshots`)).body.snapshots;
    expect(list).toHaveLength(1);
    const png = await app.request(`/api/snapshots/${list[0]!.id}/board.png`);
    expect(png.headers.get('content-type')).toBe('image/png');
    expect([...new Uint8Array(await png.arrayBuffer()).slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    const svg = await app.request(`/api/snapshots/${list[0]!.id}/board.svg`);
    expect(await svg.text()).toContain('Theo');
    expect((await app.request('/api/snapshots/nope/board.png')).status).toBe(404);

    expect(res.body.files).toContain('board/index.html');
    expect(readFileSync(join(out, 'board/index.html'), 'utf8')).toContain('Theo');
    const page = await app.request(`/api/projects/${pid}/interactive.html`);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toContain('id="board-data"');
  });

  it('rejects publishing an act', async () => {
    const { pid } = await setup();
    const tree = (await call<ProjectTree>('GET', `/api/projects/${pid}`)).body;
    expect((await call('POST', `/api/nodes/${tree.structure[0]!.node.id}/publish`)).status).toBe(400);
  });
});

describe('downloads and stored files', () => {
  it('downloads the bible and the boards as zips, with no output folder configured', async () => {
    const bare = createApp(opened.db, {});
    const { pid, ch } = await setup();
    await call('POST', `/api/nodes/${ch[0]}/publish`);

    const bible = await bare.request(`/api/projects/${pid}/export.zip`);
    expect(bible.status).toBe(200);
    expect(bible.headers.get('content-type')).toBe('application/zip');
    expect(bible.headers.get('content-disposition')).toContain('-bible.zip');
    const files = unzipSync(new Uint8Array(await bible.arrayBuffer()));
    expect(Object.keys(files)).toContain('project.json');
    expect(strFromU8(files['bible/answer-key.md']!)).toContain('Answer key');

    const boards = await bare.request(`/api/projects/${pid}/boards.zip`);
    const b = unzipSync(new Uint8Array(await boards.arrayBuffer()));
    expect(Object.keys(b)).toEqual(expect.arrayContaining(['boards/01-ch-1.png', 'boards/01-ch-1.svg', 'boards/01-ch-1.json', 'board/index.html']));
    expect(strFromU8(b['board/index.html']!)).toContain('Theo');
    expect((await bare.request('/api/projects/nope/export.zip')).status).toBe(404);
  });

  it('writes to any store and serves stored files back, refusing paths that escape', async () => {
    const store = memoryStore('test store');
    const viaStore = createApp(opened.db, { store });
    const { pid, ch } = await setup();
    expect((await call<{ outputDir: string }>('GET', `/api/projects/${pid}/export`, undefined, viaStore)).body.outputDir).toBe('test store');
    await call('POST', `/api/nodes/${ch[0]}/publish`, undefined, viaStore);
    expect(store.files.has('boards/01-ch-1.png')).toBe(true);
    expect(store.files.has('board/index.html')).toBe(true);

    const png = await viaStore.request('/api/files/boards/01-ch-1.png');
    expect(png.headers.get('content-type')).toBe('image/png');
    expect([...new Uint8Array(await png.arrayBuffer()).slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    expect((await viaStore.request('/api/files/boards/missing.png')).status).toBe(404);
    expect((await viaStore.request('/api/files/%2e%2e/secret')).status).toBe(404);
    expect((await createApp(opened.db, {}).request('/api/files/boards/01-ch-1.png')).status).toBe(404);
  });
});
