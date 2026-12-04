import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ValidationError, localStore, memoryStore, supabaseStore, writeExport } from '../src';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('file stores', () => {
  for (const [name, make] of [
    ['memory', () => memoryStore()],
    ['local folder', () => localStore(mkdtempSync(join(tmpdir(), 'mb-store-')))],
  ] as const) {
    it(`${name}: stores, reads back, overwrites and removes`, async () => {
      const s = make();
      expect(await s.get('a/b.md')).toBeNull();
      await s.put('a/b.md', 'one');
      await s.put('a/b.md', bytes('two'));
      expect(new TextDecoder().decode((await s.get('a/b.md'))!)).toBe('two');
      await s.remove('a/b.md');
      expect(await s.get('a/b.md')).toBeNull();
      await s.remove('a/b.md'); // removing twice is fine
    });

    it(`${name}: refuses paths that could escape`, async () => {
      const s = make();
      for (const bad of ['../x', '/x', 'a/../../x', 'a\\b', '', 'a//b']) await expect(s.put(bad, 'x')).rejects.toThrow(ValidationError);
    });

    it(`${name}: export removes files that left the plan`, async () => {
      const s = make();
      await writeExport([{ path: 'a/one.md', content: '1' }, { path: 'two.md', content: '2' }], s);
      const r = await writeExport([{ path: 'two.md', content: '2' }], s);
      expect(r).toMatchObject({ removed: ['a/one.md'], unchanged: ['two.md'] });
      expect(await s.get('a/one.md')).toBeNull();
    });
  }
});

describe('Supabase storage', () => {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: unknown }[] = [];
  const objects = new Map<string, Uint8Array>();
  const fake = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, headers: init.headers as Record<string, string>, body: init.body });
    if (method === 'POST') { objects.set(url, init.body as Uint8Array); return new Response('{}', { status: 200 }); }
    if (method === 'DELETE') { objects.delete(url); return new Response('{}', { status: 200 }); }
    const hit = objects.get(url);
    return hit ? new Response(hit as BodyInit) : new Response('{"error":"Object not found"}', { status: 400 });
  }) as unknown as typeof fetch;
  const store = supabaseStore({ url: 'https://abc.supabase.co/', serviceKey: 'svc', bucket: 'planner', fetch: fake });

  it('uploads with the service key and upsert, reads back, treats a missing object as null, and deletes', async () => {
    await store.put('boards/01 ch 1.png', bytes('png'));
    expect(calls[0]).toMatchObject({ url: 'https://abc.supabase.co/storage/v1/object/planner/boards/01%20ch%201.png', method: 'POST' });
    expect(calls[0]!.headers).toMatchObject({ Authorization: 'Bearer svc', 'x-upsert': 'true', 'content-type': 'image/png' });
    expect(new TextDecoder().decode((await store.get('boards/01 ch 1.png'))!)).toBe('png');
    expect(await store.get('nope.md')).toBeNull();
    await store.remove('boards/01 ch 1.png');
    expect(await store.get('boards/01 ch 1.png')).toBeNull();
  });

  it('surfaces real failures', async () => {
    const broken = supabaseStore({ url: 'https://abc.supabase.co', serviceKey: 'k', bucket: 'b', fetch: (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch });
    await expect(broken.put('a.md', 'x')).rejects.toThrow(/500/);
    await expect(broken.get('a.md')).rejects.toThrow(/500/);
  });
});
