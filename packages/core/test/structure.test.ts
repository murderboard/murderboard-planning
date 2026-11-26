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
beforeEach(() => {
  f = makeFixture();
});
afterEach(() => f.opened.close());

const db = () => f.opened.db;
const chapterTitles = (actId: string) =>
  getPlanner(db(), f.projectId).structure.find((a) => a.node.id === actId)!.children.map((c) => c.node.title);

describe('addNode', () => {
  it('adds chapters under an act and scenes under a chapter, in order', () => {
    const scene = addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'scene', title: 'Opening' });
    expect(scene.kind).toBe('scene');
    expect(chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 2', 'Ch 3']);
  });

  it('inserts after a given sibling', () => {
    addNode(db(), { projectId: f.projectId, parentId: f.acts[0]!.id, kind: 'chapter', title: 'Between', afterId: f.chapters[0]!.id });
    expect(chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Between', 'Ch 2', 'Ch 3']);
  });

  it('rejects the wrong kind of parent', () => {
    expect(() => addNode(db(), { projectId: f.projectId, parentId: null, kind: 'chapter', title: 'x' })).toThrow(ValidationError);
    expect(() => addNode(db(), { projectId: f.projectId, parentId: f.acts[0]!.id, kind: 'scene', title: 'x' })).toThrow(/chapter/);
    expect(() => addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'act', title: 'x' })).toThrow(/no parent/);
    expect(() => addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'chapter', title: 'x' })).toThrow(/act/);
  });

  it('rejects blank titles and unknown projects', () => {
    expect(() => addNode(db(), { projectId: f.projectId, parentId: null, kind: 'act', title: '  ' })).toThrow(ValidationError);
    expect(() => addNode(db(), { projectId: 'nope', parentId: null, kind: 'act', title: 'x' })).toThrow(NotFoundError);
  });

  it('adds a fourth act', () => {
    addNode(db(), { projectId: f.projectId, parentId: null, kind: 'act', title: 'Act 4' });
    expect(getPlanner(db(), f.projectId).structure.map((a) => a.node.title)).toEqual(['Act 1', 'Act 2', 'Act 3', 'Act 4']);
  });
});

describe('updateNode', () => {
  it('renames, sets status and pacing fields, and clears with null or blank', () => {
    const ch = f.chapters[0]!;
    const u = updateNode(db(), ch.id, { title: ' Renamed ', status: 'drafted', track: 'theft', storyDay: 'Saturday', wordTarget: 3000, hook: 'Who?' });
    expect(u).toMatchObject({ title: 'Renamed', status: 'drafted', track: 'theft', storyDay: 'Saturday', wordTarget: 3000, hook: 'Who?' });
    expect(updateNode(db(), ch.id, { track: null, hook: '  ' })).toMatchObject({ track: null, hook: null });
  });

  it('validates', () => {
    const ch = f.chapters[0]!;
    expect(() => updateNode(db(), ch.id, { title: ' ' })).toThrow(ValidationError);
    expect(() => updateNode(db(), ch.id, { status: 'nope' as never })).toThrow(ValidationError);
    expect(() => updateNode(db(), ch.id, { wordTarget: -1 })).toThrow(ValidationError);
    expect(() => updateNode(db(), 'nope', { title: 'x' })).toThrow(NotFoundError);
  });
});

