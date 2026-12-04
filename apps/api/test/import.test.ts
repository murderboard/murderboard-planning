import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCard, openDb, type OpenedDb, type ProjectTree } from '@murderboard/core';
import { createApp } from '../src/app';
import type { NoteParser } from '../src/importer';

let opened: OpenedDb;
beforeEach(async () => {
  opened = await openDb(':memory:');
});
afterEach(() => opened.close());

const make = (parseNote?: NoteParser) => createApp(opened.db, parseNote ? { parseNote } : {});
async function call<T = Record<string, unknown>>(app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as T };
}
const project = async (app: ReturnType<typeof createApp>) => (await call<ProjectTree>(app, 'POST', '/api/projects', { title: 'M' })).body.project.id;

const fake: NoteParser = async (note) =>
  note.name === 'bad.md'
    ? Promise.reject(new Error('boom sk-secret'))
    : [{ type: 'suspect', name: note.text.trim(), aliases: [], facts: [{ surface_text: 'Seen at the gala', true_text: 'Was not there', tag: 'red_herring' }] }];

describe('import api', () => {
  it('reports whether importing is available', async () => {
    expect((await call(make(), 'GET', '/api/import/status')).body).toMatchObject({ available: false });
    expect((await call(make(fake), 'GET', '/api/import/status')).body).toMatchObject({ available: true });
  });

  it('explains how to enable importing when there is no key', async () => {
    const app = make();
    const pid = await project(app);
    const res = await call<{ error: string }>(app, 'POST', `/api/projects/${pid}/import/parse`, { files: [{ name: 'a.md', text: 'x' }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/ANTHROPIC_API_KEY/);
  });

  it('parses notes into proposals, flags existing matches, and reports per-note failures without leaking details', async () => {
    const app = make(fake);
    const pid = await project(app);
    const existing = await createCard(opened.db, { projectId: pid, type: 'suspect', name: 'Theo' });
    const res = await call<{ results: { name: string; cards: { name: string; match: { id: string } | null; facts: { surfaceText: string; trueText: string; tag: string }[] }[]; error?: string }[] }>(app, 'POST', `/api/projects/${pid}/import/parse`, {
      files: [
        { name: 'theo.md', text: 'Theo' },
        { name: 'zoe.md', text: 'Zoe' },
        { name: 'bad.md', text: 'whatever' },
      ],
    });
    expect(res.status).toBe(200);
    const [theo, zoe, bad] = res.body.results;
    expect(theo!.cards[0]).toMatchObject({ name: 'Theo', match: { id: existing.id }, facts: [{ surfaceText: 'Seen at the gala', trueText: 'Was not there', tag: 'red_herring' }] });
    expect(zoe!.cards[0]!.match).toBeNull();
    expect(bad).toMatchObject({ cards: [], error: expect.stringMatching(/Could not read/) });
    expect(JSON.stringify(res.body)).not.toContain('sk-secret');
  });

  it('validates the upload', async () => {
    const app = make(fake);
    const pid = await project(app);
    const post = (files: unknown) => call(app, 'POST', `/api/projects/${pid}/import/parse`, { files });
    expect((await post([])).status).toBe(400);
    expect((await post([{ name: 'a', text: '  ' }])).status).toBe(400);
    expect((await post([{ name: 'a', text: 'x'.repeat(60_001) }])).status).toBe(400);
    expect((await post(Array.from({ length: 41 }, (_, i) => ({ name: `${i}`, text: 'x' })))).status).toBe(400);
    expect((await call(app, 'POST', '/api/projects/nope/import/parse', { files: [{ name: 'a', text: 'x' }] })).status).toBe(404);
  });

  it('applies approved cards', async () => {
    const app = make(fake);
    const pid = await project(app);
    const res = await call<{ created: number; skipped: number; factsAdded: number }>(app, 'POST', `/api/projects/${pid}/import/apply`, {
      items: [
        { action: 'create', type: 'suspect', name: 'Theo', aliases: [], privateNotes: null, facts: [{ surfaceText: 'Lied', trueText: null, tag: 'true' }] },
        { action: 'skip', type: 'poi', name: 'Nobody', aliases: [], privateNotes: null, facts: [] },
      ],
    });
    expect(res.body).toEqual({ created: 1, merged: 0, skipped: 1, factsAdded: 1 });
    expect((await call(app, 'POST', `/api/projects/${pid}/import/apply`, { items: [{ action: 'explode' }] })).status).toBe(400);
  });
});
