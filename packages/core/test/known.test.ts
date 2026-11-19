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
beforeEach(() => {
  f = makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

const place = (type: BeatTargetType, id: string, nodeId: string, kind: BeatKind, extra: Record<string, unknown> = {}) =>
  createBeat(db(), { targetType: type, targetId: id, nodeId, kind, ...extra });
const known = (i: number | null, audience: Audience = 'reader') => getKnown(db(), f.projectId, i === null ? null : f.chapters[i]!.id, audience);

/** Note card with one misleading fact: surfaces Ch2, reframed Ch4, resolved Ch6. */
function misleadingNote() {
  const note = f.card('Note', 'evidence');
  const fact = createFact(db(), { cardId: note.id, surfaceText: 'Written by Victor Sr.', trueText: 'Written by Victor Jr.', tag: 'misleading' });
  place('card', note.id, f.chapters[0]!.id, 'introduce');
  place('fact', fact.id, f.chapters[1]!.id, 'surface');
  place('fact', fact.id, f.chapters[3]!.id, 'reframe', { readerText: 'The handwriting is a younger hand' });
  place('fact', fact.id, f.chapters[5]!.id, 'resolve');
  return { note, fact };
}

describe('known at chapter', () => {
  it('shows reveals and reframes at any chapter without leaking the true reading early', () => {
    const { fact } = misleadingNote();
    const phaseAt = (i: number) => known(i).cards[0]!.facts[0];

    expect(phaseAt(0)).toBeUndefined();
    expect(phaseAt(1)).toMatchObject({ phase: 'known', text: 'Written by Victor Sr.' });
    expect(phaseAt(2)).toMatchObject({ phase: 'known', text: 'Written by Victor Sr.' });
    expect(phaseAt(3)).toMatchObject({ phase: 'reframed', text: 'The handwriting is a younger hand' });
    expect(phaseAt(4)).toMatchObject({ phase: 'reframed' });
    expect(phaseAt(5)).toMatchObject({ phase: 'resolved', text: 'Written by Victor Jr.' });
    expect(phaseAt(5)!.factId).toBe(fact.id);

    for (const i of [0, 1, 2]) expect(JSON.stringify(known(i))).not.toContain('Victor Jr.');
    // Planning-only fields never appear, at any chapter.
    for (const i of [1, 3, 5]) expect(JSON.stringify(known(i))).not.toMatch(/trueText|privateNotes|canonStatus|misleading|red_herring/);
  });

  it('tracks where a fact first reached the audience and where it last changed', () => {
    misleadingNote();
    expect(known(4).cards[0]!.facts[0]).toMatchObject({ sinceNodeId: f.chapters[1]!.id, lastNodeId: f.chapters[3]!.id });
  });

  it('reports a planted fact as planted, then known when surfaced', () => {
    const card = f.card('Bag');
    const fact = f.fact(card.id, 'A red bag by the door');
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('fact', fact.id, f.chapters[0]!.id, 'plant');
    place('fact', fact.id, f.chapters[2]!.id, 'surface');
    expect(known(1).cards[0]!.facts[0]!.phase).toBe('planted');
    expect(known(2).cards[0]!.facts[0]!.phase).toBe('known');
  });

  it('keeps reader and protagonist knowledge apart', () => {
    const card = f.card('Letter');
    const seenByReader = f.fact(card.id, 'Reader saw it on the desk');
    const protagonistOnly = f.fact(card.id, 'Protagonist read the postmark');
    const both = f.fact(card.id, 'Both saw the stamp');
    place('card', card.id, f.chapters[0]!.id, 'introduce', { audience: 'both' });
    place('fact', seenByReader.id, f.chapters[1]!.id, 'surface', { audience: 'reader' });
    place('fact', protagonistOnly.id, f.chapters[1]!.id, 'surface', { audience: 'protagonist' });
    place('fact', both.id, f.chapters[1]!.id, 'surface', { audience: 'both' });

    const texts = (a: Audience) => known(1, a).cards[0]!.facts.map((x) => x.text);
    expect(texts('reader')).toEqual(['Reader saw it on the desk', 'Both saw the stamp']);
    expect(texts('protagonist')).toEqual(['Protagonist read the postmark', 'Both saw the stamp']);
  });

  it('lists cards the audience has met, including retired ones in their state', () => {
    const gone = f.card('Throwaway', 'suspect');
    const kept = f.card('Cleared', 'suspect');
    f.card('Unmet');
    for (const c of [gone, kept]) place('card', c.id, f.chapters[0]!.id, 'introduce');
    place('card', gone.id, f.chapters[2]!.id, 'retire');
    place('card', kept.id, f.chapters[2]!.id, 'retire', { retireDisplay: 'resolved' });
    expect(known(1).cards.map((c) => [c.card.name, c.state])).toEqual([['Throwaway', 'active'], ['Cleared', 'active']]);
    expect(known(2).cards.map((c) => [c.card.name, c.state])).toEqual([['Throwaway', 'gone'], ['Cleared', 'resolved']]);
  });

  it('only counts act-level beats once the act has finished', () => {
    const card = f.card('Somewhere in Act 1');
    place('card', card.id, f.acts[0]!.id, 'introduce');
    expect(known(1).cards).toEqual([]);
    expect(known(2).cards).toHaveLength(1);
    const broad = known(2).changes[0]!;
    expect(broad).toMatchObject({ cardName: 'Somewhere in Act 1', kind: 'introduce', nodeTitle: 'Act 1', broad: true });
  });

  it('lists what changed in this chapter, in order, and nothing for the overview', () => {
    const { fact } = misleadingNote();
    place('card', f.card('Other').id, f.chapters[3]!.id, 'introduce');
    expect(known(3).changes.map((c) => [c.cardName, c.kind, c.text])).toEqual([
      ['Other', 'introduce', ''],
      ['Note', 'reframe', 'The handwriting is a younger hand'],
    ]);
    expect(known(3).changes[1]!.factId).toBe(fact.id);
    expect(known(2).changes).toEqual([]);
    expect(known(null).changes).toEqual([]);
    expect(known(null).cards[0]!.facts[0]).toMatchObject({ phase: 'resolved' });
    expect(known(null).scopeTitle).toBe('Whole story');
  });

  it('includes changes from the chapter\'s scenes', () => {
    const card = f.card('Clue');
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    const fact = f.fact(card.id, 'Scratch marks');
    place('fact', fact.id, f.chapters[0]!.id, 'plant');
    expect(known(0).changes.map((c) => c.kind)).toEqual(['introduce', 'plant']);
  });

  it('shows connections once revealed and both ends are known', () => {
    const a = f.card('A');
    const b = f.card('B');
    place('card', a.id, f.chapters[0]!.id, 'introduce');
    place('card', b.id, f.chapters[1]!.id, 'introduce');
    createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id, label: 'Same ring', revealNodeId: f.chapters[2]!.id });
    expect(known(1).connections).toEqual([]);
    expect(known(2).connections.map((c) => [c.fromName, c.toName, c.label])).toEqual([['A', 'B', 'Same ring']]);
  });

  it('rejects bad input', () => {
    expect(() => getKnown(db(), f.projectId, null, 'nobody' as never)).toThrow(ValidationError);
    expect(() => getKnown(db(), f.projectId, 'nope', 'reader')).toThrow(NotFoundError);
    expect(() => getKnown(db(), 'nope', null, 'reader')).toThrow(NotFoundError);
  });
});

