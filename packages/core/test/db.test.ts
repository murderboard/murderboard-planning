import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { cards, layouts, nodes, openDb, projects, type OpenedDb } from '../src';
import { createProject } from '../src/projects';
import { newId } from '../src/ids';

let opened: OpenedDb;
beforeEach(() => {
  opened = openDb(':memory:');
});
afterEach(() => opened.close());

const tableNames = () =>
  opened.sqlite
    .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '\\_\\_%' escape '\\' order by name")
    .all()
    .map((r) => (r as { name: string }).name);

describe('migrations', () => {
  it('create every table in the plan on a fresh database', () => {
    expect(tableNames()).toEqual([
      'beats',
      'cards',
      'changelog',
      'connection_beats',
      'connections',
      'facts',
      'layouts',
      'nodes',
      'projects',
      'snapshots',
      'suspicion',
      'timeline_event_cards',
      'timeline_events',
    ]);
  });

  it('are idempotent when the database is opened again', () => {
    expect(() => openDb(':memory:')).not.toThrow();
  });

  it('turn foreign keys on', () => {
    const row = opened.sqlite.prepare('pragma foreign_keys').get() as { foreign_keys: number };
    expect(row.foreign_keys).toBe(1);
  });
});

describe('integrity', () => {
  it('rejects a node that points at a missing project', () => {
    expect(() =>
      opened.db
        .insert(nodes)
        .values({ id: newId(), projectId: 'nope', kind: 'act', position: 1, title: 'Act 1' })
        .run(),
    ).toThrow(/FOREIGN KEY/i);
  });

  it('deletes a project together with its structure', () => {
    const { project } = createProject(opened.db, { title: 'Doomed' });
    opened.db.delete(projects).where(eq(projects.id, project.id)).run();
    const left = opened.db.select({ n: sql<number>`count(*)` }).from(nodes).get();
    expect(left?.n).toBe(0);
  });

  it('allows one overview layout and one layout per chapter for a card', () => {
    const { project, structure } = createProject(opened.db, { title: 'Layouts' });
    const act = structure[0]!.node;
    const cardId = newId();
    opened.db.insert(cards).values({ id: cardId, projectId: project.id, type: 'victim', name: 'Victim' }).run();

    const pin = (scopeNodeId: string | null) =>
      opened.db.insert(layouts).values({ id: newId(), projectId: project.id, scopeNodeId, cardId, x: 1, y: 2 }).run();

    pin(null);
    pin(act.id);
    expect(() => pin(null)).toThrow(/UNIQUE/i);
    expect(() => pin(act.id)).toThrow(/UNIQUE/i);
  });
});
