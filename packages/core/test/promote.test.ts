import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfirmationRequiredError, ValidationError, createBeat, getBoard, getCardDetail, getPlanner, nameFromFact, promoteFact } from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(() => {
  f = makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

describe('promoting a fact to its own card', () => {
  it('moves the fact and its beats to a new finding card, introduced and linked where the fact first shows up', () => {
    const victim = f.card('Person A', 'victim');
    const fact = f.fact(victim.id, 'Was struggling with an opioid addiction.');
    createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[4]!.id, kind: 'reframe' });
    const plant = createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[1]!.id, kind: 'plant', audience: 'both' });

    const { card, connection } = promoteFact(db(), fact.id);
    expect(card).toMatchObject({ type: 'finding', name: 'Was struggling with an opioid addiction', projectId: f.projectId });

    const planner = getPlanner(db(), f.projectId);
    expect(planner.cards.find((c) => c.card.id === victim.id)!.facts).toEqual([]);
    expect(planner.cards.find((c) => c.card.id === card.id)!.facts.map((x) => x.id)).toEqual([fact.id]);
    // The fact's beats follow it (same fact id); the new card is introduced at the earliest one, to the same audience.
    expect(planner.beats.filter((b) => b.targetId === fact.id)).toHaveLength(2);
    expect(planner.beats.filter((b) => b.targetType === 'card' && b.targetId === card.id)).toEqual([
      expect.objectContaining({ kind: 'introduce', nodeId: plant.nodeId, audience: 'both', status: 'planned' }),
    ]);

    expect(connection).toMatchObject({ fromCardId: card.id, toCardId: victim.id, type: 'related' });
    const detail = getCardDetail(db(), victim.id);
    expect(detail.connections).toEqual([expect.objectContaining({ otherCardId: card.id, revealedAt: f.chapters[1]!.id })]);
  });

  it('puts the new card on the board once it is introduced', () => {
    const victim = f.card('Person A', 'victim');
    createBeat(db(), { targetType: 'card', targetId: victim.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    const fact = f.fact(victim.id, 'Owed money to the wrong people');
    createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[2]!.id, kind: 'surface' });
    const { card } = promoteFact(db(), fact.id, { name: 'The debt' });
    expect(getBoard(db(), f.projectId, f.chapters[1]!.id).cards.map((c) => c.card.name)).toEqual(['Person A']);
    expect(getBoard(db(), f.projectId, f.chapters[2]!.id).cards.map((c) => c.card.name)).toEqual(expect.arrayContaining(['Person A', 'The debt']));
    expect(card.name).toBe('The debt');
  });

  it('leaves an unplaced fact unplaced, with a hidden connection', () => {
    const victim = f.card('Person A', 'victim');
    const fact = f.fact(victim.id, 'Kept a second phone');
    const { card } = promoteFact(db(), fact.id);
    expect(getPlanner(db(), f.projectId).beats.filter((b) => b.targetId === card.id)).toEqual([]);
    expect(getCardDetail(db(), card.id).connections).toEqual([expect.objectContaining({ otherCardId: victim.id, revealedAt: null })]);
  });

  it('asks before moving a fact readers have already seen, and validates its input', () => {
    const victim = f.card('Person A', 'victim');
    const fact = f.fact(victim.id, 'Seen');
    createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'surface', status: 'published' });
    expect(() => promoteFact(db(), fact.id)).toThrow(ConfirmationRequiredError);
    expect(() => promoteFact(db(), fact.id, { name: ' ', confirmPublished: true })).toThrow(ValidationError);
    expect(() => promoteFact(db(), fact.id, { type: 'dragon' as never, confirmPublished: true })).toThrow(ValidationError);
    expect(promoteFact(db(), fact.id, { confirmPublished: true }).card.name).toBe('Seen');
  });

  it('names the card from the start of a long fact, cut at a word', () => {
    expect(nameFromFact('  Short one. ')).toBe('Short one');
    const long = nameFromFact('Was secretly meeting the groundskeeper every Thursday night behind the boathouse, for years');
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long).toBe('Was secretly meeting the groundskeeper every Thursday night');
  });
});
