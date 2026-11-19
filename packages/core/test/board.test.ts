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
beforeEach(() => {
  f = makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

const place = (cardId: string, nodeId: string, kind: BeatKind, extra: Record<string, unknown> = {}) =>
  createBeat(db(), { targetType: 'card', targetId: cardId, nodeId, kind, ...extra });
const board = (scope: string | null) => getBoard(db(), f.projectId, scope);
const names = (scope: string | null) => board(scope).cards.map((c) => c.card.name);
const pin = (scope: string | null, cardId: string, x: number, y: number) =>
  setCardPosition(db(), { projectId: f.projectId, scopeNodeId: scope, cardId, x, y });

describe('board membership', () => {
  it('shows a card from its introduction onward, and not before', () => {
    const victim = f.card('Victim', 'victim');
    const clue = f.card('Clue');
    place(victim.id, f.chapters[0]!.id, 'introduce');
    place(clue.id, f.chapters[2]!.id, 'introduce');
    expect(names(f.chapters[0]!.id)).toEqual(['Victim']);
    expect(names(f.chapters[1]!.id)).toEqual(['Victim']);
    expect(names(f.chapters[2]!.id)).toEqual(['Victim', 'Clue']);
  });

  it('keeps a card that is only introduced at the act off the board until the act\'s last chapter ends', () => {
    const card = f.card('Somewhere in Act 1');
    place(card.id, f.acts[0]!.id, 'introduce');
    expect(names(f.chapters[0]!.id)).toEqual([]);
    expect(names(f.chapters[1]!.id)).toEqual([]);
    expect(names(f.chapters[2]!.id)).toEqual(['Somewhere in Act 1']);
    expect(names(f.chapters[3]!.id)).toEqual(['Somewhere in Act 1']);
  });

  it('removes a retired card or keeps it in a resolved look, per beat', () => {
    const thrown = f.card('Throwaway');
    const kept = f.card('Cleared suspect', 'suspect');
    for (const c of [thrown, kept]) place(c.id, f.chapters[0]!.id, 'introduce');
    place(thrown.id, f.chapters[2]!.id, 'retire');
    place(kept.id, f.chapters[2]!.id, 'retire', { retireDisplay: 'resolved' });

    expect(board(f.chapters[1]!.id).cards.map((c) => c.state)).toEqual(['active', 'active']);
    const after = board(f.chapters[2]!.id);
    expect(after.cards.map((c) => [c.card.name, c.state])).toEqual([['Cleared suspect', 'resolved']]);
    expect(board(null).cards.map((c) => [c.card.name, c.state])).toEqual([
      ['Throwaway', 'gone'],
      ['Cleared suspect', 'resolved'],
    ]);
  });

  it('brings a card back with a later introduce', () => {
    const card = f.card('Returns');
    place(card.id, f.chapters[0]!.id, 'introduce');
    place(card.id, f.chapters[1]!.id, 'retire');
    place(card.id, f.chapters[3]!.id, 'surface');
    place(card.id, f.chapters[4]!.id, 'introduce');
    expect(names(f.chapters[1]!.id)).toEqual([]);
    expect(names(f.chapters[3]!.id)).toEqual([]);
    expect(names(f.chapters[4]!.id)).toEqual(['Returns']);
  });

  it('ignores protagonist-only beats on the reader board', () => {
    const card = f.card('Secret');
    place(card.id, f.chapters[0]!.id, 'introduce', { audience: 'protagonist' });
    expect(names(f.chapters[0]!.id)).toEqual([]);
    place(f.card('Both').id, f.chapters[0]!.id, 'introduce', { audience: 'both' });
    expect(names(f.chapters[0]!.id)).toEqual(['Both']);
  });

  it('moving an introduction changes the board at the chapters in between', () => {
    const card = f.card('Evidence X');
    const intro = place(card.id, f.chapters[1]!.id, 'introduce');
    expect(names(f.chapters[1]!.id)).toEqual(['Evidence X']);
    f.opened.sqlite.prepare('UPDATE beats SET node_id = ? WHERE id = ?').run(f.chapters[4]!.id, intro.id);
    expect(names(f.chapters[1]!.id)).toEqual([]);
    expect(names(f.chapters[4]!.id)).toEqual(['Evidence X']);
  });

  it('lists every card in the overview, including ones with no beats', () => {
    f.card('Idea');
    expect(names(null)).toEqual(['Idea']);
  });

  it('rejects an act as a scope and an unknown node', () => {
    expect(() => board(f.acts[0]!.id)).toThrow(ValidationError);
    expect(() => board('nope')).toThrow(NotFoundError);
    expect(() => getBoard(db(), 'nope', null)).toThrow(NotFoundError);
  });
});

describe('layouts carry forward', () => {
  it('pins at Ch1 and Ch4 differently and carries positions forward until overridden', () => {
    const card = f.card('Theo', 'suspect');
    place(card.id, f.chapters[0]!.id, 'introduce');
    pin(f.chapters[0]!.id, card.id, 100, 100);
    pin(f.chapters[3]!.id, card.id, 400, 250);

    const at = (i: number) => board(f.chapters[i]!.id).cards[0]!;
    expect(at(0)).toMatchObject({ x: 100, y: 100, source: 'pinned' });
    expect(at(1)).toMatchObject({ x: 100, y: 100, source: 'inherited', inheritedFrom: f.chapters[0]!.id });
    expect(at(2)).toMatchObject({ x: 100, y: 100, source: 'inherited' });
    expect(at(3)).toMatchObject({ x: 400, y: 250, source: 'pinned' });
    expect(at(5)).toMatchObject({ x: 400, y: 250, source: 'inherited', inheritedFrom: f.chapters[3]!.id });
  });

  it('moving a card at Ch2 changes Ch2 and Ch3 but not Ch1 or an overriding Ch4', () => {
    const card = f.card('Theo', 'suspect');
    place(card.id, f.chapters[0]!.id, 'introduce');
    pin(f.chapters[0]!.id, card.id, 100, 100);
    pin(f.chapters[3]!.id, card.id, 400, 250);
    pin(f.chapters[1]!.id, card.id, 300, 50);
    const x = (i: number) => board(f.chapters[i]!.id).cards[0]!.x;
    expect([x(0), x(1), x(2), x(3), x(4)]).toEqual([100, 300, 300, 400, 400]);
  });

  it('updates an existing pin instead of adding another', () => {
    const card = f.card();
    place(card.id, f.chapters[0]!.id, 'introduce');
    pin(f.chapters[0]!.id, card.id, 1, 1);
    pin(f.chapters[0]!.id, card.id, 2, 3);
    expect(board(f.chapters[0]!.id).cards[0]).toMatchObject({ x: 2, y: 3 });
    expect(f.opened.sqlite.prepare('SELECT COUNT(*) AS n FROM layouts').get()).toEqual({ n: 1 });
  });

  it('clearing a pin goes back to inheriting', () => {
    const card = f.card();
    place(card.id, f.chapters[0]!.id, 'introduce');
    pin(f.chapters[0]!.id, card.id, 10, 10);
    pin(f.chapters[1]!.id, card.id, 99, 99);
    clearCardPosition(db(), { projectId: f.projectId, scopeNodeId: f.chapters[1]!.id, cardId: card.id });
    expect(board(f.chapters[1]!.id).cards[0]).toMatchObject({ x: 10, y: 10, source: 'inherited' });
  });

  it('has a separate overview layout that defaults to the latest chapter pin', () => {
    const card = f.card();
    place(card.id, f.chapters[0]!.id, 'introduce');
    pin(f.chapters[0]!.id, card.id, 10, 10);
    pin(f.chapters[3]!.id, card.id, 70, 70);
    expect(board(null).cards[0]).toMatchObject({ x: 70, y: 70, source: 'inherited', inheritedFrom: f.chapters[3]!.id });
    pin(null, card.id, 500, 500);
    expect(board(null).cards[0]).toMatchObject({ x: 500, y: 500, source: 'pinned' });
    expect(board(f.chapters[3]!.id).cards[0]).toMatchObject({ x: 70, y: 70 });
  });

  it('a scene inherits from its chapter, and a later chapter from the last scene', () => {
    const card = f.card();
    place(card.id, f.chapters[0]!.id, 'introduce');
    const scene = addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'scene', title: 'Scene 1' });
    addNode(db(), { projectId: f.projectId, parentId: f.chapters[0]!.id, kind: 'scene', title: 'Scene 2' });
    pin(f.chapters[0]!.id, card.id, 5, 5);
    expect(board(scene.id).cards).toEqual([]); // a chapter-level introduce is not certain inside an earlier scene of that chapter
    pin(scene.id, card.id, 50, 50);
    expect(board(f.chapters[0]!.id).cards[0]).toMatchObject({ x: 5, y: 5 }); // the chapter ignores its own later scene's pin
    expect(board(f.chapters[1]!.id).cards[0]).toMatchObject({ x: 50, y: 50, inheritedFrom: scene.id });
  });

  it('puts new cards next to the cards they connect to, and the rest in a row below', () => {
    const a = f.card('A');
    const b = f.card('B');
    const lone = f.card('Lone');
    for (const c of [a, b, lone]) place(c.id, f.chapters[0]!.id, 'introduce');
    pin(f.chapters[0]!.id, a.id, 200, 100);
    createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    const cards = board(f.chapters[0]!.id).cards;
    const get = (n: string) => cards.find((c) => c.card.name === n)!;
    expect(get('B').source).toBe('default');
    expect(Math.abs(get('B').x - 200)).toBeLessThan(260);
    expect(get('B').y).toBe(100);
    expect(get('Lone')).toMatchObject({ source: 'default' });
    expect(get('Lone').y).toBeGreaterThan(100);
  });

  it('is stable between reads and rejects bad input', () => {
    const card = f.card();
    place(card.id, f.chapters[0]!.id, 'introduce');
    expect(board(f.chapters[0]!.id)).toEqual(board(f.chapters[0]!.id));
    expect(() => pin(f.acts[0]!.id, card.id, 1, 1)).toThrow(ValidationError);
    expect(() => pin(f.chapters[0]!.id, card.id, Number.NaN, 1)).toThrow(ValidationError);
    expect(() => pin(f.chapters[0]!.id, 'nope', 1, 1)).toThrow(NotFoundError);
    expect(() => pin('nope', card.id, 1, 1)).toThrow(NotFoundError);
  });

  it('removes a chapter\'s pins when the chapter is deleted', () => {
    const card = f.card();
    place(card.id, f.chapters[0]!.id, 'introduce');
    pin(f.chapters[1]!.id, card.id, 9, 9);
    deleteNode(db(), f.chapters[1]!.id);
    expect(f.opened.sqlite.prepare('SELECT COUNT(*) AS n FROM layouts').get()).toEqual({ n: 0 });
  });
});

