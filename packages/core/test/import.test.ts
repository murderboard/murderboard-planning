import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError, applyImport, createCard, createFact, findMatches, getPlanner, normalizeProposal, updateCard, type ImportItem } from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;
const cards = async () => (await getPlanner(db(), f.projectId)).cards;

describe('normalizeProposal', () => {
  it('accepts snake_case, coerces unknowns, trims, and drops empties and duplicates', () => {
    const out = normalizeProposal([
      {
        type: 'suspect',
        name: '  Theo Thomas ',
        aliases: ['the student', 'THEO THOMAS', '', 'the student'],
        private_notes: ' Hiding a debt ',
        sections: [{ title: ' Family history ', body: ' Old Philadelphia family. ' }, { title: 'Family HISTORY', body: 'Married into the Biddles.' }, { title: 'Empty', body: '  ' }, { body: 'Untitled text' }],
        facts: [
          { surface_text: 'Lied about his alibi', true_text: 'He was at the pawn shop', tag: 'red_herring' },
          { surface_text: 'lied about his alibi' },
          { surface_text: 'Same text', true_text: 'same text', tag: 'nonsense' },
          { surface_text: '   ' },
        ],
      },
      { type: 'spaceship', name: 'Mystery thing' },
      { type: 'suspect', name: 'theo thomas' },
      { name: '' },
      'junk',
    ]);
    expect(out).toEqual([
      {
        type: 'suspect',
        name: 'Theo Thomas',
        aliases: ['the student'],
        privateNotes: 'Hiding a debt',
        sections: [
          { title: 'Family history', body: 'Old Philadelphia family.\n\nMarried into the Biddles.' },
          { title: 'Notes', body: 'Untitled text' },
        ],
        facts: [
          { surfaceText: 'Lied about his alibi', trueText: 'He was at the pawn shop', tag: 'red_herring' },
          { surfaceText: 'Same text', trueText: null, tag: 'true' },
        ],
      },
      { type: 'other', name: 'Mystery thing', aliases: [], privateNotes: null, sections: [], facts: [] },
    ]);
  });

  it('returns nothing for non-lists', () => {
    expect(normalizeProposal(null)).toEqual([]);
    expect(normalizeProposal({ cards: [] })).toEqual([]);
  });
});

describe('findMatches', () => {
  it('matches by name or alias, ignoring case and accents', async () => {
    const existing = await createCard(db(), { projectId: f.projectId, type: 'suspect', name: 'Zoë Ames' });
    await updateCard(db(), existing.id, { aliases: ['Ms. A'] });
    const matches = await findMatches(db(), f.projectId, [
          { type: 'suspect', name: 'zoe ames', aliases: [], privateNotes: null, sections: [], facts: [] },
          { type: 'suspect', name: 'Someone', aliases: ['ms. a'], privateNotes: null, sections: [], facts: [] },
          { type: 'suspect', name: 'Nobody', aliases: [], privateNotes: null, sections: [], facts: [] },
        ]);
    expect(matches.map((m) => m?.id ?? null)).toEqual([existing.id, existing.id, null]);
  });
});

const item = (over: Partial<ImportItem> = {}): ImportItem => ({ action: 'create', type: 'suspect', name: 'Theo', aliases: [], privateNotes: null, sections: [], facts: [], ...over });

describe('applyImport', () => {
  it('creates cards with aliases, private notes and facts', async () => {
    const r = await applyImport(db(), f.projectId, [
          item({ aliases: ['the student'], privateNotes: 'Debt', facts: [{ surfaceText: 'Lied', trueText: 'Pawn shop', tag: 'red_herring' }] }),
        ]);
    expect(r).toEqual({ created: 1, merged: 0, skipped: 0, factsAdded: 1 });
    const [c] = await cards();
    expect(c!.card).toMatchObject({ name: 'Theo', type: 'suspect', aliases: ['the student'], privateNotes: 'Debt' });
    expect(c!.facts[0]).toMatchObject({ surfaceText: 'Lied', trueText: 'Pawn shop', tag: 'red_herring' });
  });

  it('merges into an existing card without duplicating facts, and keeps its name', async () => {
    const existing = await createCard(db(), { projectId: f.projectId, type: 'suspect', name: 'Theo Thomas' });
    await updateCard(db(), existing.id, { privateNotes: 'Old note' });
    await createFact(db(), { cardId: existing.id, surfaceText: 'Lied about his alibi' });
    const r = await applyImport(db(), f.projectId, [
          item({
            action: 'merge',
            mergeIntoId: existing.id,
            name: 'Theo',
            aliases: ['the student'],
            privateNotes: 'New note',
            facts: [{ surfaceText: 'lied about his alibi', trueText: null, tag: 'true' }, { surfaceText: 'Owns a red car', trueText: null, tag: 'true' }],
          }),
        ]);
    expect(r).toEqual({ created: 0, merged: 1, skipped: 0, factsAdded: 1 });
    const [c] = await cards();
    expect(c!.card.name).toBe('Theo Thomas');
    expect(c!.card.aliases).toEqual(['Theo', 'the student']);
    expect(c!.card.privateNotes).toBe('Old note\n\nNew note');
    expect(c!.facts.map((x) => x.surfaceText)).toEqual(['Lied about his alibi', 'Owns a red car']);
  });

  it('skips, and rejects a merge target from nowhere, leaving nothing half-written', async () => {
    expect((await applyImport(db(), f.projectId, [item({ action: 'skip' })])).skipped).toBe(1);
    expect(await cards()).toHaveLength(0);
    await expect(() => applyImport(db(), f.projectId, [item({ name: 'A' }), item({ action: 'merge', mergeIntoId: 'nope', name: 'B' })])).rejects.toThrow(NotFoundError);
    expect(await cards()).toHaveLength(0);
    await expect(() => applyImport(db(), 'nope', [])).rejects.toThrow(NotFoundError);
  });

  it('stores sections on create, and merges them by title on merge', async () => {
    await applyImport(db(), f.projectId, [item({ name: 'Margaret', sections: [{ title: 'Background', body: 'Old family.' }] })]);
    const [c] = await cards();
    expect(c!.card.sections).toEqual([{ title: 'Background', body: 'Old family.' }]);
    await applyImport(db(), f.projectId, [
            item({ action: 'merge', mergeIntoId: c!.card.id, name: 'Margaret', sections: [{ title: 'background', body: 'Lives near the square.' }, { title: 'Appearance', body: 'Tall.' }] }),
            item({ action: 'merge', mergeIntoId: c!.card.id, name: 'Margaret', sections: [{ title: 'Background', body: 'Old family.' }] }),
          ]);
    expect((await cards())[0]!.card.sections).toEqual([
      { title: 'Background', body: 'Old family.\n\nLives near the square.' },
      { title: 'Appearance', body: 'Tall.' },
    ]);
  });

  it('cleans items again, so a hand-edited blank name is skipped', async () => {
    expect(await applyImport(db(), f.projectId, [item({ name: '   ' })])).toMatchObject({ created: 0, skipped: 1 });
  });
});
