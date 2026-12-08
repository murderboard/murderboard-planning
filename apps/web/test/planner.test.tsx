// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addNode, createBeat, createCard, createFact, createProject, openDb, type OpenedDb, type StructureNode } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

let opened: OpenedDb;
let ch: StructureNode[];
let cardId: string;
let projectId: string;

beforeEach(async () => {
  window.localStorage.clear();
  opened = await openDb(':memory:');
  const app = createApp(opened.db);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = await createProject(opened.db, { title: 'Test mystery' });
  projectId = tree.project.id;
  const act = tree.structure[0]!.node;
  ch = [];
  for (const n of [1, 2, 3]) ch.push(await addNode(opened.db, { projectId, parentId: act.id, kind: 'chapter', title: `Ch ${n}` }));
  cardId = (await createCard(opened.db, { projectId, type: 'victim', name: 'Della' })).id;
});

afterEach(async () => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await opened.close();
});

const chip = (name: RegExp) => screen.findByRole('button', { name });
const editor = () => screen.findByLabelText('Beat editor');
const beatRow = async () => await opened.db.query.beats.findFirst();

describe('plan view', () => {
  it("calls a fact's surface beat 'Introduce' and a card's 'Surface'", async () => {
    const fact = await createFact(opened.db, { cardId, surfaceText: 'Wore a red coat' });
    await createBeat(opened.db, { targetType: 'fact', targetId: fact.id, nodeId: ch[0]!.id, kind: 'surface' });
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[1]!.id, kind: 'surface' });
    render(<App />);
    expect(await chip(/^Surface Della in Ch 2/)).toBeTruthy();
    await userEvent.click(await chip(/^Introduce Wore a red coat in Ch 1/));
    const kinds = within(within(await editor()).getByRole('group', { name: 'Kind' }));
    expect(kinds.getByRole('button', { name: 'Introduce' }).getAttribute('aria-pressed')).toBe('true');
    expect(kinds.queryByRole('button', { name: 'Surface' })).toBeNull();
  });

  it('shows an empty state when there are no cards, and adds one from the quick-add bar', async () => {
    cleanup();
    const other = await openDb(':memory:');
    const app = createApp(other.db);
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
    const tree = await createProject(other.db, { title: 'Blank' });
    await addNode(other.db, { projectId: tree.project.id, parentId: tree.structure[0]!.node.id, kind: 'chapter', title: 'Ch 1' });
    render(<App />);
    expect(await screen.findByText(/No cards yet/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Fact' }));
    expect(screen.getByRole('textbox', { name: /New fact/ })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: 'Card' }));
    await userEvent.type(screen.getByLabelText('New card name'), 'Theo');
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }));
    expect(await screen.findByRole('grid', { name: 'Beat planner' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Theo' })).toBeTruthy();
    await other.close();
  });

  it('shows one card at a time, picked from the chips', async () => {
    const theo = await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' });
    await createFact(opened.db, { cardId: theo.id, surfaceText: 'Owed Della money' });
    render(<App />);
    const cards = within(await screen.findByRole('group', { name: 'Cards' }));
    expect(cards.getByRole('button', { name: /Della/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Owed Della money')).toBeNull();
    await userEvent.click(cards.getByRole('button', { name: /Theo/ }));
    expect(await screen.findByText('Owed Della money')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Theo' })).toBeTruthy();
  });

  it('adds a beat from a cell with + and opens it in the beat sheet', async () => {
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    await userEvent.click(screen.getByRole('button', { name: 'Add beat for Della in Ch 1' }));
    expect(await chip(/Introduce Della in Ch 1 \(planned\)/)).toBeTruthy();
    expect(await editor()).toBeTruthy();
  });

  it('moves a beat from the sheet and updates needs-attention', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[2]!.id, kind: 'introduce' });
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'surface' });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Needs attention: 1' }));
    expect(await screen.findByText(/before it is introduced/)).toBeTruthy();

    await userEvent.click(await chip(/Introduce Della in Ch 3/));
    await userEvent.selectOptions(within(await editor()).getByLabelText('Placed in'), ch[0]!.id);

    expect(await chip(/Introduce Della in Ch 1/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Needs attention: 0' })).toBeTruthy();
    expect(screen.getByText('Nothing looks out of order.')).toBeTruthy();
  });

  it('opens the beat behind a needs-attention item', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[2]!.id, kind: 'introduce' });
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'surface' });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Needs attention: 1' }));
    await userEvent.click(await screen.findByRole('button', { name: /before it is introduced/ }));
    expect(within(await editor()).getByRole('heading').textContent).toBe('Card beat');
    expect(screen.queryByText(/before it is introduced/)).toBeNull();
  });

  it('moves a beat by dragging it to another chapter', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    render(<App />);
    const beat = await chip(/Introduce Della in Ch 1/);
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(beat, { dataTransfer });
    const target = screen.getByTestId(`cell:card:${cardId}|${ch[1]!.id}`);
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    expect(await chip(/Introduce Della in Ch 2/)).toBeTruthy();
  });

  it("does not accept a drop on a fact's row", async () => {
    const fact = await createFact(opened.db, { cardId, surfaceText: 'Found at dawn' });
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    render(<App />);
    const beat = await chip(/Introduce Della in Ch 1/);
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(beat, { dataTransfer });
    fireEvent.drop(screen.getByTestId(`cell:fact:${fact.id}|${ch[1]!.id}`), { dataTransfer });
    expect(await chip(/Introduce Della in Ch 1/)).toBeTruthy();
  });

  it('asks before moving a published beat, and leaves it alone if declined', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce', status: 'published' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1 \(published\)/));
    await userEvent.selectOptions(within(await editor()).getByLabelText('Placed in'), ch[1]!.id);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0]![0]).toMatch(/published/);
    expect(await chip(/Introduce Della in Ch 1 \(published\)/)).toBeTruthy();

    confirm.mockReturnValue(true);
    await userEvent.selectOptions(within(await editor()).getByLabelText('Placed in'), ch[1]!.id);
    expect(await chip(/Introduce Della in Ch 2 \(published\)/)).toBeTruthy();
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('warns when moving a drafted beat', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce', status: 'drafted' });
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1 \(drafted\)/));
    await userEvent.selectOptions(within(await editor()).getByLabelText('Placed in'), ch[1]!.id);
    expect((await screen.findByRole('status')).textContent).toMatch(/prose may need to change/);
  });

  it('autosaves beat changes, including a retire display choice and a typed note', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1/));
    const sheet = within(await editor());
    expect(sheet.queryByRole('button', { name: /^Save/ })).toBeNull();
    await userEvent.click(within(sheet.getByRole('group', { name: 'Kind' })).getByRole('button', { name: 'Retire' }));
    expect(await chip(/Retire Della in Ch 1/)).toBeTruthy();
    await userEvent.click(within(await screen.findByRole('group', { name: 'When it retires' })).getByRole('button', { name: 'Stays, marked resolved' }));
    await userEvent.click(within(within(await editor()).getByRole('group', { name: 'Status' })).getByRole('button', { name: 'drafted' }));
    await userEvent.type(within(await editor()).getByLabelText('Private note'), 'cleared by alibi');
    await waitFor(async () => expect(await beatRow()).toMatchObject({ kind: 'retire', retireDisplay: 'resolved', status: 'drafted', note: 'cleared by alibi' }), { timeout: 2000 });
  });

  it('saves a note still being typed when the sheet closes', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1/));
    const sheet = within(await editor());
    fireEvent.change(sheet.getByLabelText('Reader-facing text'), { target: { value: 'A body in the library' } });
    await act(async () => {
      await userEvent.click(sheet.getByRole('button', { name: 'Close editor' }));
    });
    expect(screen.queryByLabelText('Beat editor')).toBeNull();
    await waitFor(async () => expect((await beatRow())?.readerText).toBe('A body in the library'));
  });

  it('deletes a beat from the editor', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1/));
    await userEvent.click(within(await editor()).getByRole('button', { name: 'Delete beat' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Introduce Della in Ch 1/ })).toBeNull());
    expect(screen.queryByLabelText('Beat editor')).toBeNull();
    expect(await beatRow()).toBeUndefined();
  });

  it('deletes a beat with unsaved text in the editor, without bringing it back', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1/));
    const sheet = within(await editor());
    fireEvent.change(sheet.getByLabelText('Reader-facing text'), { target: { value: 'typed just before deleting' } });
    await userEvent.click(sheet.getByRole('button', { name: 'Delete beat' }));
    await waitFor(() => expect(screen.queryByLabelText('Beat editor')).toBeNull());
    await new Promise((r) => setTimeout(r, 600));
    expect(await beatRow()).toBeUndefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the editor open and says so when a delete fails', async () => {
    await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    const app = createApp(opened.db);
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      init?.method === 'DELETE' ? Promise.resolve(Response.json({ error: 'The server is having trouble.' }, { status: 503 })) : app.request(url, init),
    );
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1/));
    await userEvent.click(within(await editor()).getByRole('button', { name: 'Delete beat' }));
    expect((await within(await editor()).findByRole('alert')).textContent).toMatch(/Could not delete the beat: The server is having trouble/);
    expect(within(await editor()).getByRole('button', { name: 'Delete beat' })).toBeTruthy();
    expect(await beatRow()).toBeDefined();
  });

  it('lists every act and chapter across the grid', async () => {
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '');
    expect(heads).toEqual(['actAct 1', 'chapterCh 1', 'chapterCh 2', 'chapterCh 3', 'actAct 2', 'actAct 3']);
  });

  it('adds a fact and a private note to the selected card from the quick-add bar', async () => {
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    await userEvent.click(screen.getByRole('button', { name: 'Fact' }));
    await userEvent.type(screen.getByLabelText('New fact for Della'), 'Found at dawn');
    await userEvent.click(screen.getByRole('button', { name: 'Add fact' }));
    expect(await screen.findByRole('rowheader', { name: 'Found at dawn' })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Note' }));
    await userEvent.type(screen.getByLabelText('Private note on Della'), 'Owed money');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await userEvent.type(screen.getByLabelText('Private note on Della'), 'Hated boats');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(async () => expect((await opened.query('SELECT private_notes FROM cards WHERE id = $1', [cardId]))[0]).toEqual({ private_notes: 'Owed money\nHated boats' }));
  });
});

