// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addNode, createBeat, createCard, createFact, createProject, getPlanner, openDb, publishChapter, type OpenedDb } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

let opened: OpenedDb;
let projectId: string;
let chapterId: string;

beforeEach(async () => {
  window.localStorage.clear();
  opened = await openDb(':memory:');
  const app = createApp(opened.db);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = await createProject(opened.db, { title: 'Test mystery' });
  projectId = tree.project.id;
  chapterId = (await addNode(opened.db, { projectId, parentId: tree.structure[0]!.node.id, kind: 'chapter', title: 'Ch 1' })).id;
  const theo = await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' });
  const mae = await createCard(opened.db, { projectId, type: 'poi', name: 'Aunt Mae' });
  await createFact(opened.db, { cardId: mae.id, surfaceText: 'Raised Theo' });
  for (const c of [theo, mae]) await createBeat(opened.db, { targetType: 'card', targetId: c.id, nodeId: chapterId, kind: 'introduce' });
});

afterEach(async () => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await opened.close();
});

const cards = async () => within(await screen.findByRole('group', { name: 'Cards' }));
const names = async () => (await cards()).queryAllByRole('button').map((b) => b.querySelector('.card-chip-name')!.textContent);
const openDrawer = async (name: string) => {
  await userEvent.click((await cards()).getByRole('button', { name: new RegExp(name) }));
  await userEvent.click(await screen.findByRole('button', { name: `Open ${name}` }));
  return screen.findByLabelText('Card drawer');
};

describe('hidden cards', () => {
  it('hides a card from its sheet, lists it under the chips, and brings it back', async () => {
    render(<App />);
    const drawer = await openDrawer('Aunt Mae');
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Hide card from this story' }));
    await waitFor(async () => expect(await names()).toEqual(['Theo']));
    await userEvent.click(within(drawer).getByRole('button', { name: 'Close card drawer' }));
    expect(screen.queryByText('Raised Theo')).toBeNull();

    const list = within(await screen.findByText('Hidden cards').then((el) => el.closest('details')!));
    expect(list.getByText('Aunt Mae')).toBeTruthy();
    await userEvent.click(list.getByRole('button', { name: 'Bring back Aunt Mae' }));
    await waitFor(async () => expect(await names()).toEqual(['Theo', 'Aunt Mae']));
    expect(screen.queryByText('Hidden cards')).toBeNull();
  });

  it('hides and restores from the card drawer, which drops the placement sections while hidden', async () => {
    render(<App />);
    const drawer = await openDrawer('Aunt Mae');
    expect(await within(drawer).findByLabelText('Card timeline')).toBeTruthy();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Hide card from this story' }));
    expect(await within(drawer).findByRole('button', { name: 'Bring back into the story' })).toBeTruthy();
    expect(within(drawer).queryByLabelText('Card timeline')).toBeNull();
    expect((await getPlanner(opened.db, projectId)).hiddenCards.map((c) => c.name)).toEqual(['Aunt Mae']);

    await userEvent.click(within(drawer).getByRole('button', { name: 'Bring back into the story' }));
    expect(await within(drawer).findByLabelText('Card timeline')).toBeTruthy();
    expect((await getPlanner(opened.db, projectId)).hiddenCards).toEqual([]);
  });

  it('opens a hidden card from the list', async () => {
    const mae = (await getPlanner(opened.db, projectId)).cards.find((c) => c.card.name === 'Aunt Mae')!.card;
    await opened.query('UPDATE cards SET hidden = true WHERE id = $1', [mae.id]);
    render(<App />);
    await userEvent.click(await screen.findByText('Hidden cards'));
    await userEvent.click(await screen.findByRole('button', { name: 'Open hidden card Aunt Mae' }));
    const drawer = await screen.findByLabelText('Card drawer');
    expect(await within(drawer).findByText(/Hidden: kept for reference/)).toBeTruthy();
  });

  it('asks before hiding a card readers have already seen', async () => {
    await publishChapter(opened.db, chapterId);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App />);
    const drawer = await openDrawer('Aunt Mae');
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Hide card from this story' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(String(confirm.mock.calls[0]![0])).toMatch(/published beat/);
    expect(await names()).toEqual(['Theo', 'Aunt Mae']);

    confirm.mockReturnValue(true);
    await userEvent.click(within(drawer).getByRole('button', { name: 'Hide card from this story' }));
    await waitFor(async () => expect(await names()).toEqual(['Theo']));
  });
});
