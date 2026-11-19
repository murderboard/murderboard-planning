// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addNode, createBeat, createCard, createFact, createProject, openDb, type OpenedDb } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

let opened: OpenedDb;

beforeEach(() => {
  window.localStorage.clear();
  opened = openDb(':memory:');
  const app = createApp(opened.db);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = createProject(opened.db, { title: 'Test mystery' });
  const projectId = tree.project.id;
  const ch = addNode(opened.db, { projectId, parentId: tree.structure[0]!.node.id, kind: 'chapter', title: 'Ch 1' });
  const della = createCard(opened.db, { projectId, type: 'victim', name: 'Della' });
  const theo = createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' });
  const note = createCard(opened.db, { projectId, type: 'evidence', name: 'Torn note' });
  const ring = createCard(opened.db, { projectId, type: 'evidence', name: 'Ring' });
  createFact(opened.db, { cardId: theo.id, surfaceText: 'Owed Della money' });
  createFact(opened.db, { cardId: note.id, surfaceText: 'Signed V. Reese' });
  for (const c of [della, theo, note, ring]) createBeat(opened.db, { targetType: 'card', targetId: c.id, nodeId: ch.id, kind: 'introduce' });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  opened.close();
});

const grid = async () => within(await screen.findByRole('grid', { name: 'Beat planner' }));
const names = async () => (await grid()).queryAllByRole('button', { name: /^Open / }).map((b) => b.getAttribute('aria-label')!.replace('Open ', ''));

describe('planner filters', () => {
  it('shows everything by default, with a chip per card type present', async () => {
    render(<App />);
    expect(await names()).toEqual(['Della', 'Theo', 'Torn note', 'Ring']);
    const types = within(screen.getByRole('group', { name: 'Show card types' }));
    expect(types.getByRole('button', { name: /evidence/ }).textContent).toContain('2');
    expect(types.queryByRole('button', { name: /location/ })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('hides a group of cards and brings it back', async () => {
    render(<App />);
    await userEvent.click(within(await screen.findByRole('group', { name: 'Show card types' })).getByRole('button', { name: /evidence/ }));
    expect(await names()).toEqual(['Della', 'Theo']);
    expect((await grid()).queryByText('Signed V. Reese')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Showing 2 of 4 cards');
    await userEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(await names()).toEqual(['Della', 'Theo', 'Torn note', 'Ring']);
  });

  it('shows one card at a time, from the menu or a row\'s focus link', async () => {
    render(<App />);
    await userEvent.selectOptions(await screen.findByLabelText('Focus on card'), 'Theo');
    expect(await names()).toEqual(['Theo']);
    expect((await grid()).getByText('Owed Della money')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Show card types' })).getByRole('button', { name: /suspect/ })).toHaveProperty('disabled', true);

    await userEvent.selectOptions(screen.getByLabelText('Focus on card'), '');
    await userEvent.click((await grid()).getByRole('button', { name: 'Focus on Torn note' }));
    expect(await names()).toEqual(['Torn note']);
    expect((screen.getByLabelText('Focus on card') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Torn note');
  });

  it('can hide fact rows to see just the cards', async () => {
    render(<App />);
    expect((await grid()).getByText('Owed Della money')).toBeTruthy();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Facts' }));
    expect((await grid()).queryByText('Owed Della money')).toBeNull();
    expect(await names()).toHaveLength(4);
  });

  it('says so when the filters leave nothing, and remembers them across a reload', async () => {
    const view = render(<App />);
    const types = within(await screen.findByRole('group', { name: 'Show card types' }));
    for (const t of [/victim/, /suspect/, /evidence/]) await userEvent.click(types.getByRole('button', { name: t }));
    expect(await screen.findByText('No cards match these filters.')).toBeTruthy();

    view.unmount();
    render(<App />);
    expect(await screen.findByText('No cards match these filters.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(await names()).toHaveLength(4);
    expect(window.localStorage.length).toBe(0);
  });

  it('shows a hidden type again when a card of that type is added', async () => {
    render(<App />);
    await userEvent.click(within(await screen.findByRole('group', { name: 'Show card types' })).getByRole('button', { name: /evidence/ }));
    await userEvent.selectOptions(screen.getByLabelText('Card type'), 'evidence');
    await userEvent.type(screen.getByLabelText('New card name'), 'Cigar butt');
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }));
    await waitFor(async () => expect(await names()).toContain('Cigar butt'));
  });
});
