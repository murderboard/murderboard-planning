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
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

describe('cards', () => {
  it('creates, validates, updates', async () => {
    const card = await createCard(db(), { projectId: f.projectId, type: 'suspect', name: ' Theo ' });
    expect(card).toMatchObject({ name: 'Theo', type: 'suspect', canonStatus: 'current', aliases: [] });
    await expect(() => createCard(db(), { projectId: f.projectId, type: 'suspect', name: ' ' })).rejects.toThrow(ValidationError);
    await expect(() => createCard(db(), { projectId: f.projectId, type: 'dragon' as never, name: 'x' })).rejects.toThrow(ValidationError);
    await expect(() => createCard(db(), { projectId: 'nope', type: 'suspect', name: 'x' })).rejects.toThrow(NotFoundError);

    const u = await updateCard(db(), card.id, { name: 'Theo Thomas', type: 'poi', aliases: [' the student ', ''], privateNotes: 'secret', canonStatus: 'superseded' });
    expect(u).toMatchObject({ name: 'Theo Thomas', type: 'poi', aliases: ['the student'], privateNotes: 'secret', canonStatus: 'superseded' });
    expect((await updateCard(db(), card.id, { privateNotes: null })).privateNotes).toBeNull();
  });

  it('lists cards in creation order with their facts', async () => {
    const a = await f.card('A');
    const b = await f.card('B');
    await f.fact(a.id, 'one');
    await f.fact(a.id, 'two');
    const planner = await getPlanner(db(), f.projectId);
    expect(planner.cards.map((c) => c.card.name)).toEqual(['A', 'B']);
    expect(planner.cards[0]!.facts.map((x) => x.surfaceText)).toEqual(['one', 'two']);
    expect(planner.cards[1]!.card.id).toBe(b.id);
  });

  it('deleting a card removes its facts and every beat on it or them', async () => {
    const card = await f.card();
    const fact = await f.fact(card.id);
    await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    await createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[1]!.id, kind: 'plant' });
    const other = await f.card();
    await createBeat(db(), { targetType: 'card', targetId: other.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });

    expect(await deleteCard(db(), card.id)).toEqual({ removedBeats: 2 });
    const planner = await getPlanner(db(), f.projectId);
    expect(planner.cards.map((c) => c.card.id)).toEqual([other.id]);
    expect(planner.beats).toHaveLength(1);
  });

  it('asks before deleting a card with published beats', async () => {
    const card = await f.card();
    await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce', status: 'published' });
    await expect(() => deleteCard(db(), card.id)).rejects.toThrow(ConfirmationRequiredError);
    expect(await deleteCard(db(), card.id, { confirmPublished: true })).toEqual({ removedBeats: 1 });
  });
});

describe('facts', () => {
  it('stores surface and true readings separately', async () => {
    const card = await f.card('Note', 'evidence');
    const fact = await createFact(db(), { cardId: card.id, surfaceText: 'Della belongs to me', trueText: 'Written by the fixer', tag: 'misleading' });
    expect(fact).toMatchObject({ surfaceText: 'Della belongs to me', trueText: 'Written by the fixer', tag: 'misleading' });
    expect((await createFact(db(), { cardId: card.id, surfaceText: 'Plain' })).trueText).toBeNull();
  });

  it('validates and updates', async () => {
    const card = await f.card();
    const fact = await f.fact(card.id, 'old');
    await expect(() => createFact(db(), { cardId: card.id, surfaceText: '' })).rejects.toThrow(ValidationError);
    await expect(() => createFact(db(), { cardId: card.id, surfaceText: 'x', tag: 'bogus' as never })).rejects.toThrow(ValidationError);
    await expect(() => createFact(db(), { cardId: 'nope', surfaceText: 'x' })).rejects.toThrow(NotFoundError);
    expect(await updateFact(db(), fact.id, { surfaceText: 'new', trueText: 'real', tag: 'red_herring' })).toMatchObject({ surfaceText: 'new', trueText: 'real', tag: 'red_herring' });
    expect((await updateFact(db(), fact.id, { trueText: null })).trueText).toBeNull();
  });

  it('deleting a fact removes its beats only', async () => {
    const card = await f.card();
    const fact = await f.fact(card.id);
    await createBeat(db(), { targetType: 'card', targetId: card.id, nodeId: f.chapters[0]!.id, kind: 'introduce' });
    await createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: f.chapters[0]!.id, kind: 'plant' });
    expect(await deleteFact(db(), fact.id)).toEqual({ removedBeats: 1 });
    expect((await getPlanner(db(), f.projectId)).beats).toHaveLength(1);
  });
});
