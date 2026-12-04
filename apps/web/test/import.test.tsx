// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createCard, createProject, getPlanner, openDb, type OpenedDb } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import type { NoteParser } from '../../api/src/importer';
import { App } from '../src/App';

let opened: OpenedDb;
let projectId: string;
const parseNote: NoteParser = async (note) => [
  { type: 'suspect', name: 'Theo Thomas', aliases: ['the student'], private_notes: 'Hiding a debt', sections: [{ title: 'Background', body: 'A graduate student from Ohio.' }], facts: [{ surface_text: 'Lied about his alibi', true_text: 'Was at the pawn shop', tag: 'red_herring' }] },
  { type: 'evidence', name: `Note from ${note.name}`, facts: [{ surface_text: 'Signed V. Reese' }] },
];

async function boot(withParser: boolean) {
  opened = await openDb(':memory:');
  const app = createApp(opened.db, withParser ? { parseNote } : {});
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  projectId = (await createProject(opened.db, { title: 'Test mystery' })).project.id;
}
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await opened.close();
});

const openImport = async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('tab', { name: 'More' }));
  await userEvent.click(await screen.findByRole('button', { name: /^Import/ }));
};
const paste = async (name: string, text: string) => {
  await userEvent.click(screen.getByText('Paste a note instead'));
  await userEvent.type(screen.getByLabelText('Pasted note name'), name);
  await userEvent.type(screen.getByLabelText('Pasted note text'), text);
  await userEvent.click(screen.getByRole('button', { name: 'Add pasted note' }));
};

describe('import tab', () => {
  it('can add new cards hidden, one by one or all at once, and shows hidden matches', async () => {
    await boot(true);
    await openImport();
    await paste('theo.md', 'Theo is a student');
    await userEvent.click(await screen.findByRole('button', { name: 'Read 1 note' }));
    const review = await screen.findByRole('region', { name: 'Review import' });
    expect(within(review).getByLabelText('Add Theo Thomas hidden')).toHaveProperty('checked', false);

    await userEvent.click(within(review).getByRole('button', { name: 'Add all new cards hidden' }));
    expect(within(review).getByLabelText('Add Theo Thomas hidden')).toHaveProperty('checked', true);
    expect(within(review).getByLabelText('Add Note from theo.md hidden')).toHaveProperty('checked', true);
    await userEvent.click(within(review).getByLabelText('Add Note from theo.md hidden')); // this one is in the story
    await userEvent.click(screen.getByRole('button', { name: 'Import 2 cards' }));

    await screen.findByText(/2 created/);
    const planner = await getPlanner(opened.db, projectId);
    expect(planner.cards.map((c) => c.card.name)).toEqual(['Note from theo.md']);
    expect(planner.hiddenCards.map((c) => c.name)).toEqual(['Theo Thomas']);
  });

  it('explains how to switch importing on when there is no API key', async () => {
    await boot(false);
    await openImport();
    expect(await screen.findByText(/ANTHROPIC_API_KEY/)).toBeTruthy();
  });

  it('reads a pasted note, lets you edit the proposal, and imports what you approve', async () => {
    await boot(true);
    await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo Thomas' });
    await openImport();
    await paste('theo.md', 'Theo is a student');
    await userEvent.click(await screen.findByRole('button', { name: 'Read 1 note' }));

    const review = await screen.findByRole('region', { name: 'Review import' });
    const theo = within(review).getByRole('group', { name: 'Card: Theo Thomas' });
    expect((within(theo).getByLabelText('Action for Theo Thomas') as HTMLSelectElement).value).toBe('merge');
    const note = within(review).getByRole('group', { name: 'Card: Note from theo.md' });
    expect((within(note).getByLabelText('Action for Note from theo.md') as HTMLSelectElement).value).toBe('create');

    expect((within(theo).getByLabelText('Section 1 text of Theo Thomas') as HTMLTextAreaElement).value).toBe('A graduate student from Ohio.');
    const body = within(theo).getByLabelText('Section 1 text of Theo Thomas');
    await userEvent.type(body, ' Lives alone.');
    const fact = within(note).getByLabelText('Fact 1 of Note from theo.md: what the reader sees');
    await userEvent.clear(fact);
    await userEvent.type(fact, 'Signed V. Reese in green ink');
    await userEvent.click(screen.getByRole('button', { name: 'Import 2 cards' }));

    expect(await screen.findByText(/1 created, 1 merged, 0 skipped, 2 facts added/)).toBeTruthy();
    const planner = await getPlanner(opened.db, projectId);
    expect(planner.cards).toHaveLength(2);
    const merged = planner.cards.find((c) => c.card.name === 'Theo Thomas')!;
    expect(merged.card.aliases).toEqual(['the student']);
    expect(merged.card.sections).toEqual([{ title: 'Background', body: 'A graduate student from Ohio. Lives alone.' }]);
    expect(merged.facts[0]).toMatchObject({ surfaceText: 'Lied about his alibi', trueText: 'Was at the pawn shop', tag: 'red_herring' });
    expect(planner.cards.find((c) => c.card.name === 'Note from theo.md')!.facts[0]!.surfaceText).toBe('Signed V. Reese in green ink');
  });

  it('skips cards you turn off', async () => {
    await boot(true);
    await openImport();
    await paste('a.md', 'text');
    await userEvent.click(await screen.findByRole('button', { name: 'Read 1 note' }));
    const review = await screen.findByRole('region', { name: 'Review import' });
    await userEvent.selectOptions(within(review).getByLabelText('Action for Theo Thomas'), 'skip');
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 card' }));
    await waitFor(async () => expect((await getPlanner(opened.db, projectId)).cards.map((c) => c.card.name)).toEqual(['Note from a.md']));
  });
});
