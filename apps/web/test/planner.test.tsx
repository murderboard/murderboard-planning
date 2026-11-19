// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addNode, createBeat, createCard, createFact, createProject, openDb, type OpenedDb, type StructureNode } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

let opened: OpenedDb;
let ch: StructureNode[];
let cardId: string;
let projectId: string;

beforeEach(() => {
  opened = openDb(':memory:');
  const app = createApp(opened.db);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = createProject(opened.db, { title: 'Test mystery' });
  projectId = tree.project.id;
  const act = tree.structure[0]!.node;
  ch = [1, 2, 3].map((n) => addNode(opened.db, { projectId, parentId: act.id, kind: 'chapter', title: `Ch ${n}` }));
  cardId = createCard(opened.db, { projectId, type: 'victim', name: 'Della' }).id;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  opened.close();
});

const chip = (name: RegExp) => screen.findByRole('button', { name });

describe('planner UI', () => {
  it("calls a fact's surface beat 'Introduce' and a card's 'Surface'", async () => {
    const fact = createFact(opened.db, { cardId, surfaceText: 'Wore a red coat' });
    createBeat(opened.db, { targetType: 'fact', targetId: fact.id, nodeId: ch[0]!.id, kind: 'surface' });
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[1]!.id, kind: 'surface' });
    render(<App />);
    expect(await chip(/^Introduce Wore a red coat in Ch 1/)).toBeTruthy();
    expect(await chip(/^Surface Della in Ch 2/)).toBeTruthy();
    const menu = screen.getByLabelText('Add beat for Wore a red coat in Ch 3');
    expect(within(menu).getByRole('option', { name: 'Introduce' })).toBeTruthy();
    expect(within(menu).queryByRole('option', { name: 'Surface' })).toBeNull();
  });

  it('shows an empty-state when there are no cards, and lets you add one', async () => {
    cleanup();
    const other = openDb(':memory:');
    const app = createApp(other.db);
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
    const tree = createProject(other.db, { title: 'Blank' });
    addNode(other.db, { projectId: tree.project.id, parentId: tree.structure[0]!.node.id, kind: 'chapter', title: 'Ch 1' });
    render(<App />);
    expect(await screen.findByText(/No cards yet/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('New card name'), 'Theo');
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }));
    expect(await screen.findByRole('grid', { name: 'Beat planner' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Theo' })).toBeTruthy();
    other.close();
  });

  it('adds a beat from a cell and shows it in the grid', async () => {
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    await userEvent.selectOptions(screen.getByLabelText('Add beat for Della in Ch 1'), 'introduce');
    expect(await chip(/Introduce Della in Ch 1 \(planned\)/)).toBeTruthy();
    expect(await screen.findByLabelText('Beat editor')).toBeTruthy();
  });

  it('moves a beat between chapters from the editor and updates needs-attention', async () => {
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[2]!.id, kind: 'introduce' });
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'surface' });
    render(<App />);
    expect(await screen.findByText(/before it is introduced/)).toBeTruthy();

    await userEvent.click(await chip(/Introduce Della in Ch 3/));
    const editor = await screen.findByLabelText('Beat editor');
    await userEvent.selectOptions(within(editor).getByLabelText('Move to'), ch[0]!.id);

    expect(await chip(/Introduce Della in Ch 1/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Nothing looks out of order.')).toBeTruthy());
  });

  it('moves a beat by dragging it to another chapter', async () => {
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    render(<App />);
    const beat = await chip(/Introduce Della in Ch 1/);
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(beat, { dataTransfer });
    const target = screen.getByTestId(`cell:card:${cardId}|${ch[1]!.id}`);
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    expect(await chip(/Introduce Della in Ch 2/)).toBeTruthy();
  });

  it('does not accept a drop on another card\'s row', async () => {
    const other = createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' });
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
    render(<App />);
    const beat = await chip(/Introduce Della in Ch 1/);
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(beat, { dataTransfer });
    const wrongRow = screen.getByTestId(`cell:card:${other.id}|${ch[1]!.id}`);
    fireEvent.drop(wrongRow, { dataTransfer });
    expect(await chip(/Introduce Della in Ch 1/)).toBeTruthy();
  });

  it('asks before moving a published beat, and leaves it alone if declined', async () => {
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce', status: 'published' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1 \(published\)/));
    const editor = await screen.findByLabelText('Beat editor');
    await userEvent.selectOptions(within(editor).getByLabelText('Move to'), ch[1]!.id);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0]![0]).toMatch(/published/);
    expect(await chip(/Introduce Della in Ch 1 \(published\)/)).toBeTruthy();

    confirm.mockReturnValue(true);
    await userEvent.selectOptions(within(await screen.findByLabelText('Beat editor')).getByLabelText('Move to'), ch[1]!.id);
    expect(await chip(/Introduce Della in Ch 2 \(published\)/)).toBeTruthy();
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('warns when moving a drafted beat', async () => {
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce', status: 'drafted' });
    render(<App />);
    await userEvent.click(await chip(/Introduce Della in Ch 1 \(drafted\)/));
    const editor = await screen.findByLabelText('Beat editor');
    await userEvent.selectOptions(within(editor).getByLabelText('Move to'), ch[1]!.id);
    expect((await screen.findByRole('status')).textContent).toMatch(/prose may need to change/);
  });

  it('edits a beat, including a retire display choice', async () => {
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'surface' });
    render(<App />);
    await userEvent.click(await chip(/Surface Della in Ch 1/));
    const editor = await screen.findByLabelText('Beat editor');
    await userEvent.selectOptions(within(editor).getByLabelText('Kind'), 'retire');
    await userEvent.selectOptions(within(editor).getByLabelText('When it retires'), 'resolved');
    await userEvent.type(within(editor).getByLabelText('Private note'), 'cleared by alibi');
    await userEvent.click(within(editor).getByRole('button', { name: 'Save beat' }));
    expect(await chip(/Retire Della in Ch 1/)).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Beat editor')).toBeTruthy());
    const beat = opened.db.query.beats.findFirst().sync();
    expect(beat).toMatchObject({ kind: 'retire', retireDisplay: 'resolved', note: 'cleared by alibi' });
  });

  it('adds chapters, reorders, and deletes them (beats move up to the act)', async () => {
    createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[1]!.id, kind: 'introduce' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    await userEvent.click(screen.getAllByRole('button', { name: '+ chapter' })[0]!);
    expect(await screen.findByText('Chapter 4')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Move Ch 2 later' }));
    await waitFor(() => {
      const heads = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '');
      expect(heads.findIndex((h) => h.startsWith('Ch 3'))).toBeLessThan(heads.findIndex((h) => h.startsWith('Ch 2')));
    });
    await userEvent.click(screen.getByRole('button', { name: 'Delete Ch 2' }));
    expect(await chip(/Introduce Della in Act 1/)).toBeTruthy();
  });

  it('adds a fact under a card', async () => {
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    await userEvent.click(screen.getByRole('button', { name: 'Add fact to Della' }));
    await userEvent.type(screen.getByLabelText('New fact for Della'), 'Found at dawn');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Found at dawn')).toBeTruthy();
  });
});
