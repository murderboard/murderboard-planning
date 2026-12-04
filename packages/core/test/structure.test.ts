import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  ConfirmationRequiredError,
  NotFoundError,
  ValidationError,
  addNode,
  changelog,
  createBeat,
  createConnection,
  buildBriefing,
  deleteNode,
  moveNode,
  nodeDeletionImpact,
  publishChapter,
  setCardPosition,
  setConnectionReveal,
  setSuspicion,
  getPlanner,
  reorderNode,
  updateBeat,
  updateNode,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());

const db = () => f.opened.db;
const chapterTitles = async (actId: string) =>
  (await getPlanner(db(), f.projectId)).structure.find((a) => a.node.id === actId)!.children.map((c) => c.node.title);

describe('addNode', () => {
  it('adds chapters under an act and scenes under a chapter, in order', async () => {
    const scene = await addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'scene', title: 'Opening' });
    expect(scene.kind).toBe('scene');
    expect(await chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 2', 'Ch 3']);
  });

  it('inserts after a given sibling', async () => {
    await addNode(db(), { projectId: f.projectId, parentId: f.acts[0]!.id, kind: 'chapter', title: 'Between', afterId: f.chapters[0]!.id });
    expect(await chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Between', 'Ch 2', 'Ch 3']);
  });

  it('rejects the wrong kind of parent', async () => {
    await expect(() => addNode(db(), { projectId: f.projectId, parentId: null, kind: 'chapter', title: 'x' })).rejects.toThrow(ValidationError);
    await expect(() => addNode(db(), { projectId: f.projectId, parentId: f.acts[0]!.id, kind: 'scene', title: 'x' })).rejects.toThrow(/chapter/);
    await expect(() => addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'act', title: 'x' })).rejects.toThrow(/no parent/);
    await expect(() => addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'chapter', title: 'x' })).rejects.toThrow(/act/);
  });

  it('rejects blank titles and unknown projects', async () => {
    await expect(() => addNode(db(), { projectId: f.projectId, parentId: null, kind: 'act', title: '  ' })).rejects.toThrow(ValidationError);
    await expect(() => addNode(db(), { projectId: 'nope', parentId: null, kind: 'act', title: 'x' })).rejects.toThrow(NotFoundError);
  });

  it('adds a fourth act', async () => {
    await addNode(db(), { projectId: f.projectId, parentId: null, kind: 'act', title: 'Act 4' });
    expect((await getPlanner(db(), f.projectId)).structure.map((a) => a.node.title)).toEqual(['Act 1', 'Act 2', 'Act 3', 'Act 4']);
  });
});

describe('updateNode', () => {
  it('renames, sets status and pacing fields, and clears with null or blank', async () => {
    const ch = f.chapters[0]!;
    const u = await updateNode(db(), ch.id, { title: ' Renamed ', status: 'drafted', track: 'theft', storyDay: 'Saturday', wordTarget: 3000, hook: 'Who?' });
    expect(u).toMatchObject({ title: 'Renamed', status: 'drafted', track: 'theft', storyDay: 'Saturday', wordTarget: 3000, hook: 'Who?' });
    expect(await updateNode(db(), ch.id, { track: null, hook: '  ' })).toMatchObject({ track: null, hook: null });
  });

  it('validates', async () => {
    const ch = f.chapters[0]!;
    await expect(() => updateNode(db(), ch.id, { title: ' ' })).rejects.toThrow(ValidationError);
    await expect(() => updateNode(db(), ch.id, { status: 'nope' as never })).rejects.toThrow(ValidationError);
    await expect(() => updateNode(db(), ch.id, { wordTarget: -1 })).rejects.toThrow(ValidationError);
    await expect(() => updateNode(db(), 'nope', { title: 'x' })).rejects.toThrow(NotFoundError);
  });
});

