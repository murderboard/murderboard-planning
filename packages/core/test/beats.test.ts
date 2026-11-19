import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  ConfirmationRequiredError,
  NotFoundError,
  ValidationError,
  changelog,
  createBeat,
  deleteBeat,
  getPlanner,
  moveBeat,
  updateBeat,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(() => {
  f = makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;
const nodeOf = (beatId: string) => getPlanner(db(), f.projectId).beats.find((b) => b.id === beatId)?.nodeId;

describe('createBeat', () => {
  it('places a card or fact at an act (somewhere in it) or a chapter', () => {
    const card = f.card('Victim', 'victim');
    const atAct = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.acts[0]!.id, kind: 'introduce' });
    expect(atAct).toMatchObject({ audience: 'reader', status: 'planned', retireDisplay: null });
    const fact = f.fact(card.id);
    const atChapter = createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'plant', audience: 'both', readerText: 'A torn note', note: 'private' });
    expect(atChapter).toMatchObject({ audience: 'both', readerText: 'A torn note', note: 'private' });
  });

  it('defaults a retire beat to leaving the board, and lets you pick the resolved look', () => {
    const card = f.card('Red herring', 'suspect');
    expect(createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[2]!.id, kind: 'retire' }).retireDisplay).toBe('remove');
    expect(createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[3]!.id, kind: 'retire', retireDisplay: 'resolved' }).retireDisplay).toBe('resolved');
  });

  it('rejects bad input', () => {
    const card = f.card();
    const fact = f.fact(card.id);
    const base = { targetType: 'card' as const, targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' as const };
    expect(() => createBeat(db(), { ...base, kind: 'nope' as never })).toThrow(ValidationError);
    expect(() => createBeat(db(), { ...base, audience: 'nobody' as never })).toThrow(ValidationError);
    expect(() => createBeat(db(), { ...base, retireDisplay: 'resolved' })).toThrow(/retire/);
    expect(() => createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'retire' })).toThrow(/card/);
    expect(() => createBeat(db(), { ...base, targetId: 'nope' })).toThrow(NotFoundError);
    expect(() => createBeat(db(), { ...base, nodeId: 'nope' })).toThrow(NotFoundError);
  });

  it('refuses an exact duplicate but allows other kinds at the same place', () => {
    const card = f.card();
    const base = { targetType: 'card' as const, targetId: card.id, nodeId: f.chapters[0]!.id };
    createBeat(db(), { ...base, kind: 'introduce' });
    expect(() => createBeat(db(), { ...base, kind: 'introduce' })).toThrow(/already placed/);
    expect(() => createBeat(db(), { ...base, kind: 'surface' })).not.toThrow();
  });
});

describe('moveBeat', () => {
  it('moves a planned beat between chapters, and from a chapter back to its act', () => {
    const card = f.card();
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    expect(moveBeat(db(), beat.id, { nodeId: f.chapters[2]!.id })).toMatchObject({ warnings: [] });
    expect(nodeOf(beat.id)).toBe(f.chapters[2]!.id);
    moveBeat(db(), beat.id, { nodeId: f.acts[0]!.id });
    expect(nodeOf(beat.id)).toBe(f.acts[0]!.id);
  });

  it('warns when the beat is already drafted', () => {
    const card = f.card();
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'drafted' });
    const result = moveBeat(db(), beat.id, { nodeId: f.chapters[1]!.id });
    expect(result.warnings[0]).toMatch(/prose may need to change/);
    expect(result.beat.status).toBe('drafted');
  });

  it('refuses to move a published beat without confirmation, then allows it with', () => {
    const card = f.card();
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'published' });
    expect(() => moveBeat(db(), beat.id, { nodeId: f.chapters[1]!.id })).toThrow(ConfirmationRequiredError);
    expect(nodeOf(beat.id)).toBe(f.chapters[0]!.id);
    const result = moveBeat(db(), beat.id, { nodeId: f.chapters[1]!.id, confirmPublished: true });
    expect(result.warnings[0]).toMatch(/published/);
    expect(nodeOf(beat.id)).toBe(f.chapters[1]!.id);
  });

  it('refuses to land on a duplicate, and is a no-op onto the same node', () => {
    const card = f.card();
    const a = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[1]!.id, kind: 'introduce' });
    expect(() => moveBeat(db(), a.id, { nodeId: f.chapters[1]!.id })).toThrow(/already placed/);
    expect(moveBeat(db(), a.id, { nodeId: f.chapters[0]!.id }).warnings).toEqual([]);
  });

  it('rejects unknown beats and nodes, and logs each move', () => {
    const card = f.card();
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    expect(() => moveBeat(db(), 'nope', { nodeId: f.chapters[1]!.id })).toThrow(NotFoundError);
    expect(() => moveBeat(db(), beat.id, { nodeId: 'nope' })).toThrow(NotFoundError);
    moveBeat(db(), beat.id, { nodeId: f.chapters[1]!.id });
    const moves = db().select().from(changelog).where(eq(changelog.entityId, beat.id)).all().filter((e) => (e.change as { op: string }).op === 'move');
    expect(moves).toHaveLength(1);
    expect(moves[0]!.change).toMatchObject({ from: f.chapters[0]!.id, to: f.chapters[1]!.id, status: 'planned' });
  });
});

