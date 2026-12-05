import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { cards, layouts, nodes, openDb, projects, type OpenedDb } from '../src';
import { createProject } from '../src/projects';
import { join } from 'node:path';
import { newId } from '../src/ids';

let opened: OpenedDb;
beforeEach(async () => {
  opened = await openDb(':memory:');
});
afterEach(() => opened.close());

const tableNames = async () =>
  (await opened.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public' order by tablename")).map((r) => r.tablename);

describe('migrations', () => {
  it('create every table in the plan on a fresh database', async () => {
    expect(await tableNames()).toEqual([
      'beats',
      'cards',
      'changelog',
      'connection_beats',
      'connections',
      'facts',
      'layouts',
      'nodes',
      'projects',
      'shares',
      'snapshots',
      'suspicion',
      'timeline_event_cards',
      'timeline_events',
    ]);
  });

  it('are idempotent when the database is opened again', () => {
    expect(() => openDb(':memory:')).not.toThrow();
  });

});

describe('row-level security', () => {
  it('is on for every table, so Supabase\'s public REST API sees nothing (add it to any new table)', async () => {
    const rows = await opened.query<{ tablename: string; rowsecurity: boolean }>("select tablename, rowsecurity from pg_tables where schemaname = 'public'");
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.filter((r) => !r.rowsecurity).map((r) => r.tablename)).toEqual([]);
  });
});

describe('integrity', () => {
  it('rejects a node that points at a missing project', async () => {
    await expect(async () =>
            await opened.db
                      .insert(nodes)
                      .values({ id: newId(), projectId: 'nope', kind: 'act', position: 1, title: 'Act 1' }),
          ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/foreign key/i) } });
  });

  it('deletes a project together with its structure', async () => {
    const { project } = await createProject(opened.db, { title: 'Doomed' });
    await opened.db.delete(projects).where(eq(projects.id, project.id));
    const left = (await opened.db.select({ n: sql<number>`count(*)` }).from(nodes))[0];
    expect(left?.n).toBe(0);
  });

  it('allows one overview layout and one layout per chapter for a card', async () => {
    const { project, structure } = await createProject(opened.db, { title: 'Layouts' });
    const act = structure[0]!.node;
    const cardId = newId();
    await opened.db.insert(cards).values({ id: cardId, projectId: project.id, type: 'victim', name: 'Victim' });

    const pin = async (scopeNodeId: string | null) =>
      await opened.db.insert(layouts).values({ id: newId(), projectId: project.id, scopeNodeId, cardId, x: 1, y: 2 });

    await pin(null);
    await pin(act.id);
    await expect(() => pin(null)).rejects.toMatchObject({ cause: { message: expect.stringMatching(/unique/i) } });
    await expect(() => pin(act.id)).rejects.toMatchObject({ cause: { message: expect.stringMatching(/unique/i) } });
  });
});

describe('bundled migrations', () => {
  it('match the drizzle/ folder (run `npm run db:generate` after changing the schema)', async () => {
    const { buildMigrationsSource } = await import('../scripts/bundle-migrations.mjs');
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(join(import.meta.dirname, '../src/migrations.generated.ts'), 'utf8')).toBe(buildMigrationsSource());
  });
});