describe('reorderNode', () => {
  it('moves a chapter earlier and later among its siblings', async () => {
    await reorderNode(db(), f.chapters[2]!.id, 'earlier');
    expect(await chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 3', 'Ch 2']);
    await reorderNode(db(), f.chapters[0]!.id, 'later');
    expect(await chapterTitles(f.acts[0]!.id)).toEqual(['Ch 3', 'Ch 1', 'Ch 2']);
  });

  it('does nothing at the ends', async () => {
    await reorderNode(db(), f.chapters[0]!.id, 'earlier');
    await reorderNode(db(), f.chapters[2]!.id, 'later');
    expect(await chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 2', 'Ch 3']);
  });

  it('can keep reordering the same pair without collisions', async () => {
    for (let i = 0; i < 30; i++) await reorderNode(db(), f.chapters[1]!.id, i % 2 === 0 ? 'earlier' : 'later');
    expect(await chapterTitles(f.acts[0]!.id)).toHaveLength(3);
  });
});

describe('deleteNode', () => {
  it("moves a deleted chapter's beats up to its act", async () => {
    const card = await f.card('Victim', 'victim');
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[1]!.id, kind: 'introduce' });
    const result = await deleteNode(db(), f.chapters[1]!.id);
    expect(result).toEqual({ movedBeats: 1, removedBeats: 0 });
    const planner = await getPlanner(db(), f.projectId);
    expect(planner.beats.find((b) => b.id === beat.id)?.nodeId).toBe(f.acts[0]!.id);
    expect(await chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 3']);
  });

  it('drops a moved beat that would duplicate one already at the act', async () => {
    const card = await f.card();
    await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.acts[0]!.id, kind: 'introduce' });
    await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    expect(await deleteNode(db(), f.chapters[0]!.id)).toEqual({ movedBeats: 0, removedBeats: 1 });
  });

  it("removes an act's beats along with the act", async () => {
    const card = await f.card();
    await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    expect(await deleteNode(db(), f.acts[0]!.id)).toEqual({ movedBeats: 0, removedBeats: 1 });
    expect((await getPlanner(db(), f.projectId)).beats).toHaveLength(0);
  });

  it('asks for confirmation before touching published beats', async () => {
    const card = await f.card();
    await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'published' });
    await expect(() => deleteNode(db(), f.chapters[0]!.id)).rejects.toThrow(ConfirmationRequiredError);
    expect((await deleteNode(db(), f.chapters[0]!.id, { confirmPublished: true })).movedBeats).toBe(1);
  });

  it('logs structure changes', async () => {
    await deleteNode(db(), f.chapters[0]!.id);
    const entries = await db().select().from(changelog).where(eq(changelog.entityId, f.chapters[0]!.id));
    expect(entries.map((e) => (e.change as { op: string }).op)).toEqual(expect.arrayContaining(['add', 'delete']));
  });

  it('is not blocked by unrelated beats', async () => {
    const card = await f.card();
    const b = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[3]!.id, kind: 'introduce' });
    await deleteNode(db(), f.chapters[0]!.id);
    expect((await updateBeat(db(), b.id, { note: 'still here' })).note).toBe('still here');
  });
});

describe('nodeDeletionImpact', () => {
  it('counts what an act delete takes with it, including data that is not a beat', async () => {
    const act = f.acts[1]!;
    const [ch4, ch5] = [f.chapters[3]!, f.chapters[4]!];
    const theo = await f.card('Theo', 'suspect');
    const note = await f.card('Note');
    await createBeat(db(), { targetType: 'card', targetId: theo.id, nodeId: ch4.id, kind: 'introduce' });
    await createBeat(db(), { targetType: 'card', targetId: note.id, nodeId: act.id, kind: 'introduce' });
    await setCardPosition(db(), { projectId: f.projectId, scopeNodeId: ch4.id, cardId: theo.id, x: 1, y: 2 });
    await setCardPosition(db(), { projectId: f.projectId, scopeNodeId: null, cardId: theo.id, x: 3, y: 4 });
    await setSuspicion(db(), { cardId: theo.id, nodeId: ch5.id, level: 'suspected' });
    const link = await createConnection(db(), { projectId: f.projectId, fromCardId: theo.id, toCardId: note.id });
    await setConnectionReveal(db(), link.id, ch5.id);
    await publishChapter(db(), ch4.id);

    const impact = await nodeDeletionImpact(db(), act.id);
    expect(impact).toMatchObject({ title: 'Act 2', kind: 'act', chapters: 3, scenes: 0, chapterBoards: 1, suspicionLevels: 1, connectionReveals: 1, publishedSnapshots: 1 });
    expect(impact.beats).toBeGreaterThanOrEqual(2);
    // the overview layout belongs to no chapter, so it is not counted
    expect(await nodeDeletionImpact(db(), f.chapters[0]!.id)).toMatchObject({ kind: 'chapter', chapterBoards: 0, suspicionLevels: 0, publishedSnapshots: 0 });
    await expect(() => nodeDeletionImpact(db(), 'missing')).rejects.toThrow(NotFoundError);
  });
});

