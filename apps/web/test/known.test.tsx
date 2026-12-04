// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addNode, createBeat, createCard, createConnection, createFact, createProject, openDb, type OpenedDb, type StructureNode } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

let opened: OpenedDb;
let ch: StructureNode[];
let projectId: string;
let noteId: string;
let factId: string;

beforeEach(async () => {
  window.localStorage.clear();
  opened = await openDb(':memory:');
  const app = createApp(opened.db);
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = await createProject(opened.db, { title: 'Test mystery' });
  projectId = tree.project.id;
  ch = [];
  for (const n of [1, 2, 3, 4]) ch.push(await addNode(opened.db, { projectId, parentId: tree.structure[0]!.node.id, kind: 'chapter', title: `Ch ${n}` }));
  noteId = (await createCard(opened.db, { projectId, type: 'evidence', name: 'Note' })).id;
  factId = (await createFact(opened.db, { cardId: noteId, surfaceText: 'Written by Victor Sr.', trueText: 'Written by Victor Jr.', tag: 'misleading' })).id;
  const beat = (nodeId: string, kind: 'introduce' | 'surface' | 'reframe', type: 'card' | 'fact', id: string, extra: Record<string, unknown> = {}) =>
    createBeat(opened.db, { targetType: type, targetId: id, nodeId, kind, ...extra });
  await beat(ch[0]!.id, 'introduce', 'card', noteId, { audience: 'both' });
  await beat(ch[1]!.id, 'surface', 'fact', factId, { audience: 'reader' });
  await beat(ch[2]!.id, 'reframe', 'fact', factId, { audience: 'reader', readerText: 'A younger hand wrote it' });
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await opened.close();
});

const openKnown = async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Known' }));
};
/** The knowledge list only (the planner stays mounted, hidden, behind it). */
const knownList = () => screen.findByRole('region', { name: /Known so far|Everything learned/ });
const scrub = (title: string) => userEvent.click(within(screen.getByRole('group', { name: 'Known at' })).getByRole('button', { name: new RegExp(title) }));

describe('known at chapter', () => {
  it('shows facts, reframes and the changed-this-chapter list as you scrub', async () => {
    await openKnown();
    // Ch 1: the card is introduced, no facts yet.
    const changes = () => screen.getByRole('region', { name: 'Changed this chapter' });
    expect(await within(changes()).findByText(/Note/)).toBeTruthy();
    expect(within(await knownList()).queryByText('Written by Victor Sr.')).toBeNull();

    await scrub('Ch 2');
    expect(await within(await knownList()).findByText('Written by Victor Sr.')).toBeTruthy();
    expect(within(changes()).getByText(/Introduce/)).toBeTruthy();

    await scrub('Ch 3');
    expect(await within(await knownList()).findByText('A younger hand wrote it')).toBeTruthy();
    expect(within(await knownList()).queryByText('Written by Victor Sr.')).toBeNull();
    expect(within(await knownList()).getAllByText('reframed').length).toBeGreaterThan(0);

    await scrub('Ch 4');
    expect(await screen.findByText(/Nothing new reaches the reader/)).toBeTruthy();
    expect(within(await knownList()).getByText('A younger hand wrote it')).toBeTruthy();
  });

  it('never shows the true reading or private notes in this view', async () => {
    await openKnown();
    for (const ch of ['Ch 2', 'Ch 3', 'Ch 4']) {
      await scrub(ch);
      await knownList();
      // The planner behind a hidden tab can show the answer key; the knowledge view must not.
      expect((await knownList()).textContent).not.toMatch(/Victor Jr\./);
      expect(screen.getByRole('region', { name: 'Changed this chapter' }).textContent).not.toMatch(/Victor Jr\./);
    }
  });

  it('switches between reader and protagonist knowledge', async () => {
    await openKnown();
    await scrub('Ch 2');
    await within(await knownList()).findByText('Written by Victor Sr.');
    await userEvent.click(screen.getByRole('radio', { name: 'Protagonist' }));
    await waitFor(async () => expect(within(await knownList()).queryByText('Written by Victor Sr.')).toBeNull());
    expect(screen.getByText(/Nothing new reaches the protagonist/)).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: 'Reader' }));
    expect(await within(await knownList()).findByText('Written by Victor Sr.')).toBeTruthy();
  });

  it('shows the whole story and revealed connections', async () => {
    const other = (await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' })).id;
    await createBeat(opened.db, { targetType: 'card', targetId: other, nodeId: ch[0]!.id, kind: 'introduce' });
    await createConnection(opened.db, { projectId, fromCardId: other, toCardId: noteId, label: 'Same ring', revealNodeId: ch[2]!.id });
    await openKnown();
    await scrub('Whole story');
    expect(await within(await knownList()).findByText('A younger hand wrote it')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Changed this chapter' })).toBeNull();
    expect(within(await knownList()).getByText(/Theo → Note: Same ring/)).toBeTruthy();
  });

  it('follows planner changes: moving the reframe later updates what is known', async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /Reframe Written by Victor Sr\. in Ch 3/ }));
    await userEvent.selectOptions(within(await screen.findByLabelText('Beat editor')).getByLabelText('Placed in'), ch[3]!.id);
    await screen.findByRole('button', { name: /Reframe Written by Victor Sr\. in Ch 4/ });
    await userEvent.click(screen.getByRole('tab', { name: 'Known' }));
    await scrub('Ch 3');
    expect(await within(await knownList()).findByText('Written by Victor Sr.')).toBeTruthy();
  });
});

