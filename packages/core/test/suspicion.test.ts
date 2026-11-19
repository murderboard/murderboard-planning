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
beforeEach(() => {
  f = makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;
const level = (cardId: string, i: number | null) => getSuspicion(db(), f.projectId, i === null ? null : f.chapters[i]!.id).find((s) => s.cardId === cardId);

describe('suspicion', () => {
  it('defaults suspects to unsuspected and carries a set level forward', () => {
    const theo = f.card('Theo', 'suspect');
    f.card('Note', 'evidence');
    expect(level(theo.id, 2)).toMatchObject({ level: 'unsuspected', setAtNodeId: null });
    setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'suspected', note: 'Lied about the alibi' });
    setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[4]!.id, level: 'cleared' });
    expect(level(theo.id, 0)).toMatchObject({ level: 'unsuspected' });
    expect(level(theo.id, 1)).toMatchObject({ level: 'suspected', note: 'Lied about the alibi', changesHere: true });
    expect(level(theo.id, 3)).toMatchObject({ level: 'suspected', changesHere: false, setAtNodeId: f.chapters[1]!.id });
    expect(level(theo.id, 4)).toMatchObject({ level: 'cleared', changesHere: true });
    expect(level(theo.id, null)).toMatchObject({ level: 'cleared' });
    expect(getSuspicion(db(), f.projectId, null).map((s) => s.cardId)).toEqual([theo.id]);
  });

  it('replaces a level set at the same chapter and can clear it', () => {
    const theo = f.card('Theo', 'suspect');
    setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'suspected' });
    setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'prime_suspect' });
    expect(level(theo.id, 1)?.level).toBe('prime_suspect');
    clearSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id });
    expect(level(theo.id, 1)?.level).toBe('unsuspected');
  });

  it('validates', () => {
    const theo = f.card('Theo', 'suspect');
    expect(() => setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[0]!.id, level: 'guilty' as never })).toThrow(ValidationError);
    expect(() => setSuspicion(db(), { cardId: theo.id, nodeId: f.acts[0]!.id, level: 'suspected' })).toThrow(/not an act/);
    expect(() => setSuspicion(db(), { cardId: 'nope', nodeId: f.chapters[0]!.id, level: 'suspected' })).toThrow(NotFoundError);
    expect(() => setSuspicion(db(), { cardId: theo.id, nodeId: 'nope', level: 'suspected' })).toThrow(NotFoundError);
    expect(() => getSuspicion(db(), f.projectId, 'nope')).toThrow(NotFoundError);
  });

  it('flags a jump with no beat about the suspect, and accepts one with a beat', () => {
    const theo = f.card('Theo', 'suspect');
    createBeat(db(), { targetType: 'card', targetId: theo.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[2]!.id, level: 'suspected' });
    const rules = () => getPlanner(db(), f.projectId).attention.filter((a) => a.rule === 'suspicion_jump');
    expect(rules()).toHaveLength(1);
    expect(rules()[0]!.message).toContain('unsuspected to suspected in Ch 3');

    const fact = f.fact(theo.id, 'Seen near the scene');
    createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[2]!.id, kind: 'surface' });
    expect(rules()).toHaveLength(0);

    // Holding the same level somewhere else is not a jump.
    setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[4]!.id, level: 'suspected' });
    expect(rules()).toHaveLength(0);
  });
});

describe('timeline', () => {
  it('creates ordered events linked to cards, edits, reorders and deletes them', () => {
    const a = f.card('Della', 'victim');
    const b = f.card('Theo', 'suspect');
    const e1 = createTimelineEvent(db(), f.projectId, { whenLabel: 'Friday 9pm', publicVersion: 'Della left the party', trueVersion: 'Della was taken', cardIds: [a.id, b.id, a.id] });
    const e2 = createTimelineEvent(db(), f.projectId, { whenLabel: 'Friday 11pm' });
    const e0 = createTimelineEvent(db(), f.projectId, { whenLabel: 'Friday 6pm', afterId: null });
    expect(e1.cardIds.sort()).toEqual([a.id, b.id].sort());
    expect(listTimeline(db(), f.projectId).map((t) => t.event.whenLabel)).toEqual(['Friday 9pm', 'Friday 11pm', 'Friday 6pm']);

    moveTimelineEvent(db(), e0.event.id, 'earlier');
    moveTimelineEvent(db(), e0.event.id, 'earlier');
    expect(listTimeline(db(), f.projectId).map((t) => t.event.whenLabel)).toEqual(['Friday 6pm', 'Friday 9pm', 'Friday 11pm']);
    moveTimelineEvent(db(), e0.event.id, 'earlier');

    const updated = updateTimelineEvent(db(), e2.event.id, { trueVersion: 'Theo drove away', cardIds: [b.id] });
    expect(updated).toMatchObject({ cardIds: [b.id], event: { trueVersion: 'Theo drove away' } });
    expect(updateTimelineEvent(db(), e2.event.id, { publicVersion: null }).event.publicVersion).toBeNull();

    deleteTimelineEvent(db(), e1.event.id);
    expect(listTimeline(db(), f.projectId).map((t) => t.event.whenLabel)).toEqual(['Friday 6pm', 'Friday 11pm']);
  });

  it('validates', () => {
    expect(() => createTimelineEvent(db(), f.projectId, { whenLabel: ' ' })).toThrow(ValidationError);
    expect(() => createTimelineEvent(db(), 'nope', { whenLabel: 'x' })).toThrow(NotFoundError);
    expect(() => createTimelineEvent(db(), f.projectId, { whenLabel: 'x', cardIds: ['nope'] })).toThrow(NotFoundError);
    expect(() => createTimelineEvent(db(), f.projectId, { whenLabel: 'x', afterId: 'nope' })).toThrow(ValidationError);
    expect(() => updateTimelineEvent(db(), 'nope', { whenLabel: 'x' })).toThrow(NotFoundError);
    expect(() => deleteTimelineEvent(db(), 'nope')).toThrow(NotFoundError);
    expect(() => moveTimelineEvent(db(), 'nope', 'later')).toThrow(NotFoundError);
  });
});