describe('updateBeat', () => {
  it('updates kind, audience, status and texts', () => {
    const card = f.card();
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    const u = updateBeat(db(), beat.id, { kind: 'surface', audience: 'protagonist', status: 'drafted', readerText: ' Reader sees this ', note: 'private' });
    expect(u).toMatchObject({ kind: 'surface', audience: 'protagonist', status: 'drafted', readerText: 'Reader sees this', note: 'private' });
  });

  it('manages retireDisplay as the kind changes', () => {
    const card = f.card();
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'surface' });
    expect(updateBeat(db(), beat.id, { kind: 'retire' }).retireDisplay).toBe('remove');
    expect(updateBeat(db(), beat.id, { retireDisplay: 'resolved' }).retireDisplay).toBe('resolved');
    expect(updateBeat(db(), beat.id, { kind: 'resolve' }).retireDisplay).toBeNull();
    expect(() => updateBeat(db(), beat.id, { retireDisplay: 'resolved' })).toThrow(/retire/);
  });

  it('guards published beats but still lets you change status and private notes', () => {
    const card = f.card();
    const beat = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'published' });
    expect(() => updateBeat(db(), beat.id, { kind: 'surface' })).toThrow(ConfirmationRequiredError);
    expect(() => updateBeat(db(), beat.id, { readerText: 'changed' })).toThrow(ConfirmationRequiredError);
    expect(updateBeat(db(), beat.id, { note: 'fine' }).note).toBe('fine');
    expect(updateBeat(db(), beat.id, { kind: 'surface' }, { confirmPublished: true }).kind).toBe('surface');
  });

  it('refuses a kind change that would duplicate another beat', () => {
    const card = f.card();
    const base = { targetType: 'card' as const, targetId: card.id, nodeId: f.chapters[0]!.id };
    createBeat(db(), { ...base, kind: 'introduce' });
    const other = createBeat(db(), { ...base, kind: 'surface' });
    expect(() => updateBeat(db(), other.id, { kind: 'introduce' })).toThrow(/already placed/);
  });

  it('refuses to turn a fact beat into a retire', () => {
    const card = f.card();
    const fact = f.fact(card.id);
    const beat = createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'plant' });
    expect(() => updateBeat(db(), beat.id, { kind: 'retire' })).toThrow(/card/);
  });
});

describe('deleteBeat', () => {
  it('deletes, and guards published beats', () => {
    const card = f.card();
    const planned = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    const published = createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[1]!.id, kind: 'surface', status: 'published' });
    deleteBeat(db(), planned.id);
    expect(() => deleteBeat(db(), published.id)).toThrow(ConfirmationRequiredError);
    deleteBeat(db(), published.id, { confirmPublished: true });
    expect(getPlanner(db(), f.projectId).beats).toHaveLength(0);
    expect(() => deleteBeat(db(), planned.id)).toThrow(NotFoundError);
  });
});