describe('card drawer', () => {
  const openDrawerFromPlanner = async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Open Note' }));
    return screen.findByLabelText('Card drawer');
  };
  /** Facts start folded into a summary row; open one by its row. */
  const expandFact = async (drawer: HTMLElement, text: RegExp) => userEvent.click(await within(drawer).findByRole('button', { name: text, expanded: false }));

  it('opens from the planner with private fields, the beat timeline and facts', async () => {
    const drawer = await openDrawerFromPlanner();
    const details = await within(drawer).findByRole('form', { name: 'Card details' });
    expect(within(details).getByLabelText('Name')).toHaveProperty('value', 'Note');
    await expandFact(drawer, /Written by Victor Sr\./);
    const fact = within(drawer).getByRole('form', { name: /Fact: Written by Victor Sr\./ });
    expect(within(fact).getByLabelText("What's really true")).toHaveProperty('value', 'Written by Victor Jr.');
    const timeline = within(drawer).getByRole('group', { name: 'Card placement' });
    const where = within(timeline).getByLabelText('Where: Introduce at Ch 1') as HTMLSelectElement;
    expect(where.selectedOptions[0]!.textContent).toMatch(/Ch 1/);
    expect(within(timeline).getByLabelText('Who sees it: Introduce at Ch 1')).toHaveProperty('value', 'both');
    const placement = within(fact.parentElement!).getByRole('group', { name: /Placement of fact/ });
    expect((within(placement).getByLabelText('Where: Reframe at Ch 3') as HTMLSelectElement).selectedOptions[0]!.textContent).toMatch(/Ch 3/);
  });

  it('edits the card, including private notes and aliases', async () => {
    const drawer = await openDrawerFromPlanner();
    const form = await within(drawer).findByRole('form', { name: 'Card details' });
    await userEvent.clear(within(form).getByLabelText('Name'));
    await userEvent.type(within(form).getByLabelText('Name'), 'Torn note');
    await userEvent.type(within(form).getByLabelText('Also called'), 'the letter, scrap');
    await userEvent.type(within(form).getByLabelText('Private notes'), 'Jr. wrote it');
    await userEvent.click(within(form).getByRole('button', { name: 'Save card' }));
    await waitFor(() => expect(within(drawer).getByRole('heading', { level: 2 }).textContent).toBe('Torn note'));
    const saved = (await opened.query('SELECT name, aliases, private_notes FROM cards WHERE id = $1', [noteId]))[0] as { name: string; aliases: string[]; private_notes: string };
    expect(saved).toMatchObject({ name: 'Torn note', private_notes: 'Jr. wrote it' });
    expect(saved.aliases).toEqual(['the letter', 'scrap']);
    // The planner behind the drawer picked up the new name.
    expect(await screen.findByRole('button', { name: 'Open Torn note' })).toBeTruthy();
  });

  it('marks a person card as the culprit, and offers that only for people', async () => {
    const drawer = await openDrawerFromPlanner();
    const form = await within(drawer).findByRole('form', { name: 'Card details' });
    expect(within(form).queryByLabelText(/^Culprit/)).toBeNull(); // evidence cannot be the culprit
    await userEvent.selectOptions(within(form).getByLabelText('Type'), 'suspect');
    await userEvent.click(within(form).getByLabelText(/^Culprit/));
    await userEvent.click(within(form).getByRole('button', { name: 'Save card' }));
    await waitFor(async () => expect((await opened.query('SELECT culprit FROM cards WHERE id = $1', [noteId]))[0]).toEqual({ culprit: true }));
  });

  it('keeps facts folded, with one open at a time', async () => {
    await createFact(opened.db, { cardId: noteId, surfaceText: 'Smells of lavender' });
    const drawer = await openDrawerFromPlanner();
    await within(drawer).findByRole('button', { name: /Written by Victor Sr\./ });
    expect(within(drawer).queryByRole('form', { name: /^Fact:/ })).toBeNull();
    await expandFact(drawer, /Written by Victor Sr\./);
    expect(within(drawer).getByRole('form', { name: /Fact: Written by Victor Sr\./ })).toBeTruthy();
    await expandFact(drawer, /Smells of lavender/);
    expect(within(drawer).getByRole('form', { name: 'Fact: Smells of lavender' })).toBeTruthy();
    expect(within(drawer).queryByRole('form', { name: /Fact: Written by Victor Sr\./ })).toBeNull();
  });

  it('collapses a section and remembers it for the next card', async () => {
    const drawer = await openDrawerFromPlanner();
    const toggle = await within(drawer).findByRole('button', { name: /^Connections/, expanded: true });
    await userEvent.click(toggle);
    expect(within(drawer).getByRole('button', { name: /^Connections/ }).getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Close card drawer' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Open Note' }));
    const again = await screen.findByLabelText('Card drawer');
    expect((await within(again).findByRole('button', { name: /^Connections/ })).getAttribute('aria-expanded')).toBe('false');
  });

  it('edits a fact\'s surface and true readings', async () => {
    const drawer = await openDrawerFromPlanner();
    await expandFact(drawer, /Written by Victor Sr\./);
    const fact = await within(drawer).findByRole('form', { name: /Fact: Written by Victor Sr\./ });
    await userEvent.clear(within(fact).getByLabelText("What's really true"));
    await userEvent.type(within(fact).getByLabelText("What's really true"), 'Written by a third person');
    await userEvent.click(within(within(fact).getByRole('radiogroup', { name: 'Kind of fact' })).getByRole('radio', { name: 'red herring' }));
    await userEvent.click(within(fact).getByRole('button', { name: 'Save fact' }));
    await waitFor(async () => {
      const row = (await opened.query('SELECT true_text, tag FROM facts WHERE id = $1', [factId]))[0] as { true_text: string; tag: string };
      expect(row).toEqual({ true_text: 'Written by a third person', tag: 'red_herring' });
    });
  });

  it('adds a fact and deletes one after confirming', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const drawer = await openDrawerFromPlanner();
    await userEvent.type(await within(drawer).findByLabelText('New fact'), 'Smells of lavender');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Add fact' }));
    expect(await within(drawer).findByRole('form', { name: 'Fact: Smells of lavender' })).toBeTruthy();
    await userEvent.click(within(within(drawer).getByRole('form', { name: 'Fact: Smells of lavender' })).getByRole('button', { name: 'Delete fact' }));
    await waitFor(() => expect(within(drawer).queryByRole('form', { name: 'Fact: Smells of lavender' })).toBeNull());
  });

  it('opens from the known view and lists connections and warnings', async () => {
    const other = (await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' })).id;
    await createConnection(opened.db, { projectId, fromCardId: other, toCardId: noteId, label: 'Same ring', revealNodeId: ch[2]!.id });
    await createBeat(opened.db, { targetType: 'fact', targetId: (await createFact(opened.db, { cardId: noteId, surfaceText: 'Unplanted twist' })).id, nodeId: ch[1]!.id, kind: 'reframe' });
    render(<App />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Known' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Open Note' }));
    const drawer = await screen.findByLabelText('Card drawer');
    expect(await within(drawer).findByText(/Theo: Same ring/)).toBeTruthy();
    expect(within(drawer).getByRole('region', { name: 'Card warnings' }).textContent).toMatch(/never introduced, planted or surfaced/);
  });

  it('turns a fact into its own card and switches the drawer to it', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const drawer = await openDrawerFromPlanner();
    await expandFact(drawer, /Written by Victor Sr\./);
    await userEvent.click(within(drawer).getByRole('button', { name: 'Make this its own card' }));
    await waitFor(() => expect(within(screen.getByLabelText('Card drawer')).getByRole('heading', { level: 2 }).textContent).toBe('Written by Victor Sr'));
    const next = screen.getByLabelText('Card drawer');
    expect(within(next).getByLabelText('Type')).toHaveProperty('value', 'finding');
    expect(await within(next).findByText(/Note: related/)).toBeTruthy();
    expect(within(next).getByRole('button', { name: /Written by Victor Sr\./, expanded: false })).toBeTruthy();
    const row = (await opened.query('SELECT card_id FROM facts WHERE id = $1', [factId]))[0] as { card_id: string };
    expect(row.card_id).not.toBe(noteId);
  });

  it('closes, and deleting the card closes it too', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const drawer = await openDrawerFromPlanner();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Close card drawer' }));
    expect(screen.queryByLabelText('Card drawer')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Open Note' }));
    await userEvent.click(await within(await screen.findByLabelText('Card drawer')).findByRole('button', { name: 'Delete card' }));
    await waitFor(() => expect(screen.queryByLabelText('Card drawer')).toBeNull());
    expect((await opened.query('SELECT COUNT(*)::int AS n FROM cards'))[0]).toEqual({ n: 0 });
  });
});

