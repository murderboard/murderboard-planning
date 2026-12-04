import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfirmationRequiredError,
  NotFoundError,
  addNode,
  ValidationError,
  clearCardPosition,
  createBeat,
  createConnection,
  deleteConnection,
  deleteNode,
  getBoard,
  setCardPosition,
  setConnectionReveal,
  updateConnection,
  type BeatKind,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

const place = (cardId: string, nodeId: string, kind: BeatKind, extra: Record<string, unknown> = {}) =>
  createBeat(db(), { targetType: 'card', targetId: cardId, nodeId, kind, ...extra });
const board = (scope: string | null) => getBoard(db(), f.projectId, scope);
const names = async (scope: string | null) => (await board(scope)).cards.map((c) => c.card.name);
const pin = (scope: string | null, cardId: string, x: number, y: number) =>
  setCardPosition(db(), { projectId: f.projectId, scopeNodeId: scope, cardId, x, y });

describe('board membership', () => {
  it('shows a card from its introduction onward, and not before', async () => {
    const victim = await f.card('Victim', 'victim');
    const clue = await f.card('Clue');
    await place(victim.id, f.chapters[0]!.id, 'introduce');
    await place(clue.id, f.chapters[2]!.id, 'introduce');
    expect(await names(f.chapters[0]!.id)).toEqual(['Victim']);
    expect(await names(f.chapters[1]!.id)).toEqual(['Victim']);
    expect(await names(f.chapters[2]!.id)).toEqual(['Victim', 'Clue']);
  });

  it('keeps a card that is only introduced at the act off the board until the act\'s last chapter ends', async () => {
    const card = await f.card('Somewhere in Act 1');
    await place(card.id, f.acts[0]!.id, 'introduce');
    expect(await names(f.chapters[0]!.id)).toEqual([]);
    expect(await names(f.chapters[1]!.id)).toEqual([]);
    expect(await names(f.chapters[2]!.id)).toEqual(['Somewhere in Act 1']);
    expect(await names(f.chapters[3]!.id)).toEqual(['Somewhere in Act 1']);
  });

  it('removes a retired card or keeps it in a resolved look, per beat', async () => {
    const thrown = await f.card('Throwaway');
    const kept = await f.card('Cleared suspect', 'suspect');
    for (const c of [thrown, kept]) await place(c.id, f.chapters[0]!.id, 'introduce');
    await place(thrown.id, f.chapters[2]!.id, 'retire');
    await place(kept.id, f.chapters[2]!.id, 'retire', { retireDisplay: 'resolved' });

    expect((await board(f.chapters[1]!.id)).cards.map((c) => c.state)).toEqual(['active', 'active']);
    const after = await board(f.chapters[2]!.id);
    expect(after.cards.map((c) => [c.card.name, c.state])).toEqual([['Cleared suspect', 'resolved']]);
    expect((await board(null)).cards.map((c) => [c.card.name, c.state])).toEqual([
      ['Throwaway', 'gone'],
      ['Cleared suspect', 'resolved'],
    ]);
  });

  it('brings a card back with a later introduce', async () => {
    const card = await f.card('Returns');
    await place(card.id, f.chapters[0]!.id, 'introduce');
    await place(card.id, f.chapters[1]!.id, 'retire');
    await place(card.id, f.chapters[3]!.id, 'surface');
    await place(card.id, f.chapters[4]!.id, 'introduce');
    expect(await names(f.chapters[1]!.id)).toEqual([]);
    expect(await names(f.chapters[3]!.id)).toEqual([]);
    expect(await names(f.chapters[4]!.id)).toEqual(['Returns']);
  });

  it('ignores protagonist-only beats on the reader board', async () => {
    const card = await f.card('Secret');
    await place(card.id, f.chapters[0]!.id, 'introduce', { audience: 'protagonist' });
    expect(await names(f.chapters[0]!.id)).toEqual([]);
    await place((await f.card('Both')).id, f.chapters[0]!.id, 'introduce', { audience: 'both' });
    expect(await names(f.chapters[0]!.id)).toEqual(['Both']);
  });

  it('moving an introduction changes the board at the chapters in between', async () => {
    const card = await f.card('Evidence X');
    const intro = await place(card.id, f.chapters[1]!.id, 'introduce');
    expect(await names(f.chapters[1]!.id)).toEqual(['Evidence X']);
    await f.opened.query('UPDATE beats SET node_id = $1 WHERE id = $2', [f.chapters[4]!.id, intro.id]);
    expect(await names(f.chapters[1]!.id)).toEqual([]);
    expect(await names(f.chapters[4]!.id)).toEqual(['Evidence X']);
  });

  it('lists every card in the overview, including ones with no beats', async () => {
    await f.card('Idea');
    expect(await names(null)).toEqual(['Idea']);
  });

  it('rejects an act as a scope and an unknown node', async () => {
    await expect(() => board(f.acts[0]!.id)).rejects.toThrow(ValidationError);
    await expect(() => board('nope')).rejects.toThrow(NotFoundError);
    await expect(() => getBoard(db(), 'nope', null)).rejects.toThrow(NotFoundError);
  });
});

