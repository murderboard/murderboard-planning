// @vitest-environment jsdom
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addNode, createBeat, createCard, createProject, openDb, type OpenedDb, type StructureNode } from '@murderboard/core';
import { createApp } from '../../api/src/app';
import { App } from '../src/App';

let opened: OpenedDb;
let ch: StructureNode[];
let theoId: string;
let out: string;

beforeEach(async () => {
  opened = await openDb(':memory:');
  out = mkdtempSync(join(tmpdir(), 'mb-web-'));
  const app = createApp(opened.db, { outputDir: out });
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  const tree = await createProject(opened.db, { title: 'Test mystery' });
  const projectId = tree.project.id;
  ch = [];
  for (const n of [1, 2, 3]) ch.push(await addNode(opened.db, { projectId, parentId: tree.structure[0]!.node.id, kind: 'chapter', title: `Ch ${n}` }));
  theoId = (await createCard(opened.db, { projectId, type: 'suspect', name: 'Theo' })).id;
  await createBeat(opened.db, { targetType: 'card', targetId: theoId, nodeId: ch[0]!.id, kind: 'introduce' });
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await opened.close();
});

const openTab = async (name: string) => {
  render(<App />);
  await userEvent.click(await screen.findByRole('tab', { name: 'More' }));
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }));
};

describe('export tab', () => {
  it('previews a chapter briefing and switches chapters', async () => {
    await openTab('Export');
    const pre = await screen.findByLabelText('Briefing text');
    await waitFor(() => expect(pre.textContent).toContain('# Chapter 1 briefing: Ch 1'));
    expect(pre.textContent).toContain('Theo');
    await userEvent.selectOptions(screen.getByLabelText('Briefing chapter'), 'Ch 3');
    await waitFor(() => expect(pre.textContent).toContain('# Chapter 3 briefing: Ch 3'));
  });

  it('writes the files when asked', async () => {
    await openTab('Export');
    const button = await screen.findByRole('button', { name: 'Write files' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(button);
    expect(await screen.findByText(/Wrote \d+ files/)).toBeTruthy();
    expect(existsSync(join(out, 'bible/characters/theo.md'))).toBe(true);
  });

  it('offers the bible as a zip download', async () => {
    await openTab('Export');
    const link = (await screen.findByRole('link', { name: 'Download zip' })) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toMatch(/^\/api\/projects\/.+\/export\.zip$/);
  });
});

describe('timeline tab', () => {
  it('adds, edits and deletes an event', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openTab('Timeline');
    expect(await screen.findByText('No events yet.')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('New event time'), 'Friday 9pm');
    await userEvent.click(screen.getByRole('button', { name: 'Add event' }));

    const form = await screen.findByRole('form', { name: 'Event: Friday 9pm' });
    await userEvent.type(within(form).getByLabelText('What really happened'), 'Taken');
    await userEvent.click(within(form).getByRole('checkbox', { name: 'Theo' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));
    await waitFor(() => expect((within(screen.getByRole('form', { name: 'Event: Friday 9pm' })).getByLabelText('What really happened') as HTMLTextAreaElement).value).toBe('Taken'));
    expect((within(screen.getByRole('form', { name: 'Event: Friday 9pm' })).getByRole('checkbox', { name: 'Theo' }) as HTMLInputElement).checked).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Delete event' }));
    expect(await screen.findByText('No events yet.')).toBeTruthy();
  });
});

describe('suspicion in the card drawer', () => {
  it('sets and clears a level at a chapter', async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Open Theo' }));
    const section = await screen.findByRole('region', { name: 'Suspicion' });
    await userEvent.selectOptions(within(section).getByLabelText('Suspicion at'), 'Ch 2');
    await userEvent.selectOptions(within(section).getByLabelText('Suspicion level'), 'Prime suspect');
    await userEvent.type(within(section).getByLabelText('Suspicion note'), 'Lied');
    await userEvent.click(within(section).getByRole('button', { name: 'Set' }));
    expect(await within(await screen.findByRole('region', { name: 'Suspicion' })).findByText(/Ch 2: Prime suspect — Lied/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Clear suspicion at Ch 2' }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Suspicion' }).textContent).toContain('No changes set.'));
  });
});

describe('publishing from the export tab', () => {
  it('publishes the chosen chapter and shows its board', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openTab('Export');
    await userEvent.click(await screen.findByRole('button', { name: 'Publish chapter' }));
    expect(await screen.findByText(/Published Ch 1/)).toBeTruthy();
    const img = await screen.findByRole('img', { name: 'Published board for Ch 1' });
    expect(img.getAttribute('src')).toMatch(/^\/api\/snapshots\/.+\/board\.svg$/);
    expect(existsSync(join(out, 'boards/01-ch-1.png'))).toBe(true);
    expect(screen.getByRole('link', { name: 'Open the interactive board' }).getAttribute('href')).toMatch(/interactive\.html$/);
  });

  it('makes, copies and revokes a share link', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openTab('Export');
    expect(screen.queryByRole('group', { name: 'Share links' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Publish chapter' }));
    const group = await screen.findByRole('group', { name: 'Share links' });

    await userEvent.type(within(group).getByLabelText('Link label'), 'Beta readers');
    await userEvent.click(within(group).getByRole('button', { name: 'Create link' }));
    const field = (await within(group).findByLabelText('Link for Beta readers')) as HTMLInputElement;
    expect(field.value).toMatch(/\/s\/[A-Za-z0-9_-]{40,}$/);

    await userEvent.click(within(group).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith(field.value);

    await userEvent.click(within(group).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(within(group).queryByLabelText('Link for Beta readers')).toBeNull());
    expect((await opened.query('SELECT COUNT(*)::int AS n FROM shares WHERE revoked_at IS NOT NULL'))[0]).toEqual({ n: 1 });
  });
});
