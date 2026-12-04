import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addNode, createBeat, getPlanner, moveBeat, type BeatKind, type BeatTargetType } from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

const place = (targetType: BeatTargetType, targetId: string, nodeId: string, kind: BeatKind) =>
  createBeat(db(), { targetType, targetId, nodeId, kind });
const rules = async () => (await getPlanner(db(), f.projectId)).attention.map((a) => a.rule);

describe('needs attention', () => {
  it('is empty for a clean plan', async () => {
    const card = await f.card('Victim', 'victim');
    const fact = await f.fact(card.id, 'Found in the park');
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('fact', fact.id, f.chapters[1]!.id, 'surface');
    expect(await rules()).toEqual([]);
  });

  it('flags a beat that happens before its card is introduced, and clears when moved', async () => {
    const card = await f.card('Note');
    const intro = await place('card', card.id, f.chapters[3]!.id, 'introduce');
    await place('card', card.id, f.chapters[1]!.id, 'surface');
    expect(await rules()).toEqual(['beat_before_card_introduced']);
    const item = (await getPlanner(db(), f.projectId)).attention[0]!;
    expect(item.message).toContain('Ch 2');
    await moveBeat(db(), intro.id, { nodeId: f.chapters[0]!.id });
    expect(await rules()).toEqual([]);
  });

  it('shifting an introduction later is caught for the facts that depended on it', async () => {
    const card = await f.card('Evidence X');
    const fact = await f.fact(card.id, 'Fingerprint');
    const intro = await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('fact', fact.id, f.chapters[1]!.id, 'surface');
    expect(await rules()).toEqual([]);
    await moveBeat(db(), intro.id, { nodeId: f.chapters[4]!.id });
    expect(await rules()).toEqual(['beat_before_card_introduced']);
  });

  it('flags a surface before the fact is planted', async () => {
    const card = await f.card('Note');
    const fact = await f.fact(card.id, 'Handwriting');
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('fact', fact.id, f.chapters[3]!.id, 'plant');
    await place('fact', fact.id, f.chapters[1]!.id, 'surface');
    expect(await rules()).toEqual(['surface_before_setup']);
  });

  it('flags a reframe and a payoff that come before any appearance of the fact', async () => {
    const card = await f.card('Note');
    const fact = await f.fact(card.id, 'Handwriting');
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('fact', fact.id, f.chapters[4]!.id, 'plant');
    await place('fact', fact.id, f.chapters[1]!.id, 'reframe');
    await place('fact', fact.id, f.chapters[2]!.id, 'resolve');
    expect((await rules()).sort()).toEqual(['payoff_before_setup', 'reframe_before_setup']);
  });

  it('does not flag act-level beats against chapters inside that act', async () => {
    const card = await f.card();
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('card', card.id, f.acts[0]!.id, 'surface');
    expect((await rules()).filter((r) => r !== 'act_level_leftover')).toEqual([]);
  });

  it('flags a chapter beat only when it is definitely before an act-level introduction', async () => {
    const card = await f.card();
    await place('card', card.id, f.acts[1]!.id, 'introduce');
    await place('card', card.id, f.chapters[0]!.id, 'surface');
    expect(await rules()).toContain('beat_before_card_introduced');
  });

  it('flags a retire with no resolving beat, and accepts one at or after it', async () => {
    const card = await f.card('Red herring', 'suspect');
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('card', card.id, f.chapters[4]!.id, 'retire');
    expect(await rules()).toEqual(['retire_without_resolve']);
    const fact = await f.fact(card.id, 'Alibi checks out');
    await place('fact', fact.id, f.chapters[4]!.id, 'plant');
    await place('fact', fact.id, f.chapters[4]!.id, 'resolve');
    expect(await rules()).toEqual([]);
  });

  it('flags a retire that comes before its only resolve', async () => {
    const card = await f.card('Red herring', 'suspect');
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('card', card.id, f.chapters[1]!.id, 'retire');
    await place('card', card.id, f.chapters[4]!.id, 'resolve');
    expect(await rules()).toContain('retire_without_resolve');
  });

  it('notes cards that are never introduced and reframes with nothing to reframe', async () => {
    const card = await f.card('Ghost');
    const fact = await f.fact(card.id, 'Something');
    await place('fact', fact.id, f.chapters[1]!.id, 'reframe');
    expect((await rules()).sort()).toEqual(['card_not_introduced', 'missing_setup']);
  });

  it('does not flag cards with no beats at all (still just an idea)', async () => {
    await f.card('Unplaced idea');
    expect(await rules()).toEqual([]);
  });

  it('notes beats left at an act after the act gets chapters, but not for an act without chapters', async () => {
    const card = await f.card();
    await place('card', card.id, f.acts[0]!.id, 'introduce');
    expect(await rules()).toEqual(['act_level_leftover']);
    await place('card', (await f.card()).id, f.acts[2]!.id, 'introduce');
    expect(await rules()).toEqual(['act_level_leftover']);
  });

  it('follows reordered chapters', async () => {
    const card = await f.card();
    const fact = await f.fact(card.id);
    await place('card', card.id, f.chapters[0]!.id, 'introduce');
    await place('fact', fact.id, f.chapters[1]!.id, 'surface');
    expect(await rules()).toEqual([]);
    // Moving the introduction into a new chapter appended after Ch 3 makes it later than Ch 2.
    const late = await addNode(db(), { projectId: f.projectId, parentId: f.acts[0]!.id, kind: 'chapter', title: 'Late' });
    const intro = (await getPlanner(db(), f.projectId)).beats.find((b) => b.kind === 'introduce')!;
    await moveBeat(db(), intro.id, { nodeId: late.id });
    expect(await rules()).toEqual(['beat_before_card_introduced']);
  });

  it('lists warnings before info items', async () => {
    const card = await f.card('A');
    await place('card', card.id, f.chapters[3]!.id, 'introduce');
    await place('card', card.id, f.chapters[0]!.id, 'surface');
    const ghost = await f.card('B');
    await place('fact', (await f.fact(ghost.id)).id, f.chapters[0]!.id, 'surface');
    const severities = (await getPlanner(db(), f.projectId)).attention.map((a) => a.severity);
    expect(severities).toEqual([...severities].sort((a, b) => Number(a === 'info') - Number(b === 'info')));
    expect(severities[0]).toBe('warning');
  });
});
