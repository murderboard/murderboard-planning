// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addNode, createBeat, createCard, createProject, openDb, type OpenedDb, type StructureNode } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

let opened: OpenedDb;
let projectId: string;
let acts: StructureNode[];
let ch: StructureNode[];
let cardId: string;

beforeEach(() => {
  opened = openDb(':memory:');
  const app = createApp(opened.db);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = createProject(opened.db, { title: 'Test mystery' });
  projectId = tree.project.id;
  acts = tree.structure.map((t) => t.node);
  ch = [1, 2].map((n) => addNode(opened.db, { projectId, parentId: acts[1]!.id, kind: 'chapter', title: `Ch ${n}` }));
  cardId = createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' }).id;
  createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
  createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: acts[1]!.id, kind: 'surface' });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  opened.close();
});

const openStory = async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Story' }));
  return screen.findByLabelText('Story editor');
};
const actTitles = () => opened.db.query.nodes.findMany({ where: (n, { eq }) => eq(n.kind, 'act') }).sync().sort((a, b) => a.position - b.position).map((n) => n.title);

describe('story editor', () => {
  it('no longer offers + act on the planner toolbar', async () => {
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    expect(screen.queryByRole('button', { name: '+ act' })).toBeNull();
  });

  it('adds an act from the story-wide section', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Add act' }));
    await waitFor(() => expect(actTitles()).toEqual(['Act 1', 'Act 2', 'Act 3', 'Act 4']));
  });

  it('deletes an act after warning about its chapters and beats', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Delete Act 2' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    const message = confirm.mock.calls[0]![0] as string;
    expect(message).toMatch(/Its 2 chapters go with it/);
    expect(message).toMatch(/2 beats/);
    await waitFor(() => expect(actTitles()).toEqual(['Act 1', 'Act 3']));
    expect(opened.db.query.beats.findMany().sync()).toHaveLength(0);
  });

  it('keeps the act when the warning is declined', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Delete Act 2' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(actTitles()).toEqual(['Act 1', 'Act 2', 'Act 3']);
  });

  it('renames an act and reorders acts', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Edit Act 1' }));
    const form = await screen.findByRole('form', { name: 'Details for Act 1' });
    const title = within(form).getByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Setup');
    await userEvent.click(within(form).getByRole('button', { name: 'Save act' }));
    await waitFor(() => expect(actTitles()).toEqual(['Setup', 'Act 2', 'Act 3']));
    await userEvent.click(await screen.findByRole('button', { name: 'Move Act 2 earlier' }));
    await waitFor(() => expect(actTitles()).toEqual(['Act 2', 'Setup', 'Act 3']));
  });

  it('edits chapter details used by the briefing, and adds chapters and scenes', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Edit Ch 1' }));
    const form = await screen.findByRole('form', { name: 'Details for Ch 1' });
    await userEvent.type(within(form).getByLabelText('Turn'), 'The note is forged');
    await userEvent.type(within(form).getByLabelText('Word target'), '2500');
    await userEvent.click(within(form).getByRole('button', { name: 'Save chapter' }));
    await waitFor(() => expect(opened.db.query.nodes.findFirst({ where: (n, { eq }) => eq(n.id, ch[0]!.id) }).sync()).toMatchObject({ turn: 'The note is forged', wordTarget: 2500 }));

    await userEvent.click(screen.getAllByRole('button', { name: '+ scene' })[0]!);
    await userEvent.click(screen.getAllByRole('button', { name: '+ chapter' })[1]!);
    await waitFor(() => {
      const kinds = opened.db.query.nodes.findMany().sync().map((n) => n.kind);
      expect(kinds.filter((k) => k === 'scene')).toHaveLength(1);
      expect(kinds.filter((k) => k === 'chapter')).toHaveLength(3);
    });
  });

  it('rejects a non-numeric word target', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Edit Ch 1' }));
    const form = await screen.findByRole('form', { name: 'Details for Ch 1' });
    await userEvent.type(within(form).getByLabelText('Word target'), 'lots');
    expect((within(form).getByRole('button', { name: 'Save chapter' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
