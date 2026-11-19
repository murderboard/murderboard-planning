import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addNode, createBeat, getPlanner, moveBeat, type BeatKind, type BeatTargetType } from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(() => {
  f = makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

const place = (targetType: BeatTargetType, targetId: string, nodeId: string, kind: BeatKind) =>
  createBeat(db(), { targetType, targetId, nodeId, kind });
const rules = () => getPlanner(db(), f.projectId).attention.map((a) => a.rule);

describe('needs attention', () => {
  it('is empty for a clean plan', () => {
    const card = f.card('Victim', 'victim');
    const fact = f.fact(card.id, 'Found in the park');
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('fact', fact.id, f.chapters[1]!.id, 'surface');
    expect(rules()).toEqual([]);
  });

  it('flags a beat that happens before its card is introduced, and clears when moved', () => {
    const card = f.card('Note');
    const intro = place('card', card.id, f.chapters[3]!.id, 'introduce');
    place('card', card.id, f.chapters[1]!.id, 'surface');
    expect(rules()).toEqual(['beat_before_card_introduced']);
    const item = getPlanner(db(), f.projectId).attention[0]!;
    expect(item.message).toContain('Ch 2');
    moveBeat(db(), intro.id, { nodeId: f.chapters[0]!.id });
    expect(rules()).toEqual([]);
  });

  it('shifting an introduction later is caught for the facts that depended on it', () => {
    const card = f.card('Evidence X');
    const fact = f.fact(card.id, 'Fingerprint');
    const intro = place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('fact', fact.id, f.chapters[1]!.id, 'surface');
    expect(rules()).toEqual([]);
    moveBeat(db(), intro.id, { nodeId: f.chapters[4]!.id });
    expect(rules()).toEqual(['beat_before_card_introduced']);
  });

  it('flags a surface before the fact is planted', () => {
    const card = f.card('Note');
    const fact = f.fact(card.id, 'Handwriting');
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('fact', fact.id, f.chapters[3]!.id, 'plant');
    place('fact', fact.id, f.chapters[1]!.id, 'surface');
    expect(rules()).toEqual(['surface_before_setup']);
  });

  it('flags a reframe and a payoff that come before any appearance of the fact', () => {
    const card = f.card('Note');
    const fact = f.fact(card.id, 'Handwriting');
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('fact', fact.id, f.chapters[4]!.id, 'plant');
    place('fact', fact.id, f.chapters[1]!.id, 'reframe');
    place('fact', fact.id, f.chapters[2]!.id, 'resolve');
    expect(rules().sort()).toEqual(['payoff_before_setup', 'reframe_before_setup']);
  });

  it('does not flag act-level beats against chapters inside that act', () => {
    const card = f.card();
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('card', card.id, f.acts[0]!.id, 'surface');
    expect(rules().filter((r) => r !== 'act_level_leftover')).toEqual([]);
  });

  it('flags a chapter beat only when it is definitely before an act-level introduction', () => {
    const card = f.card();
    place('card', card.id, f.acts[1]!.id, 'introduce');
    place('card', card.id, f.chapters[0]!.id, 'surface');
    expect(rules()).toContain('beat_before_card_introduced');
  });

  it('flags a retire with no resolving beat, and accepts one at or after it', () => {
    const card = f.card('Red herring', 'suspect');
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('card', card.id, f.chapters[4]!.id, 'retire');
    expect(rules()).toEqual(['retire_without_resolve']);
    const fact = f.fact(card.id, 'Alibi checks out');
    place('fact', fact.id, f.chapters[4]!.id, 'plant');
    place('fact', fact.id, f.chapters[4]!.id, 'resolve');
    expect(rules()).toEqual([]);
  });

  it('flags a retire that comes before its only resolve', () => {
    const card = f.card('Red herring', 'suspect');
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('card', card.id, f.chapters[1]!.id, 'retire');
    place('card', card.id, f.chapters[4]!.id, 'resolve');
    expect(rules()).toContain('retire_without_resolve');
  });

  it('notes cards that are never introduced and reframes with nothing to reframe', () => {
    const card = f.card('Ghost');
    const fact = f.fact(card.id, 'Something');
    place('fact', fact.id, f.chapters[1]!.id, 'reframe');
    expect(rules().sort()).toEqual(['card_not_introduced', 'missing_setup']);
  });

  it('does not flag cards with no beats at all (still just an idea)', () => {
    f.card('Unplaced idea');
    expect(rules()).toEqual([]);
  });

  it('notes beats left at an act after the act gets chapters, but not for an act without chapters', () => {
    const card = f.card();
    place('card', card.id, f.acts[0]!.id, 'introduce');
    expect(rules()).toEqual(['act_level_leftover']);
    place('card', f.card().id, f.acts[2]!.id, 'introduce');
    expect(rules()).toEqual(['act_level_leftover']);
  });

  it('follows reordered chapters', () => {
    const card = f.card();
    const fact = f.fact(card.id);
    place('card', card.id, f.chapters[0]!.id, 'introduce');
    place('fact', fact.id, f.chapters[1]!.id, 'surface');
    expect(rules()).toEqual([]);
    // Moving the introduction into a new chapter appended after Ch 3 makes it later than Ch 2.
    const late = addNode(db(), { projectId: f.projectId, parentId: f.acts[0]!.id, kind: 'chapter', title: 'Late' });
    const intro = getPlanner(db(), f.projectId).beats.find((b) => b.kind === 'introduce')!;
    moveBeat(db(), intro.id, { nodeId: late.id });
    expect(rules()).toEqual(['beat_before_card_introduced']);
  });

  it('lists warnings before info items', () => {
    const card = f.card('A');
    place('card', card.id, f.chapters[3]!.id, 'introduce');
    place('card', card.id, f.chapters[0]!.id, 'surface');
    const ghost = f.card('B');
    place('fact', f.fact(ghost.id).id, f.chapters[0]!.id, 'surface');
    const severities = getPlanner(db(), f.projectId).attention.map((a) => a.severity);
    expect(severities).toEqual([...severities].sort((a, b) => Number(a === 'info') - Number(b === 'info')));
    expect(severities[0]).toBe('warning');
  });
});
