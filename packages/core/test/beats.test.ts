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
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;
const nodeOf = async (beatId: string) => (await getPlanner(db(), f.projectId)).beats.find((b) => b.id === beatId)?.nodeId;

describe('createBeat', () => {
  it('places a card or fact at an act (somewhere in it) or a chapter', async () => {
    const card = await f.card('Victim', 'victim');
    const atAct = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.acts[0]!.id, kind: 'introduce' });
    expect(atAct).toMatchObject({ audience: 'reader', status: 'planned', retireDisplay: null });
    const fact = await f.fact(card.id);
    const atChapter = await createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'plant', audience: 'both', readerText: 'A torn note', note: 'private' });
    expect(atChapter).toMatchObject({ audience: 'both', readerText: 'A torn note', note: 'private' });
  });

  it('defaults a retire beat to leaving the board, and lets you pick the resolved look', async () => {
    const card = await f.card('Red herring', 'suspect');
    expect((await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[2]!.id, kind: 'retire' })).retireDisplay).toBe('remove');
    expect((await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[3]!.id, kind: 'retire', retireDisplay: 'resolved' })).retireDisplay).toBe('resolved');
  });

  it('rejects bad input', async () => {
    const card = await f.card();
    const fact = await f.fact(card.id);
    const base = { targetType: 'card' as const, targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' as const };
    await expect(() => createBeat(db(), { ...base, kind: 'nope' as never })).rejects.toThrow(ValidationError);
    await expect(() => createBeat(db(), { ...base, audience: 'nobody' as never })).rejects.toThrow(ValidationError);
    await expect(() => createBeat(db(), { ...base, retireDisplay: 'resolved' })).rejects.toThrow(/retire/);
    await expect(() => createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'retire' })).rejects.toThrow(/card/);
    await expect(() => createBeat(db(), { ...base, targetId: 'nope' })).rejects.toThrow(NotFoundError);
    await expect(() => createBeat(db(), { ...base, nodeId: 'nope' })).rejects.toThrow(NotFoundError);
  });

  it('refuses an exact duplicate but allows other kinds at the same place', async () => {
    const card = await f.card();
    const base = { targetType: 'card' as const, targetId: card.id, nodeId: f.chapters[0]!.id };
    await createBeat(db(), { ...base, kind: 'introduce' });
    await expect(() => createBeat(db(), { ...base, kind: 'introduce' })).rejects.toThrow(/already placed/);
    expect(() => createBeat(db(), { ...base, kind: 'surface' })).not.toThrow();
  });
});

describe('moveBeat', () => {
  it('moves a planned beat between chapters, and from a chapter back to its act', async () => {
    const card = await f.card();
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    expect(await moveBeat(db(), beat.id, { nodeId: f.chapters[2]!.id })).toMatchObject({ warnings: [] });
    expect(await nodeOf(beat.id)).toBe(f.chapters[2]!.id);
    await moveBeat(db(), beat.id, { nodeId: f.acts[0]!.id });
    expect(await nodeOf(beat.id)).toBe(f.acts[0]!.id);
  });

  it('warns when the beat is already drafted', async () => {
    const card = await f.card();
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'drafted' });
    const result = await moveBeat(db(), beat.id, { nodeId: f.chapters[1]!.id });
    expect(result.warnings[0]).toMatch(/prose may need to change/);
    expect(result.beat.status).toBe('drafted');
  });

  it('refuses to move a published beat without confirmation, then allows it with', async () => {
    const card = await f.card();
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'published' });
    await expect(() => moveBeat(db(), beat.id, { nodeId: f.chapters[1]!.id })).rejects.toThrow(ConfirmationRequiredError);
    expect(await nodeOf(beat.id)).toBe(f.chapters[0]!.id);
    const result = await moveBeat(db(), beat.id, { nodeId: f.chapters[1]!.id, confirmPublished: true });
    expect(result.warnings[0]).toMatch(/published/);
    expect(await nodeOf(beat.id)).toBe(f.chapters[1]!.id);
  });

  it('refuses to land on a duplicate, and is a no-op onto the same node', async () => {
    const card = await f.card();
    const a = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[1]!.id, kind: 'introduce' });
    await expect(() => moveBeat(db(), a.id, { nodeId: f.chapters[1]!.id })).rejects.toThrow(/already placed/);
    expect((await moveBeat(db(), a.id, { nodeId: f.chapters[0]!.id })).warnings).toEqual([]);
  });

  it('rejects unknown beats and nodes, and logs each move', async () => {
    const card = await f.card();
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    await expect(() => moveBeat(db(), 'nope', { nodeId: f.chapters[1]!.id })).rejects.toThrow(NotFoundError);
    await expect(() => moveBeat(db(), beat.id, { nodeId: 'nope' })).rejects.toThrow(NotFoundError);
    await moveBeat(db(), beat.id, { nodeId: f.chapters[1]!.id });
    const moves = (await db().select().from(changelog).where(eq(changelog.entityId, beat.id))).filter((e) => (e.change as { op: string }).op === 'move');
    expect(moves).toHaveLength(1);
    expect(moves[0]!.change).toMatchObject({ from: f.chapters[0]!.id, to: f.chapters[1]!.id, status: 'planned' });
  });
});