describe('layouts carry forward', () => {
  it('pins at Ch1 and Ch4 differently and carries positions forward until overridden', async () => {
    const card = await f.card('Theo', 'suspect');
    await place(card.id, f.chapters[0]!.id, 'introduce');
    await pin(f.chapters[0]!.id, card.id, 100, 100);
    await pin(f.chapters[3]!.id, card.id, 400, 250);

    const at = async (i: number) => (await board(f.chapters[i]!.id)).cards[0]!;
    expect(await at(0)).toMatchObject({ x: 100, y: 100, source: 'pinned' });
    expect(await at(1)).toMatchObject({ x: 100, y: 100, source: 'inherited', inheritedFrom: f.chapters[0]!.id });
    expect(await at(2)).toMatchObject({ x: 100, y: 100, source: 'inherited' });
    expect(await at(3)).toMatchObject({ x: 400, y: 250, source: 'pinned' });
    expect(await at(5)).toMatchObject({ x: 400, y: 250, source: 'inherited', inheritedFrom: f.chapters[3]!.id });
  });

  it('moving a card at Ch2 changes Ch2 and Ch3 but not Ch1 or an overriding Ch4', async () => {
    const card = await f.card('Theo', 'suspect');
    await place(card.id, f.chapters[0]!.id, 'introduce');
    await pin(f.chapters[0]!.id, card.id, 100, 100);
    await pin(f.chapters[3]!.id, card.id, 400, 250);
    await pin(f.chapters[1]!.id, card.id, 300, 50);
    const x = async (i: number) => (await board(f.chapters[i]!.id)).cards[0]!.x;
    expect([await x(0), await x(1), await x(2), await x(3), await x(4)]).toEqual([100, 300, 300, 400, 400]);
  });

  it('updates an existing pin instead of adding another', async () => {
    const card = await f.card();
    await place(card.id, f.chapters[0]!.id, 'introduce');
    await pin(f.chapters[0]!.id, card.id, 1, 1);
    await pin(f.chapters[0]!.id, card.id, 2, 3);
    expect((await board(f.chapters[0]!.id)).cards[0]).toMatchObject({ x: 2, y: 3 });
    expect((await f.opened.query('SELECT COUNT(*)::int AS n FROM layouts'))[0]).toEqual({ n: 1 });
  });

  it('clearing a pin goes back to inheriting', async () => {
    const card = await f.card();
    await place(card.id, f.chapters[0]!.id, 'introduce');
    await pin(f.chapters[0]!.id, card.id, 10, 10);
    await pin(f.chapters[1]!.id, card.id, 99, 99);
    await clearCardPosition(db(), { projectId: f.projectId, scopeNodeId: f.chapters[1]!.id, cardId: card.id });
    expect((await board(f.chapters[1]!.id)).cards[0]).toMatchObject({ x: 10, y: 10, source: 'inherited' });
  });

  it('has a separate overview layout that defaults to the latest chapter pin', async () => {
    const card = await f.card();
    await place(card.id, f.chapters[0]!.id, 'introduce');
    await pin(f.chapters[0]!.id, card.id, 10, 10);
    await pin(f.chapters[3]!.id, card.id, 70, 70);
    expect((await board(null)).cards[0]).toMatchObject({ x: 70, y: 70, source: 'inherited', inheritedFrom: f.chapters[3]!.id });
    await pin(null, card.id, 500, 500);
    expect((await board(null)).cards[0]).toMatchObject({ x: 500, y: 500, source: 'pinned' });
    expect((await board(f.chapters[3]!.id)).cards[0]).toMatchObject({ x: 70, y: 70 });
  });

  it('a scene inherits from its chapter, and a later chapter from the last scene', async () => {
    const card = await f.card();
    await place(card.id, f.chapters[0]!.id, 'introduce');
    const scene = await addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'scene', title: 'Scene 1' });
    await addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'scene', title: 'Scene 2' });
    await pin(f.chapters[0]!.id, card.id, 5, 5);
    expect((await board(scene.id)).cards).toEqual([]); // a chapter-level introduce is not certain inside an earlier scene of that chapter
    await pin(scene.id, card.id, 50, 50);
    expect((await board(f.chapters[0]!.id)).cards[0]).toMatchObject({ x: 5, y: 5 }); // the chapter ignores its own later scene's pin
    expect((await board(f.chapters[1]!.id)).cards[0]).toMatchObject({ x: 50, y: 50, inheritedFrom: scene.id });
  });

  it('puts new cards next to the cards they connect to, and the rest in a row below', async () => {
    const a = await f.card('A');
    const b = await f.card('B');
    const lone = await f.card('Lone');
    for (const c of [a, b, lone]) await place(c.id, f.chapters[0]!.id, 'introduce');
    await pin(f.chapters[0]!.id, a.id, 200, 100);
    await createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    const cards = (await board(f.chapters[0]!.id)).cards;
    const get = (n: string) => cards.find((c) => c.card.name === n)!;
    expect(get('B').source).toBe('default');
    expect(Math.abs(get('B').x - 200)).toBeLessThan(260);
    expect(get('B').y).toBe(100);
    expect(get('Lone')).toMatchObject({ source: 'default' });
    expect(get('Lone').y).toBeGreaterThan(100);
  });

  it('is stable between reads and rejects bad input', async () => {
    const card = await f.card();
    await place(card.id, f.chapters[0]!.id, 'introduce');
    expect(await board(f.chapters[0]!.id)).toEqual(await board(f.chapters[0]!.id));
    await expect(() => pin(f.acts[0]!.id, card.id, 1, 1)).rejects.toThrow(ValidationError);
    await expect(() => pin(f.chapters[0]!.id, card.id, Number.NaN, 1)).rejects.toThrow(ValidationError);
    await expect(() => pin(f.chapters[0]!.id, 'nope', 1, 1)).rejects.toThrow(NotFoundError);
    await expect(() => pin('nope', card.id, 1, 1)).rejects.toThrow(NotFoundError);
  });

  it('removes a chapter\'s pins when the chapter is deleted', async () => {
    const card = await f.card();
    await place(card.id, f.chapters[0]!.id, 'introduce');
    await pin(f.chapters[1]!.id, card.id, 9, 9);
    await deleteNode(db(), f.chapters[1]!.id);
    expect((await f.opened.query('SELECT COUNT(*)::int AS n FROM layouts'))[0]).toEqual({ n: 0 });
  });
});

