import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NotFoundError,
  ValidationError,
  clearSuspicion,
  createBeat,
  createTimelineEvent,
  deleteTimelineEvent,
  getPlanner,
  getSuspicion,
  listTimeline,
  moveTimelineEvent,
  setSuspicion,
  updateTimelineEvent,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;
const level = async (cardId: string, i: number | null) => (await getSuspicion(db(), f.projectId, i === null ? null : f.chapters[i]!.id)).find((s) => s.cardId === cardId);

describe('suspicion', () => {
  it('defaults suspects to unsuspected and carries a set level forward', async () => {
    const theo = await f.card('Theo', 'suspect');
    await f.card('Note', 'evidence');
    expect(await level(theo.id, 2)).toMatchObject({ level: 'unsuspected', setAtNodeId: null });
    await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'suspected', note: 'Lied about the alibi' });
    await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[4]!.id, level: 'cleared' });
    expect(await level(theo.id, 0)).toMatchObject({ level: 'unsuspected' });
    expect(await level(theo.id, 1)).toMatchObject({ level: 'suspected', note: 'Lied about the alibi', changesHere: true });
    expect(await level(theo.id, 3)).toMatchObject({ level: 'suspected', changesHere: false, setAtNodeId: f.chapters[1]!.id });
    expect(await level(theo.id, 4)).toMatchObject({ level: 'cleared', changesHere: true });
    expect(await level(theo.id, null)).toMatchObject({ level: 'cleared' });
    expect((await getSuspicion(db(), f.projectId, null)).map((s) => s.cardId)).toEqual([theo.id]);
  });

  it('replaces a level set at the same chapter and can clear it', async () => {
    const theo = await f.card('Theo', 'suspect');
    await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'suspected' });
    await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'prime_suspect' });
    expect((await level(theo.id, 1))?.level).toBe('prime_suspect');
    await clearSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id });
    expect((await level(theo.id, 1))?.level).toBe('unsuspected');
  });

  it('validates', async () => {
    const theo = await f.card('Theo', 'suspect');
    await expect(() => setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[0]!.id, level: 'guilty' as never })).rejects.toThrow(ValidationError);
    await expect(() => setSuspicion(db(), { cardId: theo.id, nodeId: f.acts[0]!.id, level: 'suspected' })).rejects.toThrow(/not an act/);
    await expect(() => setSuspicion(db(), { cardId: 'nope', nodeId: f.chapters[0]!.id, level: 'suspected' })).rejects.toThrow(NotFoundError);
    await expect(() => setSuspicion(db(), { cardId: theo.id, nodeId: 'nope', level: 'suspected' })).rejects.toThrow(NotFoundError);
    await expect(() => getSuspicion(db(), f.projectId, 'nope')).rejects.toThrow(NotFoundError);
  });

  it('flags a jump with no beat about the suspect, and accepts one with a beat', async () => {
    const theo = await f.card('Theo', 'suspect');
    await createBeat(db(), { targetType: 'card', targetId: theo.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[2]!.id, level: 'suspected' });
    const rules = async () => (await getPlanner(db(), f.projectId)).attention.filter((a) => a.rule === 'suspicion_jump');
    expect(await rules()).toHaveLength(1);
    expect((await rules())[0]!.message).toContain('unsuspected to suspected in Ch 3');

    const fact = await f.fact(theo.id, 'Seen near the scene');
    await createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[2]!.id, kind: 'surface' });
    expect(await rules()).toHaveLength(0);

    // Holding the same level somewhere else is not a jump.
    await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[4]!.id, level: 'suspected' });
    expect(await rules()).toHaveLength(0);
  });
});

describe('timeline', () => {
  it('creates ordered events linked to cards, edits, reorders and deletes them', async () => {
    const a = await f.card('Della', 'victim');
    const b = await f.card('Theo', 'suspect');
    const e1 = await createTimelineEvent(db(), f.projectId, { whenLabel: 'Friday 9pm', publicVersion: 'Della left the party', trueVersion: 'Della was taken', cardIds: [a.id, b.id, a.id] });
    const e2 = await createTimelineEvent(db(), f.projectId, { whenLabel: 'Friday 11pm' });
    const e0 = await createTimelineEvent(db(), f.projectId, { whenLabel: 'Friday 6pm', afterId: null });
    expect(e1.cardIds.sort()).toEqual([a.id, b.id].sort());
    expect((await listTimeline(db(), f.projectId)).map((t) => t.event.whenLabel)).toEqual(['Friday 9pm', 'Friday 11pm', 'Friday 6pm']);

    await moveTimelineEvent(db(), e0.event.id, 'earlier');
    await moveTimelineEvent(db(), e0.event.id, 'earlier');
    expect((await listTimeline(db(), f.projectId)).map((t) => t.event.whenLabel)).toEqual(['Friday 6pm', 'Friday 9pm', 'Friday 11pm']);
    await moveTimelineEvent(db(), e0.event.id, 'earlier');

    const updated = await updateTimelineEvent(db(), e2.event.id, { trueVersion: 'Theo drove away', cardIds: [b.id] });
    expect(updated).toMatchObject({ cardIds: [b.id], event: { trueVersion: 'Theo drove away' } });
    expect((await updateTimelineEvent(db(), e2.event.id, { publicVersion: null })).event.publicVersion).toBeNull();

    await deleteTimelineEvent(db(), e1.event.id);
    expect((await listTimeline(db(), f.projectId)).map((t) => t.event.whenLabel)).toEqual(['Friday 6pm', 'Friday 11pm']);
  });

  it('validates', async () => {
    await expect(() => createTimelineEvent(db(), f.projectId, { whenLabel: ' ' })).rejects.toThrow(ValidationError);
    await expect(() => createTimelineEvent(db(), 'nope', { whenLabel: 'x' })).rejects.toThrow(NotFoundError);
    await expect(() => createTimelineEvent(db(), f.projectId, { whenLabel: 'x', cardIds: ['nope'] })).rejects.toThrow(NotFoundError);
    await expect(() => createTimelineEvent(db(), f.projectId, { whenLabel: 'x', afterId: 'nope' })).rejects.toThrow(ValidationError);
    await expect(() => updateTimelineEvent(db(), 'nope', { whenLabel: 'x' })).rejects.toThrow(NotFoundError);
    await expect(() => deleteTimelineEvent(db(), 'nope')).rejects.toThrow(NotFoundError);
    await expect(() => moveTimelineEvent(db(), 'nope', 'later')).rejects.toThrow(NotFoundError);
  });
});
