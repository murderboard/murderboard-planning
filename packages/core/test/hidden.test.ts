import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfirmationRequiredError,
  ValidationError,
  applyImport,
  buildBriefing,
  buildExport,
  buildReaderView,
  createBeat,
  createConnection,
  findMatches,
  getBoard,
  getCardDetail,
  getKnown,
  getPlanner,
  publishChapter,
  setConnectionReveal,
  updateCard,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

/** Theo is in the story. Aunt Mae is related to him but is not. */
async function cast() {
  const theo = await f.card('Theo Thomas', 'suspect');
  const mae = await f.card('Aunt Mae', 'poi');
  const fact = await f.fact(mae.id, 'Raised Theo');
  const ch = f.chapters;
  await createBeat(db(), { targetType: 'card', targetId: theo.id, nodeId: ch[0]!.id, kind: 'introduce' });
  await createBeat(db(), { targetType: 'card', targetId: mae.id, nodeId: ch[0]!.id, kind: 'introduce' });
  await createBeat(db(), { targetType: 'fact', targetId: fact.id, nodeId: ch[1]!.id, kind: 'surface' });
  const link = await createConnection(db(), { projectId: f.projectId, fromCardId: theo.id, toCardId: mae.id });
  await setConnectionReveal(db(), link.id, ch[0]!.id);
  return { theo, mae, fact };
}

describe('hidden cards', () => {
  it('leave the planner and move to the hidden list, and come back with their beats', async () => {
    const { mae } = await cast();
    await updateCard(db(), mae.id, { hidden: true });
    let planner = await getPlanner(db(), f.projectId);
    expect(planner.cards.map((c) => c.card.name)).toEqual(['Theo Thomas']);
    expect(planner.hiddenCards.map((c) => c.name)).toEqual(['Aunt Mae']);
    expect(planner.beats).toHaveLength(1);

    await updateCard(db(), mae.id, { hidden: false });
    planner = await getPlanner(db(), f.projectId);
    expect(planner.cards.map((c) => c.card.name)).toEqual(['Theo Thomas', 'Aunt Mae']);
    expect(planner.hiddenCards).toEqual([]);
    expect(planner.beats).toHaveLength(3);
  });

  it('are left off the board, the known list and the reader view', async () => {
    const { mae } = await cast();
    await updateCard(db(), mae.id, { hidden: true });
    expect((await getBoard(db(), f.projectId, null)).cards.map((c) => c.card.name)).toEqual(['Theo Thomas']);
    expect((await getBoard(db(), f.projectId, f.chapters[1]!.id)).connections).toEqual([]);
    expect((await getKnown(db(), f.projectId, f.chapters[1]!.id, 'reader')).cards.map((c) => c.card.name)).toEqual(['Theo Thomas']);
    const view = JSON.stringify(await buildReaderView(db(), f.projectId, f.chapters[1]!.id));
    expect(view).not.toContain('Aunt Mae');
    expect(view).not.toContain('Raised Theo');
  });

  it('keep a marked reference page in the bible but stay out of briefings and the answer key', async () => {
    const { mae } = await cast();
    await updateCard(db(), mae.id, { hidden: true, privateNotes: 'Mae knows about the will' });
    const files = await buildExport(db(), f.projectId);
    const page = files.find((x) => x.path === 'bible/characters/aunt-mae.md')!.content;
    expect(page).toContain('poi · hidden: not in this story');
    expect(page).toContain('Mae knows about the will');
    expect(files.find((x) => x.path === 'bible/answer-key.md')!.content).not.toContain('Aunt Mae');
    expect(await buildBriefing(db(), f.projectId, f.chapters[1]!.id)).not.toContain('Aunt Mae');
    expect((await getCardDetail(db(), mae.id)).card.hidden).toBe(true);
  });

  it('ask before hiding a card readers have already seen', async () => {
    const { mae } = await cast();
    await publishChapter(db(), f.chapters[0]!.id);
    await expect(() => updateCard(db(), mae.id, { hidden: true })).rejects.toThrow(ConfirmationRequiredError);
    expect((await getPlanner(db(), f.projectId)).hiddenCards).toEqual([]);
    await updateCard(db(), mae.id, { hidden: true }, { confirmPublished: true });
    expect((await getPlanner(db(), f.projectId)).hiddenCards).toHaveLength(1);
    // bringing it back never needs confirmation
    await updateCard(db(), mae.id, { hidden: false });
    await expect(() => updateCard(db(), mae.id, { hidden: 'yes' as never })).rejects.toThrow(ValidationError);
  });

  it('can be imported hidden, still match later notes, and stay hidden when merged into', async () => {
    const items = [{ action: 'create' as const, type: 'poi' as const, name: 'Uncle Ned', aliases: [], privateNotes: null, sections: [{ title: 'Background', body: 'Theo\'s uncle' }], facts: [], hidden: true }];
    expect((await applyImport(db(), f.projectId, items)).created).toBe(1);
    const planner = await getPlanner(db(), f.projectId);
    expect(planner.cards).toEqual([]);
    expect(planner.hiddenCards.map((c) => c.name)).toEqual(['Uncle Ned']);

    const [match] = await findMatches(db(), f.projectId, [{ ...items[0]!, name: 'uncle ned' }]);
    expect(match).toMatchObject({ name: 'Uncle Ned', hidden: true });
    await applyImport(db(), f.projectId, [{ ...items[0]!, action: 'merge', mergeIntoId: match!.id, hidden: false, sections: [{ title: 'Alibi', body: 'At the club' }] }]);
    const after = await getPlanner(db(), f.projectId);
    expect(after.hiddenCards[0]!.sections.map((s) => s.title)).toEqual(['Background', 'Alibi']);
    expect(after.cards).toEqual([]);
  });
});
