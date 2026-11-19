import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  ConfirmationRequiredError,
  NotFoundError,
  ValidationError,
  addNode,
  changelog,
  createBeat,
  deleteNode,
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
