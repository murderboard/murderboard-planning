// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { eq } from 'drizzle-orm';
import { addNode, createBeat, createCard, createProject, nodes, openDb, type OpenedDb, type StructureNode } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

let opened: OpenedDb;
let projectId: string;
let acts: StructureNode[];
let ch: StructureNode[];
let cardId: string;

beforeEach(async () => {
  opened = await openDb(':memory:');
  const app = createApp(opened.db);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = await createProject(opened.db, { title: 'Test mystery' });
  projectId = tree.project.id;
  acts = tree.structure.map((t) => t.node);
  ch = [];
  for (const n of [1, 2]) ch.push(await addNode(opened.db, { projectId, parentId: acts[1]!.id, kind: 'chapter', title: `Ch ${n}` }));
  cardId = (await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' })).id;
  await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: ch[0]!.id, kind: 'introduce' });
  await createBeat(opened.db, { targetType: 'card', targetId: cardId, nodeId: acts[1]!.id, kind: 'surface' });
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await opened.close();
});

const openStory = async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Story' }));
  return screen.findByLabelText('Story editor');
};
const actTitles = async () => (await opened.db.query.nodes.findMany({ where: (n, { eq }) => eq(n.kind, 'act') })).sort((a, b) => a.position - b.position).map((n) => n.title);

