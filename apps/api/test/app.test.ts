import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type OpenedDb, type ProjectTree } from '@murderboard/core';
import { createApp } from '../src/app';

let opened: OpenedDb;
let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  opened = await openDb(':memory:');
  app = createApp(opened.db);
});
afterEach(() => opened.close());

const post = (body: unknown) =>
  app.request('/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('api', () => {
  it('reports health', async () => {
    const res = await app.request('/api/health');
    expect(await res.json()).toEqual({ ok: true });
  });

  it('starts with no projects', async () => {
    const res = await app.request('/api/projects');
    expect(await res.json()).toEqual({ projects: [] });
  });

  it('creates a project that opens with three acts', async () => {
    const created = await post({ title: 'The Missing Manuscript' });
    expect(created.status).toBe(201);
    const tree = (await created.json()) as ProjectTree;
    expect(tree.structure.map((a) => a.node.title)).toEqual(['Act 1', 'Act 2', 'Act 3']);

    const fetched = await app.request(`/api/projects/${tree.project.id}`);
    expect(fetched.status).toBe(200);
    expect(((await fetched.json()) as ProjectTree).structure).toHaveLength(3);

    const list = (await (await app.request('/api/projects')).json()) as { projects: unknown[] };
    expect(list.projects).toHaveLength(1);
  });

  it('returns 404 for an unknown project', async () => {
    expect((await app.request('/api/projects/nope')).status).toBe(404);
  });

  it('rejects bad input with a 400 and a message', async () => {
    expect((await post('not json')).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect((await post({ title: '   ' })).status).toBe(400);
    expect((await post({ title: 'x', acts: 'Act 1' })).status).toBe(400);
  });
});
