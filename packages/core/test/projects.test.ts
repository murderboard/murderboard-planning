import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createProject, DEFAULT_ACTS, getProjectTree, listProjects, nodes, openDb, type OpenedDb } from '../src';
import { newId } from '../src/ids';

let opened: OpenedDb;
beforeEach(async () => {
  opened = await openDb(':memory:');
});
afterEach(() => opened.close());

describe('createProject', () => {
  it('opens an empty project with the default three acts, in order', async () => {
    const { project, structure } = await createProject(opened.db, { title: 'The Missing Manuscript' });

    expect(project.title).toBe('The Missing Manuscript');
    expect(structure.map((a) => a.node.title)).toEqual(['Act 1', 'Act 2', 'Act 3']);
    expect(structure.map((a) => a.node.title)).toEqual([...DEFAULT_ACTS]);
    expect(structure.every((a) => a.node.kind === 'act' && a.node.parentId === null)).toBe(true);
    expect(structure.every((a) => a.children.length === 0)).toBe(true);

    const positions = structure.map((a) => a.node.position);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('accepts a custom number of acts', async () => {
    const { structure } = await createProject(opened.db, { title: 'Five acts', acts: ['I', 'II', 'III', 'IV', 'V'] });
    expect(structure.map((a) => a.node.title)).toEqual(['I', 'II', 'III', 'IV', 'V']);
  });

  it('trims titles and rejects blanks', async () => {
    expect((await createProject(opened.db, { title: '  Spaced  ' })).project.title).toBe('Spaced');
    await expect(() => createProject(opened.db, { title: '   ' })).rejects.toThrow(/title/i);
    await expect(() => createProject(opened.db, { title: 'x', acts: [] })).rejects.toThrow(/at least one act/i);
    await expect(() => createProject(opened.db, { title: 'x', acts: ['ok', ' '] })).rejects.toThrow(/empty/i);
  });

  it('writes nothing when it fails', async () => {
    await expect(() => createProject(opened.db, { title: 'x', acts: ['ok', ' '] })).rejects.toThrow();
    expect(await listProjects(opened.db)).toEqual([]);
  });

  it('gives each project its own acts', async () => {
    const a = await createProject(opened.db, { title: 'A' });
    const b = await createProject(opened.db, { title: 'B' });
    expect((await getProjectTree(opened.db, a.project.id))?.structure).toHaveLength(3);
    expect((await getProjectTree(opened.db, b.project.id))?.structure).toHaveLength(3);
    expect(await opened.db.select().from(nodes)).toHaveLength(6);
  });
});

describe('getProjectTree', () => {
  it('nests chapters under acts and scenes under chapters', async () => {
    const { project, structure } = await createProject(opened.db, { title: 'Nested' });
    const act = structure[0]!.node;
    const chapterId = newId();
    const sceneId = newId();
    await opened.db
            .insert(nodes)
            .values([
              { id: chapterId, projectId: project.id, parentId: act.id, kind: 'chapter', position: 1024, title: 'Ch 1' },
              { id: sceneId, projectId: project.id, parentId: chapterId, kind: 'scene', position: 1024, title: 'Scene 1' },
            ]);

    const tree = (await getProjectTree(opened.db, project.id))!;
    const chapter = tree.structure[0]!.children[0]!;
    expect(chapter.node.title).toBe('Ch 1');
    expect(chapter.children[0]!.node.title).toBe('Scene 1');
    expect(tree.structure[1]!.children).toEqual([]);
  });

  it('orders siblings by position, not by insertion', async () => {
    const { project, structure } = await createProject(opened.db, { title: 'Order' });
    const act = structure[0]!.node;
    const insert = async (title: string, position: number) =>
      await opened.db
                .insert(nodes)
                .values({ id: newId(), projectId: project.id, parentId: act.id, kind: 'chapter', position, title });
    await insert('Third', 3000);
    await insert('First', 1000);
    await insert('Second', 2000);

    const titles = (await getProjectTree(opened.db, project.id))!.structure[0]!.children.map((c) => c.node.title);
    expect(titles).toEqual(['First', 'Second', 'Third']);
  });

  it('returns undefined for an unknown project', async () => {
    expect(await getProjectTree(opened.db, 'missing')).toBeUndefined();
  });
});

describe('deleting', () => {
  it('removes child nodes when their parent is deleted', async () => {
    const { project, structure } = await createProject(opened.db, { title: 'Cascade' });
    const act = structure[0]!.node;
    await opened.db
            .insert(nodes)
            .values({ id: newId(), projectId: project.id, parentId: act.id, kind: 'chapter', position: 1, title: 'Ch 1' });
    await opened.db.delete(nodes).where(eq(nodes.id, act.id));
    expect(await opened.db.select().from(nodes)).toHaveLength(2);
  });
});