describe('card drawer placement', () => {
  const openDrawerFromPlanner = async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Open Note' }));
    return screen.findByLabelText('Card drawer');
  };
  const card = async () => await opened.query("SELECT kind, audience, node_id, status, retire_display FROM beats WHERE target_type = 'card' AND target_id = $1", [noteId]) as { kind: string; audience: string; node_id: string; status: string; retire_display: string | null }[];

  it('moves the card to a different chapter or act from the drawer', async () => {
    const drawer = await openDrawerFromPlanner();
    const timeline = await within(drawer).findByRole('group', { name: 'Card placement' });
    const select = within(timeline).getByLabelText('Where: Introduce at Ch 1');
    await userEvent.selectOptions(select, within(select).getByRole('option', { name: /Ch 3/ }));
    await waitFor(async () => expect((await card())[0]!.node_id).toBe(ch[2]!.id));
    const moved = await within(drawer).findByLabelText('Where: Introduce at Ch 3');
    await userEvent.selectOptions(moved, within(moved).getByRole('option', { name: /Act 1/ }));
    await waitFor(async () => expect((await card())[0]!.node_id).not.toBe(ch[2]!.id));
  });

  it('adds a retire placement for a resolved look, and removes a placement', async () => {
    const drawer = await openDrawerFromPlanner();
    const add = await within(drawer).findByRole('form', { name: 'Add to Card placement' });
    await userEvent.selectOptions(within(add).getByLabelText('Card placement: where'), within(add).getByRole('option', { name: /Ch 4/ }));
    await userEvent.selectOptions(within(add).getByLabelText('Card placement: how'), 'retire');
    await userEvent.click(within(add).getByRole('button', { name: 'Place' }));
    const display = await within(drawer).findByLabelText('When it retires at Ch 4');
    await userEvent.selectOptions(display, 'resolved');
    await waitFor(async () => expect((await card()).find((b) => b.kind === 'retire')).toMatchObject({ retire_display: 'resolved', audience: 'reader' }));
    await userEvent.click(within(drawer).getByRole('button', { name: 'Remove Retire at Ch 4' }));
    await waitFor(async () => expect((await card()).some((b) => b.kind === 'retire')).toBe(false));
  });

  it('adds a fact placement and changes who sees it', async () => {
    const drawer = await openDrawerFromPlanner();
    await userEvent.click(await within(drawer).findByRole('button', { name: /Written by Victor Sr\./, expanded: false }));
    const group = await within(drawer).findByRole('group', { name: /Placement of fact/ });
    const add = within(group).getByRole('form', { name: /Add to Placement of fact/ });
    await userEvent.selectOptions(within(add).getByLabelText(/: where$/), within(add).getByRole('option', { name: /Ch 4/ }));
    await userEvent.selectOptions(within(add).getByLabelText(/: how$/), 'resolve');
    await userEvent.click(within(add).getByRole('button', { name: 'Place' }));
    const who = await within(drawer).findByLabelText('Who sees it: Resolve at Ch 4');
    await userEvent.selectOptions(who, 'protagonist');
    await waitFor(async () => {
      const row = (await opened.query("SELECT audience FROM beats WHERE target_type = 'fact' AND kind = 'resolve'"))[0] as { audience: string } | undefined;
      expect(row?.audience).toBe('protagonist');
    });
  });
});


describe('card drawer reference notes', () => {
  it('adds, edits and removes sections, saved with Save notes', async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Open Note' }));
    const drawer = await screen.findByLabelText('Card drawer');
    const notes = await within(drawer).findByRole('region', { name: 'Reference notes' });
    const save = within(notes).getByRole('button', { name: 'Save notes' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.click(within(notes).getByRole('button', { name: 'Add section' }));
    await userEvent.type(within(notes).getByLabelText('Section 1 title'), 'Family history');
    await userEvent.type(within(notes).getByLabelText('Section 1 text'), 'An old Philadelphia family.');
    await userEvent.click(within(notes).getByRole('button', { name: 'Save notes' }));
    const read = async () => ((await opened.query('SELECT sections FROM cards WHERE id = $1', [noteId]))[0] as { sections: unknown }).sections;
    await waitFor(async () => expect(await read()).toEqual([{ title: 'Family history', body: 'An old Philadelphia family.' }]));

    const again = await within(drawer).findByRole('region', { name: 'Reference notes' });
    await userEvent.click(within(again).getByRole('button', { name: 'Remove section 1' }));
    await userEvent.click(within(again).getByRole('button', { name: 'Save notes' }));
    await waitFor(async () => expect(await read()).toEqual([]));
  });
});