describe('story editor', () => {
  it('no longer offers + act on the planner toolbar', async () => {
    render(<App />);
    await screen.findByRole('grid', { name: 'Beat planner' });
    expect(screen.queryByRole('button', { name: '+ act' })).toBeNull();
  });

  it('adds an act from the story-wide section', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Add act' }));
    await waitFor(async () => expect(await actTitles()).toEqual(['Act 1', 'Act 2', 'Act 3', 'Act 4']));
  });

  it('deletes an act after warning about its chapters and beats', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Delete Act 2' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    const message = confirm.mock.calls[0]![0] as string;
    expect(message).toMatch(/Its 2 chapters go with it/);
    expect(message).toMatch(/2 beats/);
    await waitFor(async () => expect(await actTitles()).toEqual(['Act 1', 'Act 3']));
    expect(await opened.db.query.beats.findMany()).toHaveLength(0);
  });

  it('keeps the act when the warning is declined', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Delete Act 2' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(await actTitles()).toEqual(['Act 1', 'Act 2', 'Act 3']);
  });

  it('renames an act and reorders acts', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Edit Act 1' }));
    const form = await screen.findByRole('form', { name: 'Details for Act 1' });
    const title = within(form).getByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Setup');
    await userEvent.click(within(form).getByRole('button', { name: 'Save act' }));
    await waitFor(async () => expect(await actTitles()).toEqual(['Setup', 'Act 2', 'Act 3']));
    await userEvent.click(await screen.findByRole('button', { name: 'Move Act 2 earlier' }));
    await waitFor(async () => expect(await actTitles()).toEqual(['Act 2', 'Setup', 'Act 3']));
  });

  it('edits chapter details used by the briefing, and adds chapters and scenes', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Edit Ch 1' }));
    const form = await screen.findByRole('form', { name: 'Details for Ch 1' });
    await userEvent.type(within(form).getByLabelText('Turn'), 'The note is forged');
    await userEvent.type(within(form).getByLabelText('Word target'), '2500');
    await userEvent.click(within(form).getByRole('button', { name: 'Save chapter' }));
    await waitFor(async () => expect(await opened.db.query.nodes.findFirst({ where: (n, { eq }) => eq(n.id, ch[0]!.id) })).toMatchObject({ turn: 'The note is forged', wordTarget: 2500 }));

    await userEvent.click(screen.getAllByRole('button', { name: '+ scene' })[0]!);
    await userEvent.click(screen.getAllByRole('button', { name: '+ chapter' })[1]!);
    await waitFor(async () => {
      const kinds = (await opened.db.query.nodes.findMany()).map((n) => n.kind);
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

describe('story editor: moving and details', () => {
  const dataTransfer = () => ({ setData: vi.fn(), effectAllowed: '' });
  const rowOf = (title: string) => within(screen.getByLabelText('Story editor')).getByText(title, { selector: 'strong' }).closest('.story-row') as HTMLElement;
  const parentOf = async (id: string) => (await opened.db.query.nodes.findFirst({ where: (n, { eq }) => eq(n.id, id) }))!.parentId;
  const childTitles = async (actId: string) => (await opened.db.query.nodes.findMany({ where: (n, { eq }) => eq(n.parentId, actId) })).sort((a, b) => a.position - b.position).map((n) => n.title);

  it('drags a chapter into another act', async () => {
    await openStory();
    expect(screen.queryByRole('listitem', { name: /^Move Ch 1 / })).toBeNull(); // no drop slots until a drag starts
    const dt = dataTransfer();
    fireEvent.dragStart(rowOf('Ch 1'), { dataTransfer: dt });
    const slot = await screen.findByRole('listitem', { name: 'Move Ch 1 to the end of Act 1' });
    expect(screen.queryByRole('listitem', { name: 'Move Ch 1 before Ch 2' })).toBeNull(); // that is where it already is
    fireEvent.dragOver(slot, { dataTransfer: dt });
    fireEvent.drop(slot, { dataTransfer: dt });
    await waitFor(async () => expect(await parentOf(ch[0]!.id)).toBe(acts[0]!.id));
    expect(await childTitles(acts[1]!.id)).toEqual(['Ch 2']);
    // the beat placed in the chapter went with it
    expect((await opened.db.query.beats.findMany()).find((b) => b.nodeId === ch[0]!.id)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('listitem', { name: /^Move Ch 1 / })).toBeNull());
  });

  it('drags a chapter before a sibling, and an act before another act', async () => {
    await openStory();
    fireEvent.dragStart(rowOf('Ch 2'), { dataTransfer: dataTransfer() });
    fireEvent.drop(await screen.findByRole('listitem', { name: 'Move Ch 2 before Ch 1' }));
    await waitFor(async () => expect(await childTitles(acts[1]!.id)).toEqual(['Ch 2', 'Ch 1']));

    fireEvent.dragStart(rowOf('Act 3'), { dataTransfer: dataTransfer() });
    fireEvent.drop(await screen.findByRole('listitem', { name: 'Move Act 3 before Act 1' }));
    await waitFor(async () => expect(await actTitles()).toEqual(['Act 3', 'Act 1', 'Act 2']));
  });

  it('only offers drop slots where the kind fits', async () => {
    await openStory();
    fireEvent.dragStart(rowOf('Act 1'), { dataTransfer: dataTransfer() });
    await screen.findByRole('listitem', { name: 'Move Act 1 to the end of the story' });
    expect(screen.queryByRole('listitem', { name: /^Move Act 1 (before Ch|to the end of Act)/ })).toBeNull();
    fireEvent.dragEnd(rowOf('Act 1'));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: /^Move Act 1 / })).toBeNull());
  });

  it('moves without dragging, with the Move form', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Move Ch 1 elsewhere' }));
    const form = await screen.findByRole('form', { name: 'Move Ch 1' });
    await userEvent.selectOptions(within(form).getByLabelText('Act'), acts[0]!.id);
    await userEvent.click(within(form).getByRole('button', { name: 'Move chapter' }));
    await waitFor(async () => expect(await parentOf(ch[0]!.id)).toBe(acts[0]!.id));

    await userEvent.click(screen.getByRole('button', { name: 'Move Ch 2 elsewhere' }));
    const second = await screen.findByRole('form', { name: 'Move Ch 2' });
    await userEvent.selectOptions(within(second).getByLabelText('Act'), acts[0]!.id);
    await userEvent.selectOptions(within(second).getByLabelText('Position'), 'First');
    await userEvent.click(within(second).getByRole('button', { name: 'Move chapter' }));
    await waitFor(async () => expect(await childTitles(acts[0]!.id)).toEqual(['Ch 2', 'Ch 1']));
  });

  it('asks before moving a published chapter, and leaves it if declined', async () => {
    await opened.db.update(nodes).set({ status: 'published' }).where(eq(nodes.id, ch[0]!.id));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Move Ch 1 elsewhere' }));
    const form = await screen.findByRole('form', { name: 'Move Ch 1' });
    await userEvent.selectOptions(within(form).getByLabelText('Act'), acts[0]!.id);
    await userEvent.click(within(form).getByRole('button', { name: 'Move chapter' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(String(confirm.mock.calls[0]![0])).toMatch(/already been published/);
    expect(await parentOf(ch[0]!.id)).toBe(acts[1]!.id);
  });

  it('adds free-form details to an act, a chapter and a scene, and shows them under the row', async () => {
    await openStory();
    await userEvent.click(screen.getByRole('button', { name: 'Edit Act 2' }));
    const form = await screen.findByRole('form', { name: 'Details for Act 2' });
    await userEvent.type(within(form).getByLabelText('Track'), 'murder');
    await userEvent.click(within(form).getByRole('button', { name: 'Add detail' }));
    await userEvent.type(within(form).getByLabelText('Detail 1 label'), 'Setting');
    await userEvent.type(within(form).getByLabelText('Detail 1 value'), 'Rittenhouse Square');
    await userEvent.click(within(form).getByRole('button', { name: 'Save act' }));
    await waitFor(async () => expect(await opened.db.query.nodes.findFirst({ where: (n, { eq: e }) => e(n.id, acts[1]!.id) })).toMatchObject({ track: 'murder', meta: [{ label: 'Setting', value: 'Rittenhouse Square' }] }));
    expect(await screen.findByText(/track: murder · Setting: Rittenhouse Square/)).toBeTruthy();

    await userEvent.click(screen.getAllByRole('button', { name: '+ scene' })[0]!);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Scene 1' }));
    const sceneForm = await screen.findByRole('form', { name: 'Details for Scene 1' });
    expect(within(sceneForm).queryByLabelText('Turn')).toBeNull(); // pacing check stays chapter-only
    await userEvent.click(within(sceneForm).getByRole('button', { name: 'Add detail' }));
    await userEvent.type(within(sceneForm).getByLabelText('Detail 1 label'), 'POV');
    await userEvent.type(within(sceneForm).getByLabelText('Detail 1 value'), 'Della');
    await userEvent.click(within(sceneForm).getByRole('button', { name: 'Remove detail 1' }));
    await userEvent.click(within(sceneForm).getByRole('button', { name: 'Save scene' }));
    await waitFor(async () => expect((await opened.db.query.nodes.findMany({ where: (n, { eq: e }) => e(n.kind, 'scene') }))[0]!.meta).toEqual([]));
  });
});
