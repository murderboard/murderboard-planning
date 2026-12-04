// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addNode, createBeat, createCard, createConnection, createProject, openDb, setCardPosition, type OpenedDb, type StructureNode } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

// React Flow needs a real layout engine, so the canvas is replaced by plain buttons that call the same callbacks.
vi.mock('../src/BoardCanvas', () => ({
  BoardCanvas: (props: {
    board: { cards: { card: { id: string; name: string }; state: string; x: number; y: number; source: string }[]; connections: { connection: { id: string; label: string | null } }[] };
    onMoveCard: (id: string, x: number, y: number) => void;
    onConnect: (from: string, to: string) => void;
    onSelect: (s: { type: 'card' | 'connection'; id: string }) => void;
  }) => (
    <div>
      {props.board.cards.map((c) => (
        <div key={c.card.id}>
          <button type="button" onClick={() => props.onSelect({ type: 'card', id: c.card.id })}>
            card {c.card.name} [{c.state}] ({c.x},{c.y}) {c.source}
          </button>
          <button type="button" onClick={() => props.onMoveCard(c.card.id, 321, 123)}>
            drag {c.card.name}
          </button>
        </div>
      ))}
      {props.board.cards.length > 1 && (
        <button type="button" onClick={() => props.onConnect(props.board.cards[0]!.card.id, props.board.cards[1]!.card.id)}>
          connect first two
        </button>
      )}
      {props.board.connections.map((c) => (
        <button key={c.connection.id} type="button" onClick={() => props.onSelect({ type: 'connection', id: c.connection.id })}>
          link {c.connection.label ?? 'unlabelled'}
        </button>
      ))}
    </div>
  ),
}));

let opened: OpenedDb;
let ch: StructureNode[];
let projectId: string;
let a: string;
let b: string;

beforeEach(async () => {
  opened = await openDb(':memory:');
  const app = createApp(opened.db);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = await createProject(opened.db, { title: 'Test mystery' });
  projectId = tree.project.id;
  ch = [];
  for (const n of [1, 2, 3]) ch.push(await addNode(opened.db, { projectId, parentId: tree.structure[0]!.node.id, kind: 'chapter', title: `Ch ${n}` }));
  a = (await createCard(opened.db, { projectId, type: 'victim', name: 'Della' })).id;
  b = (await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' })).id;
  await createBeat(opened.db, { targetType: 'card', targetId: a, nodeId: ch[0]!.id, kind: 'introduce' });
  await createBeat(opened.db, { targetType: 'card', targetId: b, nodeId: ch[1]!.id, kind: 'introduce' });
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await opened.close();
});

const openBoard = async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Board' }));
};
const cardBtn = (re: RegExp) => screen.findByRole('button', { name: re });
const scrub = (title: string) => userEvent.click(within(screen.getByRole('group', { name: 'Board at' })).getByRole('button', { name: new RegExp(title) }));

describe('board view', () => {
  it('shows only the cards the reader has met at the selected chapter', async () => {
    await openBoard();
    expect(await cardBtn(/card Della \[active\]/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /card Theo/ })).toBeNull();
    await scrub('Ch 2');
    expect(await cardBtn(/card Theo \[active\]/)).toBeTruthy();
  });

  it('picks chapters from the chip row and can show the overview', async () => {
    await openBoard();
    const chips = within(screen.getByRole('group', { name: 'Board at' }));
    expect(chips.getByRole('button', { name: /Ch 1/ }).getAttribute('aria-pressed')).toBe('true');
    await scrub('Ch 2');
    expect(await cardBtn(/card Theo/)).toBeTruthy();
    await scrub('Overview');
    expect(await cardBtn(/card Della/)).toBeTruthy();
    expect(chips.getByRole('button', { name: 'Overview' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('pins a dragged card for this chapter and later ones inherit it', async () => {
    await openBoard();
    await userEvent.click(await cardBtn(/^drag Della/));
    expect(await cardBtn(/card Della .*\(321,123\) pinned/)).toBeTruthy();
    await scrub('Ch 2');
    expect(await cardBtn(/card Della .*\(321,123\) inherited/)).toBeTruthy();

    await userEvent.click(await cardBtn(/card Della/));
    expect((await screen.findByLabelText('Card on board')).textContent).toMatch(/Following the position pinned at Ch 1/);
  });

  it('resets a pinned card back to the inherited position', async () => {
    await setCardPosition(opened.db, { projectId, scopeNodeId: ch[0]!.id, cardId: a, x: 10, y: 10 });
    await setCardPosition(opened.db, { projectId, scopeNodeId: ch[1]!.id, cardId: a, x: 99, y: 99 });
    await openBoard();
    await scrub('Ch 2');
    await userEvent.click(await cardBtn(/card Della .*\(99,99\) pinned/));
    await userEvent.click(await screen.findByRole('button', { name: 'Reset to inherited position' }));
    expect(await cardBtn(/card Della .*\(10,10\) inherited/)).toBeTruthy();
  });

  it('draws a connection, reveals it at the current chapter, then edits and deletes it', async () => {
    await openBoard();
    await scrub('Ch 2');
    await userEvent.click(await screen.findByRole('button', { name: 'connect first two' }));
    const panel = await screen.findByLabelText('Connection');
    expect(within(panel).getByRole('combobox', { name: /Revealed/ })).toHaveProperty('value', ch[1]!.id);

    await userEvent.selectOptions(within(panel).getByLabelText('Type'), 'implicates');
    await userEvent.type(within(panel).getByLabelText('Label'), 'Same ring');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save link' }));
    expect(await cardBtn(/link Same ring/)).toBeTruthy();

    // Not visible to the reader a chapter earlier.
    await scrub('Ch 1');
    expect(screen.queryByRole('button', { name: /link Same ring/ })).toBeNull();
    await scrub('Ch 2');

    await userEvent.click(await cardBtn(/link Same ring/));
    await userEvent.click(within(await screen.findByLabelText('Connection')).getByRole('button', { name: 'Delete link' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /link Same ring/ })).toBeNull());
  });

  it('moves a connection\'s reveal chapter from the panel', async () => {
    await createConnection(opened.db, { projectId, fromCardId: a, toCardId: b, label: 'Hidden link', revealNodeId: ch[1]!.id });
    await openBoard();
    await scrub('Ch 2');
    await userEvent.click(await cardBtn(/link Hidden link/));
    await userEvent.selectOptions(within(await screen.findByLabelText('Connection')).getByRole('combobox', { name: /Revealed/ }), ch[2]!.id);
    await waitFor(() => expect(screen.queryByRole('button', { name: /link Hidden link/ })).toBeNull());
    await scrub('Ch 3');
    expect(await cardBtn(/link Hidden link/)).toBeTruthy();
  });

  it('follows planner changes: moving an introduction updates the board', async () => {
    render(<App />);
    await userEvent.click(within(await screen.findByRole('group', { name: 'Cards' })).getByRole('button', { name: /Theo/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Introduce Theo in Ch 2/ }));
    await userEvent.selectOptions(within(await screen.findByLabelText('Beat editor')).getByLabelText('Placed in'), ch[2]!.id);
    await screen.findByRole('button', { name: /Introduce Theo in Ch 3/ });
    await userEvent.click(screen.getByRole('tab', { name: 'Board' }));
    await scrub('Ch 2');
    expect(await cardBtn(/card Della/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /card Theo/ })).toBeNull();
  });
});
