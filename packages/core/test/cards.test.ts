import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfirmationRequiredError,
  NotFoundError,
  ValidationError,
  createBeat,
  createCard,
  createFact,
  deleteCard,
  deleteFact,
  getPlanner,
  updateCard,
  updateFact,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(() => {
  f = makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

describe('cards', () => {
  it('creates, validates, updates', () => {
    const card = createCard(db(), { projectId: f.projectId, type: 'suspect', name: ' Theo ' });
    expect(card).toMatchObject({ name: 'Theo', type: 'suspect', canonStatus: 'current', aliases: [] });
    expect(() => createCard(db(), { projectId: f.projectId, type: 'suspect', name: ' ' })).toThrow(ValidationError);
    expect(() => createCard(db(), { projectId: f.projectId, type: 'dragon' as never, name: 'x' })).toThrow(ValidationError);
    expect(() => createCard(db(), { projectId: 'nope', type: 'suspect', name: 'x' })).toThrow(NotFoundError);

    const u = updateCard(db(), card.id, { name: 'Theo Thomas', type: 'poi', aliases: [' the student ', ''], privateNotes: 'secret', canonStatus: 'superseded' });
    expect(u).toMatchObject({ name: 'Theo Thomas', type: 'poi', aliases: ['the student'], privateNotes: 'secret', canonStatus: 'superseded' });
    expect(updateCard(db(), card.id, { privateNotes: null }).privateNotes).toBeNull();
  });

  it('lists cards in creation order with their facts', () => {
    const a = f.card('A');
    const b = f.card('B');
    f.fact(a.id, 'one');
    f.fact(a.id, 'two');
    const planner = getPlanner(db(), f.projectId);
    expect(planner.cards.map((c) => c.card.name)).toEqual(['A', 'B']);
    expect(planner.cards[0]!.facts.map((x) => x.surfaceText)).toEqual(['one', 'two']);
    expect(planner.cards[1]!.card.id).toBe(b.id);
  });

  it('deleting a card removes its facts and every beat on it or them', () => {
    const card = f.card();
    const fact = f.fact(card.id);
    createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[1]!.id, kind: 'plant' });
    const other = f.card();
    createBeat(db(), { targetType: 'card', targetId: other.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });

    expect(deleteCard(db(), card.id)).toEqual({ removedBeats: 2 });
    const planner = getPlanner(db(), f.projectId);
    expect(planner.cards.map((c) => c.card.id)).toEqual([other.id]);
    expect(planner.beats).toHaveLength(1);
  });

  it('asks before deleting a card with published beats', () => {
    const card = f.card();
    createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'published' });
    expect(() => deleteCard(db(), card.id)).toThrow(ConfirmationRequiredError);
    expect(deleteCard(db(), card.id, { confirmPublished: true })).toEqual({ removedBeats: 1 });
  });
});

describe('facts', () => {
  it('stores surface and true readings separately', () => {
    const card = f.card('Note', 'evidence');
    const fact = createFact(db(), { cardId: card.id, surfaceText: 'Della belongs to me', trueText: 'Written by the fixer', tag: 'misleading' });
    expect(fact).toMatchObject({ surfaceText: 'Della belongs to me', trueText: 'Written by the fixer', tag: 'misleading' });
    expect(createFact(db(), { cardId: card.id, surfaceText: 'Plain' }).trueText).toBeNull();
  });

  it('validates and updates', () => {
    const card = f.card();
    const fact = f.fact(card.id, 'old');
    expect(() => createFact(db(), { cardId: card.id, surfaceText: '' })).toThrow(ValidationError);
    expect(() => createFact(db(), { cardId: card.id, surfaceText: 'x', tag: 'bogus' as never })).toThrow(ValidationError);
    expect(() => createFact(db(), { cardId: 'nope', surfaceText: 'x' })).toThrow(NotFoundError);
    expect(updateFact(db(), fact.id, { surfaceText: 'new', trueText: 'real', tag: 'red_herring' })).toMatchObject({ surfaceText: 'new', trueText: 'real', tag: 'red_herring' });
    expect(updateFact(db(), fact.id, { trueText: null }).trueText).toBeNull();
  });

  it('deleting a fact removes its beats only', () => {
    const card = f.card();
    const fact = f.fact(card.id);
    createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'plant' });
    expect(deleteFact(db(), fact.id)).toEqual({ removedBeats: 1 });
    expect(getPlanner(db(), f.projectId).beats).toHaveLength(1);
  });
});
