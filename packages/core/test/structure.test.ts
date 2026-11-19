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
  deleteNode,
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
