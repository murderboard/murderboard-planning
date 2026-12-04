import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NotFoundError,
  ValidationError,
  createBeat,
  createConnection,
  createFact,
  getCardDetail,
  getKnown,
  type Audience,
  type BeatKind,
  type BeatTargetType,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

const place = (type: BeatTargetType, id: string, nodeId: string, kind: BeatKind, extra: Record<string, unknown> = {}) =>
  createBeat(db(), { targetType: type, targetId: id, nodeId, kind, ...extra });
const known = (i: number | null, audience: Audience = 'reader') => getKnown(db(), f.projectId, i === null ? null : f.chapters[i]!.id, audience);

/** Note card with one misleading fact: surfaces Ch2, reframed Ch4, resolved Ch6. */
async function misleadingNote() {
  const note = await f.card('Note', 'evidence');
  const fact = await createFact(db(), { cardId: note.id, surfaceText: 'Written by Victor Sr.', trueText: 'Written by Victor Jr.', tag: 'misleading' });
  await place('card', note.id, f.chapters[0]!.id, 'introduce');
  await place('fact', fact.id, f.chapters[1]!.id, 'surface');
  await place('fact', fact.id, f.chapters[3]!.id, 'reframe', { readerText: 'The handwriting is a younger hand' });
  await place('fact', fact.id, f.chapters[5]!.id, 'resolve');
  return { note, fact };
}

describe('known at chapter', () => {
  it('shows reveals and reframes at any chapter without leaking the true reading early', async () => {
    const { fact } = await misleadingNote();
    const phaseAt = async (i: number) => (await known(i)).cards[0]!.facts[0];

    expect(await phaseAt(0)).toBeUndefined();
    expect(await phaseAt(1)).toMatchObject({ phase: 'known', text: 'Written by Victor Sr.' });
    expect(await phaseAt(2)).toMatchObject({ phase: 'known', text: 'Written by Victor Sr.' });
    expect(await phaseAt(3)).toMatchObject({ phase: 'reframed', text: 'The handwriting is a younger hand' });
    expect(await phaseAt(4)).toMatchObject({ phase: 'reframed' });
    expect(await phaseAt(5)).toMatchObject({ phase: 'resolved', text: 'Written by Victor Jr.' });
    expect((await phaseAt(5))!.factId).toBe(fact.id);

    for (const i of [0, 1, 2]) expect(JSON.stringify(await known(i))).not.toContain('Victor Jr.');
    // Planning-only fields never appear, at any chapter.
    for (const i of [1, 3, 5]) expect(JSON.stringify(await known(i))).not.toMatch(/trueText|privateNotes|canonStatus|misleading|red_herring/);
  });

  it('tracks where a fact first reached the audience and where it last changed', async () => {
    await misleadingNote();
    expect((await known(4)).cards[0]!.facts[0]).toMatchObject({ sinceNodeId: f.chapters[1]!.id, lastNodeId: f.chapters[3]!.id });
  });

  it('reports a planted fact as planted, then known when surfaced', async () => {
    const card = await f.card('Bag');
    const fact = await f.fact(card.id, 'A red bag by the door');
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('fact', fact.id, f.chapters[0]!.id, 'plant');
    await place('fact', fact.id, f.chapters[2]!.id, 'surface');
    expect((await known(1)).cards[0]!.facts[0]!.phase).toBe('planted');
    expect((await known(2)).cards[0]!.facts[0]!.phase).toBe('known');
  });

  it('keeps reader and protagonist knowledge apart', async () => {
    const card = await f.card('Letter');
    const seenByReader = await f.fact(card.id, 'Reader saw it on the desk');
    const protagonistOnly = await f.fact(card.id, 'Protagonist read the postmark');
    const both = await f.fact(card.id, 'Both saw the stamp');
    await place('card', card.id, f.chapters[0]!.id, 'introduce', { audience: 'both' });
    await place('fact', seenByReader.id, f.chapters[1]!.id, 'surface', { audience: 'reader' });
    await place('fact', protagonistOnly.id, f.chapters[1]!.id, 'surface', { audience: 'protagonist' });
    await place('fact', both.id, f.chapters[1]!.id, 'surface', { audience: 'both' });

    const texts = async (a: Audience) => (await known(1, a)).cards[0]!.facts.map((x) => x.text);
    expect(await texts('reader')).toEqual(['Reader saw it on the desk', 'Both saw the stamp']);
    expect(await texts('protagonist')).toEqual(['Protagonist read the postmark', 'Both saw the stamp']);
  });

  it('lists cards the audience has met, including retired ones in their state', async () => {
    const gone = await f.card('Throwaway', 'suspect');
    const kept = await f.card('Cleared', 'suspect');
    await f.card('Unmet');
    for (const c of [gone, kept]) await place('card', c.id, f.chapters[0]!.id, 'introduce');
    await place('card', gone.id, f.chapters[2]!.id, 'retire');
    await place('card', kept.id, f.chapters[2]!.id, 'retire', { retireDisplay: 'resolved' });
    expect((await known(1)).cards.map((c) => [c.card.name, c.state])).toEqual([['Throwaway', 'active'], ['Cleared', 'active']]);
    expect((await known(2)).cards.map((c) => [c.card.name, c.state])).toEqual([['Throwaway', 'gone'], ['Cleared', 'resolved']]);
  });

  it('only counts act-level beats once the act has finished', async () => {
    const card = await f.card('Somewhere in Act 1');
    await place('card', card.id, f.acts[0]!.id, 'introduce');
    expect((await known(1)).cards).toEqual([]);
    expect((await known(2)).cards).toHaveLength(1);
    const broad = (await known(2)).changes[0]!;
    expect(broad).toMatchObject({ cardName: 'Somewhere in Act 1', kind: 'introduce', nodeTitle: 'Act 1', broad: true });
  });

  it('lists what changed in this chapter, in order, and nothing for the overview', async () => {
    const { fact } = await misleadingNote();
    await place('card', (await f.card('Other')).id, f.chapters[3]!.id, 'introduce');
    expect((await known(3)).changes.map((c) => [c.cardName, c.kind, c.text])).toEqual([
      ['Other', 'introduce', ''],
      ['Note', 'reframe', 'The handwriting is a younger hand'],
    ]);
    expect((await known(3)).changes[1]!.factId).toBe(fact.id);
    expect((await known(2)).changes).toEqual([]);
    expect((await known(null)).changes).toEqual([]);
    expect((await known(null)).cards[0]!.facts[0]).toMatchObject({ phase: 'resolved' });
    expect((await known(null)).scopeTitle).toBe('Whole story');
  });

  it('includes changes from the chapter\'s scenes', async () => {
    const card = await f.card('Clue');
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    const fact = await f.fact(card.id, 'Scratch marks');
    await place('fact', fact.id, f.chapters[0]!.id, 'plant');
    expect((await known(0)).changes.map((c) => c.kind)).toEqual(['introduce', 'plant']);
  });

  it('shows connections once revealed and both ends are known', async () => {
    const a = await f.card('A');
    const b = await f.card('B');
    await place('card', a.id, f.chapters[0]!.id, 'introduce');
    await place('card', b.id, f.chapters[1]!.id, 'introduce');
    await createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id, label: 'Same ring', revealNodeId: f.chapters[2]!.id });
    expect((await known(1)).connections).toEqual([]);
    expect((await known(2)).connections.map((c) => [c.fromName, c.toName, c.label])).toEqual([['A', 'B', 'Same ring']]);
  });

  it('rejects bad input', async () => {
    await expect(() => getKnown(db(), f.projectId, null, 'nobody' as never)).rejects.toThrow(ValidationError);
    await expect(() => getKnown(db(), f.projectId, 'nope', 'reader')).rejects.toThrow(NotFoundError);
    await expect(() => getKnown(db(), 'nope', null, 'reader')).rejects.toThrow(NotFoundError);
  });
});