describe('connections', () => {
  const two = async () => {
    const a = await f.card('A');
    const b = await f.card('B');
    for (const c of [a, b]) await place(c.id, f.chapters[0]!.id, 'introduce');
    return { a, b };
  };

  it('appear on the reader board only from their reveal chapter, and only when both ends are visible', async () => {
    const { a, b } = await two();
    const conn = await createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id, type: 'implicates', label: 'Same handwriting', revealNodeId: f.chapters[2]!.id });
    expect((await board(f.chapters[1]!.id)).connections).toEqual([]);
    expect((await board(f.chapters[2]!.id)).connections.map((c) => c.connection.id)).toEqual([conn.id]);
    expect((await board(f.chapters[2]!.id)).connections[0]!.revealedAt).toBe(f.chapters[2]!.id);

    await place(b.id, f.chapters[4]!.id, 'retire');
    expect((await board(f.chapters[4]!.id)).connections).toEqual([]);
  });

  it('stay hidden until given a reveal, but show in the overview', async () => {
    const { a, b } = await two();
    await createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    expect((await board(f.chapters[5]!.id)).connections).toEqual([]);
    expect((await board(null)).connections).toHaveLength(1);
    expect((await board(null)).connections[0]!.revealedAt).toBeNull();
  });

  it('can be revealed, moved, hidden again, and the move is guarded once published', async () => {
    const { a, b } = await two();
    const conn = await createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    await setConnectionReveal(db(), conn.id, f.chapters[1]!.id);
    expect((await board(f.chapters[1]!.id)).connections).toHaveLength(1);
    await setConnectionReveal(db(), conn.id, f.chapters[3]!.id);
    expect((await board(f.chapters[1]!.id)).connections).toHaveLength(0);
    expect((await board(f.chapters[3]!.id)).connections).toHaveLength(1);
    await setConnectionReveal(db(), conn.id, null);
    expect((await board(f.chapters[3]!.id)).connections).toHaveLength(0);

    await setConnectionReveal(db(), conn.id, f.chapters[1]!.id);
    await f.opened.query("UPDATE connection_beats SET status = 'published'");
    await expect(() => setConnectionReveal(db(), conn.id, f.chapters[2]!.id)).rejects.toThrow(ConfirmationRequiredError);
    await expect(() => deleteConnection(db(), conn.id)).rejects.toThrow(ConfirmationRequiredError);
    await setConnectionReveal(db(), conn.id, f.chapters[2]!.id, { confirmPublished: true });
    await deleteConnection(db(), conn.id, { confirmPublished: true });
    expect((await board(null)).connections).toEqual([]);
  });

  it('validates and updates', async () => {
    const { a, b } = await two();
    const otherProject = await makeFixture();
    const foreign = await otherProject.card('Foreign');
    await expect(() => createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: a.id })).rejects.toThrow(/itself/);
    await expect(() => createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: 'nope' })).rejects.toThrow(NotFoundError);
    await expect(() => createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: foreign.id })).rejects.toThrow();
    await expect(() => createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id, type: 'nope' as never })).rejects.toThrow(ValidationError);
    const conn = await createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    expect(await updateConnection(db(), conn.id, { type: 'alibi', label: ' Saw him ', readerShouldInfer: true })).toMatchObject({ type: 'alibi', label: 'Saw him', readerShouldInfer: true });
    expect((await updateConnection(db(), conn.id, { label: null })).label).toBeNull();
    await expect(() => updateConnection(db(), 'nope', { label: 'x' })).rejects.toThrow(NotFoundError);
    await otherProject.opened.close();
  });

  it('are removed when a card is deleted', async () => {
    const { a, b } = await two();
    await createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    await f.opened.query('DELETE FROM cards WHERE id = $1', [a.id]);
    expect((await board(null)).connections).toEqual([]);
  });
});