describe('facts on the plan', () => {
  it('adds a fact from the row at the end of the plan, and keeps the field ready for the next one', async () => {
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    const field = screen.getByLabelText('New fact on the plan for Della');
    await userEvent.type(field, 'Found at dawn{Enter}');
    expect(await screen.findByRole('rowheader', { name: 'Found at dawn' })).toBeTruthy();
    expect(screen.getByLabelText('New fact on the plan for Della')).toHaveProperty('value', '');
    await userEvent.type(screen.getByLabelText('New fact on the plan for Della'), 'Wore a red coat');
    await userEvent.click(screen.getByRole('button', { name: 'Add fact to Della' }));
    expect(await screen.findByRole('rowheader', { name: 'Wore a red coat' })).toBeTruthy();
  });

  it('opens the card drawer at a fact when its header is tapped', async () => {
    await createFact(opened.db, { cardId, surfaceText: 'Wore a red coat' });
    await createFact(opened.db, { cardId, surfaceText: 'Owed money' });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit fact: Owed money' }));
    const drawer = await screen.findByLabelText('Card drawer');
    expect(await within(drawer).findByRole('form', { name: 'Fact: Owed money' })).toBeTruthy();
    expect(within(drawer).queryByRole('form', { name: 'Fact: Wore a red coat' })).toBeNull();
  });
});

describe('project switcher', () => {
  it('creates a project, opens it, and remembers it across a reload', async () => {
    const view = render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /Test mystery/ }));
    const sheet = within(await screen.findByLabelText('Projects'));
    expect(sheet.getByRole('button', { name: /Test mystery/ }).getAttribute('aria-current')).toBe('true');
    await userEvent.type(sheet.getByLabelText('New project'), 'Death at Low Tide');
    await userEvent.click(sheet.getByRole('button', { name: 'Create with three acts' }));
    expect(await screen.findByText(/No cards yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Death at Low Tide/ })).toBeTruthy();
    expect(screen.queryByLabelText('Projects')).toBeNull();

    view.unmount();
    render(<App />);
    expect(await screen.findByRole('button', { name: /Death at Low Tide/ })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: /Death at Low Tide/ }));
    await userEvent.click(within(await screen.findByLabelText('Projects')).getByRole('button', { name: /Test mystery/ }));
    expect(await screen.findByRole('button', { name: 'Open Della' })).toBeTruthy();
  });
});