describe('card detail', () => {
  it('returns private fields, a story-ordered beat timeline, connections and warnings', async () => {
    const { note, fact } = await misleadingNote();
    const other = await f.card('Ring');
    await place('card', other.id, f.chapters[0]!.id, 'introduce');
    await createConnection(db(), { projectId: f.projectId, fromCardId: other.id, toCardId: note.id, type: 'implicates', revealNodeId: f.chapters[3]!.id });
    await place('fact', (await f.fact(note.id, 'Unplanted')).id, f.chapters[1]!.id, 'resolve');

    const d = await getCardDetail(db(), note.id);
    expect(d.card.name).toBe('Note');
    expect(d.beats.map((b) => [b.beat.kind, b.nodeTitle])).toEqual([['introduce', 'Ch 1']]);
    const timeline = d.facts.find((x) => x.fact.id === fact.id)!;
    expect(timeline.fact.trueText).toBe('Written by Victor Jr.');
    expect(timeline.beats.map((b) => [b.beat.kind, b.nodeTitle])).toEqual([['surface', 'Ch 2'], ['reframe', 'Ch 4'], ['resolve', 'Ch 6']]);
    expect(d.connections).toHaveLength(1);
    expect(d.connections[0]).toMatchObject({ otherName: 'Ring', direction: 'in', revealedAtTitle: 'Ch 4' });
    expect(d.attention.map((a) => a.rule)).toEqual(['missing_setup']);
    await expect(() => getCardDetail(db(), 'nope')).rejects.toThrow(NotFoundError);
  });
});