describe('reorderNode', () => {
  it('moves a chapter earlier and later among its siblings', () => {
    reorderNode(db(), f.chapters[2]!.id, 'earlier');
    expect(chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 3', 'Ch 2']);
    reorderNode(db(), f.chapters[0]!.id, 'later');
    expect(chapterTitles(f.acts[0]!.id)).toEqual(['Ch 3', 'Ch 1', 'Ch 2']);
  });

  it('does nothing at the ends', () => {
    reorderNode(db(), f.chapters[0]!.id, 'earlier');
    reorderNode(db(), f.chapters[2]!.id, 'later');
    expect(chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 2', 'Ch 3']);
  });

  it('can keep reordering the same pair without collisions', () => {
    for (let i = 0; i < 30; i++) reorderNode(db(), f.chapters[1]!.id, i % 2 === 0 ? 'earlier' : 'later');
    expect(chapterTitles(f.acts[0]!.id)).toHaveLength(3);
  });
});

describe('deleteNode', () => {
  it("moves a deleted chapter's beats up to its act", () => {
    const card = f.card('Victim', 'victim');
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[1]!.id, kind: 'introduce' });
    const result = deleteNode(db(), f.chapters[1]!.id);
    expect(result).toEqual({ movedBeats: 1, removedBeats: 0 });
    const planner = getPlanner(db(), f.projectId);
    expect(planner.beats.find((b) => b.id === beat.id)?.nodeId).toBe(f.acts[0]!.id);
    expect(chapterTitles(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 3']);
  });

  it('drops a moved beat that would duplicate one already at the act', () => {
    const card = f.card();
    createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.acts[0]!.id, kind: 'introduce' });
    createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    expect(deleteNode(db(), f.chapters[0]!.id)).toEqual({ movedBeats: 0, removedBeats: 1 });
  });

  it("removes an act's beats along with the act", () => {
    const card = f.card();
    createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    expect(deleteNode(db(), f.acts[0]!.id)).toEqual({ movedBeats: 0, removedBeats: 1 });
    expect(getPlanner(db(), f.projectId).beats).toHaveLength(0);
  });

  it('asks for confirmation before touching published beats', () => {
    const card = f.card();
    createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'published' });
    expect(() => deleteNode(db(), f.chapters[0]!.id)).toThrow(ConfirmationRequiredError);
    expect(deleteNode(db(), f.chapters[0]!.id, { confirmPublished: true }).movedBeats).toBe(1);
  });

  it('logs structure changes', () => {
    deleteNode(db(), f.chapters[0]!.id);
    const entries = db().select().from(changelog).where(eq(changelog.entityId, f.chapters[0]!.id)).all();
    expect(entries.map((e) => (e.change as { op: string }).op)).toEqual(expect.arrayContaining(['add', 'delete']));
  });

  it('is not blocked by unrelated beats', () => {
    const card = f.card();
    const b = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[3]!.id, kind: 'introduce' });
    deleteNode(db(), f.chapters[0]!.id);
    expect(updateBeat(db(), b.id, { note: 'still here' }).note).toBe('still here');
  });
});

describe('nodeDeletionImpact', () => {
  it('counts what an act delete takes with it, including data that is not a beat', () => {
    const act = f.acts[1]!;
    const [ch4, ch5] = [f.chapters[3]!, f.chapters[4]!];
    const theo = f.card('Theo', 'suspect');
    const note = f.card('Note');
    createBeat(db(), { targetType: 'card', targetId: theo.id, nodeId: ch4.id, kind: 'introduce' });
    createBeat(db(), { targetType: 'card', targetId: note.id, nodeId: act.id, kind: 'introduce' });
    setCardPosition(db(), { projectId: f.projectId, scopeNodeId: ch4.id, cardId: theo.id, x: 1, y: 2 });
    setCardPosition(db(), { projectId: f.projectId, scopeNodeId: null, cardId: theo.id, x: 3, y: 4 });
    setSuspicion(db(), { cardId: theo.id, nodeId: ch5.id, level: 'suspected' });
    const link = createConnection(db(), { projectId: f.projectId, fromCardId: theo.id, toCardId: note.id });
    setConnectionReveal(db(), link.id, ch5.id);
    publishChapter(db(), ch4.id);

    const impact = nodeDeletionImpact(db(), act.id);
    expect(impact).toMatchObject({ title: 'Act 2', kind: 'act', chapters: 3, scenes: 0, chapterBoards: 1, suspicionLevels: 1, connectionReveals: 1, publishedSnapshots: 1 });
    expect(impact.beats).toBeGreaterThanOrEqual(2);
    // the overview layout belongs to no chapter, so it is not counted
    expect(nodeDeletionImpact(db(), f.chapters[0]!.id)).toMatchObject({ kind: 'chapter', chapterBoards: 0, suspicionLevels: 0, publishedSnapshots: 0 });
    expect(() => nodeDeletionImpact(db(), 'missing')).toThrow(NotFoundError);
  });
});