describe('connections', () => {
  const two = () => {
    const a = f.card('A');
    const b = f.card('B');
    for (const c of [a, b]) place(c.id, f.chapters[0]!.id, 'introduce');
    return { a, b };
  };

  it('appear on the reader board only from their reveal chapter, and only when both ends are visible', () => {
    const { a, b } = two();
    const conn = createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id, type: 'implicates', label: 'Same handwriting', revealNodeId: f.chapters[2]!.id });
    expect(board(f.chapters[1]!.id).connections).toEqual([]);
    expect(board(f.chapters[2]!.id).connections.map((c) => c.connection.id)).toEqual([conn.id]);
    expect(board(f.chapters[2]!.id).connections[0]!.revealedAt).toBe(f.chapters[2]!.id);

    place(b.id, f.chapters[4]!.id, 'retire');
    expect(board(f.chapters[4]!.id).connections).toEqual([]);
  });

  it('stay hidden until given a reveal, but show in the overview', () => {
    const { a, b } = two();
    createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    expect(board(f.chapters[5]!.id).connections).toEqual([]);
    expect(board(null).connections).toHaveLength(1);
    expect(board(null).connections[0]!.revealedAt).toBeNull();
  });

  it('can be revealed, moved, hidden again, and the move is guarded once published', () => {
    const { a, b } = two();
    const conn = createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    setConnectionReveal(db(), conn.id, f.chapters[1]!.id);
    expect(board(f.chapters[1]!.id).connections).toHaveLength(1);
    setConnectionReveal(db(), conn.id, f.chapters[3]!.id);
    expect(board(f.chapters[1]!.id).connections).toHaveLength(0);
    expect(board(f.chapters[3]!.id).connections).toHaveLength(1);
    setConnectionReveal(db(), conn.id, null);
    expect(board(f.chapters[3]!.id).connections).toHaveLength(0);

    setConnectionReveal(db(), conn.id, f.chapters[1]!.id);
    f.opened.sqlite.prepare("UPDATE connection_beats SET status = 'published'").run();
    expect(() => setConnectionReveal(db(), conn.id, f.chapters[2]!.id)).toThrow(ConfirmationRequiredError);
    expect(() => deleteConnection(db(), conn.id)).toThrow(ConfirmationRequiredError);
    setConnectionReveal(db(), conn.id, f.chapters[2]!.id, { confirmPublished: true });
    deleteConnection(db(), conn.id, { confirmPublished: true });
    expect(board(null).connections).toEqual([]);
  });

  it('validates and updates', () => {
    const { a, b } = two();
    const otherProject = makeFixture();
    const foreign = otherProject.card('Foreign');
    expect(() => createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: a.id })).toThrow(/itself/);
    expect(() => createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: 'nope' })).toThrow(NotFoundError);
    expect(() => createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: foreign.id })).toThrow();
    expect(() => createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id, type: 'nope' as never })).toThrow(ValidationError);
    const conn = createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    expect(updateConnection(db(), conn.id, { type: 'alibi', label: ' Saw him ', readerShouldInfer: true })).toMatchObject({ type: 'alibi', label: 'Saw him', readerShouldInfer: true });
    expect(updateConnection(db(), conn.id, { label: null }).label).toBeNull();
    expect(() => updateConnection(db(), 'nope', { label: 'x' })).toThrow(NotFoundError);
    otherProject.opened.close();
  });

  it('are removed when a card is deleted', () => {
    const { a, b } = two();
    createConnection(db(), { projectId: f.projectId, fromCardId: a.id, toCardId: b.id });
    f.opened.sqlite.prepare('DELETE FROM cards WHERE id = ?').run(a.id);
    expect(board(null).connections).toEqual([]);
  });
});