describe('card detail', () => {
  it('returns private fields, a story-ordered beat timeline, connections and warnings', () => {
    const { note, fact } = misleadingNote();
    const other = f.card('Ring');
    place('card', other.id, f.chapters[0]!.id, 'introduce');
    createConnection(db(), { projectId: f.projectId, fromCardId: other.id, toCardId: note.id, type: 'implicates', revealNodeId: f.chapters[3]!.id });
    place('fact', f.fact(note.id, 'Unplanted').id, f.chapters[1]!.id, 'resolve');

    const d = getCardDetail(db(), note.id);
    expect(d.card.name).toBe('Note');
    expect(d.beats.map((b) => [b.beat.kind, b.nodeTitle])).toEqual([['introduce', 'Ch 1']]);
    const timeline = d.facts.find((x) => x.fact.id === fact.id)!;
    expect(timeline.fact.trueText).toBe('Written by Victor Jr.');
    expect(timeline.beats.map((b) => [b.beat.kind, b.nodeTitle])).toEqual([['surface', 'Ch 2'], ['reframe', 'Ch 4'], ['resolve', 'Ch 6']]);
    expect(d.connections).toHaveLength(1);
    expect(d.connections[0]).toMatchObject({ otherName: 'Ring', direction: 'in', revealedAtTitle: 'Ch 4' });
    expect(d.attention.map((a) => a.rule)).toEqual(['missing_setup']);
    expect(() => getCardDetail(db(), 'nope')).toThrow(NotFoundError);
  });
});