describe('moveNode', () => {
  const order = (actId: string) => chapterTitles(actId);
  const scene = (chapterId: string, title: string) => addNode(db(), { projectId: f.projectId, parentId: chapterId, kind: 'scene', title });

  it('moves a chapter within its act, before a sibling or to the end', () => {
    const [a, b, c] = f.chapters;
    moveNode(db(), c!.id, { parentId: f.acts[0]!.id, beforeId: a!.id });
    expect(order(f.acts[0]!.id)).toEqual(['Ch 3', 'Ch 1', 'Ch 2']);
    moveNode(db(), c!.id, { parentId: f.acts[0]!.id });
    expect(order(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 2', 'Ch 3']);
    moveNode(db(), a!.id, { parentId: f.acts[0]!.id, beforeId: c!.id });
    expect(order(f.acts[0]!.id)).toEqual(['Ch 2', 'Ch 1', 'Ch 3']);
    expect(b).toBeTruthy();
  });

  it('moves a chapter into another act, taking its scenes and beats with it', () => {
    const [ch1] = f.chapters;
    const s = scene(ch1!.id, 'Opening');
    const card = f.card('Note');
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: ch1!.id, kind: 'introduce' });
    const sceneBeat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: s.id, kind: 'plant' });
    moveNode(db(), ch1!.id, { parentId: f.acts[1]!.id, beforeId: f.chapters[3]!.id });
    expect(order(f.acts[0]!.id)).toEqual(['Ch 2', 'Ch 3']);
    expect(order(f.acts[1]!.id)).toEqual(['Ch 1', 'Ch 4', 'Ch 5', 'Ch 6']);
    const planner = getPlanner(db(), f.projectId);
    expect(planner.beats.find((x) => x.id === beat.id)!.nodeId).toBe(ch1!.id);
    expect(planner.beats.find((x) => x.id === sceneBeat.id)!.nodeId).toBe(s.id);
    expect(planner.structure[1]!.children[0]!.children.map((x) => x.node.title)).toEqual(['Opening']);
    expect(planner.columns.filter((c) => c.node.kind === 'chapter').map((c) => c.node.title)).toEqual(['Ch 2', 'Ch 3', 'Ch 1', 'Ch 4', 'Ch 5', 'Ch 6']);
  });

  it('moves acts and scenes, and does nothing when the place is the same', () => {
    moveNode(db(), f.acts[1]!.id, { parentId: null, beforeId: f.acts[0]!.id });
    expect(getPlanner(db(), f.projectId).structure.map((t) => t.node.title).slice(0, 2)).toEqual(['Act 2', 'Act 1']);

    const s = scene(f.chapters[0]!.id, 'Opening');
    moveNode(db(), s.id, { parentId: f.chapters[1]!.id });
    const sceneParents = () => getPlanner(db(), f.projectId).structure.flatMap((a) => a.children).filter((c) => c.children.some((x) => x.node.id === s.id)).map((c) => c.node.title);
    expect(sceneParents()).toEqual(['Ch 2']);
    const logged = () => db().select().from(changelog).all().filter((r) => (r.change as { op?: string }).op === 'move').length;
    const before = logged();
    moveNode(db(), s.id, { parentId: f.chapters[1]!.id });
    expect(logged()).toBe(before);
  });

  it('only allows the right kind of parent and a real neighbour', () => {
    const s = scene(f.chapters[0]!.id, 'Opening');
    expect(() => moveNode(db(), f.acts[0]!.id, { parentId: f.acts[1]!.id })).toThrow(ValidationError);
    expect(() => moveNode(db(), f.chapters[0]!.id, { parentId: f.chapters[1]!.id })).toThrow(ValidationError);
    expect(() => moveNode(db(), f.chapters[0]!.id, { parentId: null })).toThrow(ValidationError);
    expect(() => moveNode(db(), s.id, { parentId: f.acts[0]!.id })).toThrow(ValidationError);
    expect(() => moveNode(db(), f.chapters[0]!.id, { parentId: f.acts[1]!.id, beforeId: f.chapters[1]!.id })).toThrow(ValidationError);
    expect(() => moveNode(db(), 'missing', { parentId: null })).toThrow(NotFoundError);
  });

  it('asks before reordering something readers have already seen', () => {
    const card = f.card('Note');
    const b = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    updateBeat(db(), b.id, { status: 'published' }, { confirmPublished: true });
    expect(() => moveNode(db(), f.chapters[0]!.id, { parentId: f.acts[1]!.id })).toThrow(ConfirmationRequiredError);
    expect(order(f.acts[0]!.id)).toEqual(['Ch 1', 'Ch 2', 'Ch 3']);
    moveNode(db(), f.chapters[0]!.id, { parentId: f.acts[1]!.id, confirmPublished: true });
    expect(order(f.acts[1]!.id)).toContain('Ch 1');
  });
});

describe('node details (meta)', () => {
  it('are trimmed, validated and shown in the chapter briefing', () => {
    const ch = f.chapters[0]!;
    updateNode(db(), ch.id, { meta: [{ label: ' POV ', value: ' Della ' }, { label: '', value: 'no label' }, { label: 'Empty', value: '  ' }] });
    expect(getPlanner(db(), f.projectId).columns.find((c) => c.node.id === ch.id)!.node.meta).toEqual([{ label: 'POV', value: 'Della' }]);
    expect(() => updateNode(db(), ch.id, { meta: 'nope' as never })).toThrow(ValidationError);
    expect(() => updateNode(db(), ch.id, { meta: Array.from({ length: 21 }, (_, i) => ({ label: `L${i}`, value: 'x' })) })).toThrow(ValidationError);
    expect(buildBriefing(db(), f.projectId, ch.id)).toContain('**POV:** Della');
    updateNode(db(), f.acts[0]!.id, { meta: [{ label: 'Setting', value: 'Rittenhouse' }], track: 'murder', wordTarget: 30000 });
    expect(getPlanner(db(), f.projectId).structure[0]!.node).toMatchObject({ track: 'murder', wordTarget: 30000, meta: [{ label: 'Setting', value: 'Rittenhouse' }] });
  });
});