describe('moveNode', () => {
  const order = (actId: string) => chapterTitles(actId);
  const scene = (chapterId: string, title: string) => addNode(db(), { projectId: f.projectId, parentId: chapterId, kind: 'scene', title });

  it('moves a chapter within its act, before a sibling or to the end', async () => {
    const [a, b, c] = f.chapters;
    await moveNode(db(), c!.id, { parentId: f.acts[0]!.id, beforeId: a!.id });
    expect(await order(f.acts[0]!.id)).toEqual(['Ch 3', 'Ch 1', 'Ch 2']);
    await moveNode(db(), c!.id, { parentId: f.acts[0]!.id });
    expect(await order(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 2', 'Ch 3']);
    await moveNode(db(), a!.id, { parentId: f.acts[0]!.id, beforeId: c!.id });
    expect(await order(f.acts[0]!.id)).toEqual(['Ch 2', 'Ch 1', 'Ch 3']);
    expect(b).toBeTruthy();
  });

  it('moves a chapter into another act, taking its scenes and beats with it', async () => {
    const [ch1] = f.chapters;
    const s = await scene(ch1!.id, 'Opening');
    const card = await f.card('Note');
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: ch1!.id, kind: 'introduce' });
    const sceneBeat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: s.id, kind: 'plant' });
    await moveNode(db(), ch1!.id, { parentId: f.acts[1]!.id, beforeId: f.chapters[3]!.id });
    expect(await order(f.acts[0]!.id)).toEqual(['Ch 2', 'Ch 3']);
    expect(await order(f.acts[1]!.id)).toEqual(['Ch 1', 'Ch 4', 'Ch 5', 'Ch 6']);
    const planner = await getPlanner(db(), f.projectId);
    expect(planner.beats.find((x) => x.id === beat.id)!.nodeId).toBe(ch1!.id);
    expect(planner.beats.find((x) => x.id === sceneBeat.id)!.nodeId).toBe(s.id);
    expect(planner.structure[1]!.children[0]!.children.map((x) => x.node.title)).toEqual(['Opening']);
    expect(planner.columns.filter((c) => c.node.kind === 'chapter').map((c) => c.node.title)).toEqual(['Ch 2', 'Ch 3', 'Ch 1', 'Ch 4', 'Ch 5', 'Ch 6']);
  });

  it('moves acts and scenes, and does nothing when the place is the same', async () => {
    await moveNode(db(), f.acts[1]!.id, { parentId: null, beforeId: f.acts[0]!.id });
    expect((await getPlanner(db(), f.projectId)).structure.map((t) => t.node.title).slice(0, 2)).toEqual(['Act 2', 'Act 1']);

    const s = await scene(f.chapters[0]!.id, 'Opening');
    await moveNode(db(), s.id, { parentId: f.chapters[1]!.id });
    const sceneParents = async () => (await getPlanner(db(), f.projectId)).structure.flatMap((a) => a.children).filter((c) => c.children.some((x) => x.node.id === s.id)).map((c) => c.node.title);
    expect(await sceneParents()).toEqual(['Ch 2']);
    const logged = async () => (await db().select().from(changelog)).filter((r) => (r.change as { op?: string }).op === 'move').length;
    const before = await logged();
    await moveNode(db(), s.id, { parentId: f.chapters[1]!.id });
    expect(await logged()).toBe(before);
  });

  it('only allows the right kind of parent and a real neighbour', async () => {
    const s = await scene(f.chapters[0]!.id, 'Opening');
    await expect(() => moveNode(db(), f.acts[0]!.id, { parentId: f.acts[1]!.id })).rejects.toThrow(ValidationError);
    await expect(() => moveNode(db(), f.chapters[0]!.id, { parentId: f.chapters[1]!.id })).rejects.toThrow(ValidationError);
    await expect(() => moveNode(db(), f.chapters[0]!.id, { parentId: null })).rejects.toThrow(ValidationError);
    await expect(() => moveNode(db(), s.id, { parentId: f.acts[0]!.id })).rejects.toThrow(ValidationError);
    await expect(() => moveNode(db(), f.chapters[0]!.id, { parentId: f.acts[1]!.id, beforeId: f.chapters[1]!.id })).rejects.toThrow(ValidationError);
    await expect(() => moveNode(db(), 'missing', { parentId: null })).rejects.toThrow(NotFoundError);
  });

  it('asks before reordering something readers have already seen', async () => {
    const card = await f.card('Note');
    const b = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    await updateBeat(db(), b.id, { status: 'published' }, { confirmPublished: true });
    await expect(() => moveNode(db(), f.chapters[0]!.id, { parentId: f.acts[1]!.id })).rejects.toThrow(ConfirmationRequiredError);
    expect(await order(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 2', 'Ch 3']);
    await moveNode(db(), f.chapters[0]!.id, { parentId: f.acts[1]!.id, confirmPublished: true });
    expect(await order(f.acts[1]!.id)).toContain('Ch 1');
  });
});

describe('node details (meta)', () => {
  it('are trimmed, validated and shown in the chapter briefing', async () => {
    const ch = f.chapters[0]!;
    await updateNode(db(), ch.id, { meta: [{ label: ' POV ', value: ' Della ' }, { label: '', value: 'no label' }, { label: 'Empty', value: '  ' }] });
    expect((await getPlanner(db(), f.projectId)).columns.find((c) => c.node.id === ch.id)!.node.meta).toEqual([{ label: 'POV', value: 'Della' }]);
    await expect(() => updateNode(db(), ch.id, { meta: 'nope' as never })).rejects.toThrow(ValidationError);
    await expect(() => updateNode(db(), ch.id, { meta: Array.from({ length: 21 }, (_, i) => ({ label: `L${i}`, value: 'x' })) })).rejects.toThrow(ValidationError);
    expect(await buildBriefing(db(), f.projectId, ch.id)).toContain('**POV:** Della');
    await updateNode(db(), f.acts[0]!.id, { meta: [{ label: 'Setting', value: 'Rittenhouse' }], track: 'murder', wordTarget: 30000 });
    expect((await getPlanner(db(), f.projectId)).structure[0]!.node).toMatchObject({ track: 'murder', wordTarget: 30000, meta: [{ label: 'Setting', value: 'Rittenhouse' }] });
  });
});