describe('updateBeat', () => {
  it('updates kind, audience, status and texts', async () => {
    const card = await f.card();
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    const u = await updateBeat(db(), beat.id, { kind: 'surface', audience: 'protagonist', status: 'drafted', readerText: ' Reader sees this ', note: 'private' });
    expect(u).toMatchObject({ kind: 'surface', audience: 'protagonist', status: 'drafted', readerText: 'Reader sees this', note: 'private' });
  });

  it('manages retireDisplay as the kind changes', async () => {
    const card = await f.card();
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'surface' });
    expect((await updateBeat(db(), beat.id, { kind: 'retire' })).retireDisplay).toBe('remove');
    expect((await updateBeat(db(), beat.id, { retireDisplay: 'resolved' })).retireDisplay).toBe('resolved');
    expect((await updateBeat(db(), beat.id, { kind: 'resolve' })).retireDisplay).toBeNull();
    await expect(() => updateBeat(db(), beat.id, { retireDisplay: 'resolved' })).rejects.toThrow(/retire/);
  });

  it('guards published beats but still lets you change status and private notes', async () => {
    const card = await f.card();
    const beat = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'published' });
    await expect(() => updateBeat(db(), beat.id, { kind: 'surface' })).rejects.toThrow(ConfirmationRequiredError);
    await expect(() => updateBeat(db(), beat.id, { readerText: 'changed' })).rejects.toThrow(ConfirmationRequiredError);
    expect((await updateBeat(db(), beat.id, { note: 'fine' })).note).toBe('fine');
    expect((await updateBeat(db(), beat.id, { kind: 'surface' }, { confirmPublished: true })).kind).toBe('surface');
  });

  it('refuses a kind change that would duplicate another beat', async () => {
    const card = await f.card();
    const base = { targetType: 'card' as const, targetId: card.id, nodeId: f.chapters[0]!.id };
    await createBeat(db(), { ...base, kind: 'introduce' });
    const other = await createBeat(db(), { ...base, kind: 'surface' });
    await expect(() => updateBeat(db(), other.id, { kind: 'introduce' })).rejects.toThrow(/already placed/);
  });

  it('refuses to turn a fact beat into a retire', async () => {
    const card = await f.card();
    const fact = await f.fact(card.id);
    const beat = await createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'plant' });
    await expect(() => updateBeat(db(), beat.id, { kind: 'retire' })).rejects.toThrow(/card/);
  });
});

describe('deleteBeat', () => {
  it('deletes, and guards published beats', async () => {
    const card = await f.card();
    const planned = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    const published = await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[1]!.id, kind: 'surface', status: 'published' });
    await deleteBeat(db(), planned.id);
    await expect(() => deleteBeat(db(), published.id)).rejects.toThrow(ConfirmationRequiredError);
    await deleteBeat(db(), published.id, { confirmPublished: true });
    expect((await getPlanner(db(), f.projectId)).beats).toHaveLength(0);
    await expect(() => deleteBeat(db(), planned.id)).rejects.toThrow(NotFoundError);
  });
});
