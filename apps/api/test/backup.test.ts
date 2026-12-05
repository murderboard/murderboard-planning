import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BACKUP_DAYS, backupPath, createCard, createProject, memoryStore, openDb, runBackup, type FileStore, type OpenedDb } from '@murderboard/core';
import { createApp } from '../src/app';

let opened: OpenedDb;
let store: FileStore;
let projectId: string;
beforeEach(async () => {
  opened = await openDb(':memory:');
  store = memoryStore();
  const tree = await createProject(opened.db, { title: 'Test mystery' });
  projectId = tree.project.id;
  await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' });
});
afterEach(() => opened.close());

const text = async (path: string) => new TextDecoder().decode((await store.get(path)) ?? new Uint8Array());

describe('nightly backup', () => {
  it('saves each project as dated JSON, and drops the day that fell out of the window', async () => {
    const day = (d: string) => new Date(`${d}T07:17:00Z`);
    const old = new Date(day('2026-12-05').getTime() - BACKUP_DAYS * 86_400_000).toISOString().slice(0, 10);
    await store.put(backupPath(projectId, old), '{}');
    await store.put(backupPath(projectId, '2026-12-01'), '{}');
    const result = await runBackup(opened.db, store, day('2026-12-05'));
    expect(result.saved).toEqual([backupPath(projectId, '2026-12-05')]);
    expect(JSON.parse(await text(backupPath(projectId, '2026-12-05'))).cards[0].name).toBe('Theo');
    expect(await store.get(backupPath(projectId, old))).toBeNull();
    expect(await store.get(backupPath(projectId, '2026-12-01'))).not.toBeNull();
  });

  it('can be run twice in a day', async () => {
    await runBackup(opened.db, store, new Date('2026-12-05T07:00:00Z'));
    await runBackup(opened.db, store, new Date('2026-12-05T19:00:00Z'));
    expect(await store.get(backupPath(projectId, '2026-12-05'))).not.toBeNull();
  });
});

describe('the scheduled job', () => {
  const call = (app: ReturnType<typeof createApp>, auth?: string) => app.request('/cron/backup', { headers: auth ? { authorization: auth } : {} });

  it('is off without a secret', async () => {
    expect((await call(createApp(opened.db, { store, requireAuth: true }), 'Bearer x')).status).toBe(503);
  });

  it('refuses a missing or wrong secret, and backs up for the right one', async () => {
    const app = createApp(opened.db, { store, requireAuth: true, cronSecret: 's3cret' });
    expect((await call(app)).status).toBe(401);
    expect((await call(app, 'Bearer nope')).status).toBe(401);
    expect((await call(app, 'Bearer s3cret!')).status).toBe(401);
    const ok = await call(app, 'Bearer s3cret');
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { saved: number }).saved).toBe(1);
    expect(await store.get(backupPath(projectId, new Date().toISOString().slice(0, 10)))).not.toBeNull();
  });
});

describe('manual backup download', () => {
  it('returns the project as a JSON file', async () => {
    const res = await createApp(opened.db, { store }).request(`/api/projects/${projectId}/backup.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/test-mystery-backup-\d{4}-\d{2}-\d{2}\.json/);
    expect(JSON.parse(await res.text()).format).toBe('murderboard-project');
  });
});
