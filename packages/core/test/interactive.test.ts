/// <reference lib="dom" />
import { JSDOM } from 'jsdom';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildInteractiveBoard,
  buildInteractiveHtml,
  createBeat,
  createCard,
  createConnection,
  createFact,
  publishChapter,
  setSuspicion,
  updateCard,
  writeInteractiveBoard,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;

async function story() {
  const victim = await createCard(db(), { projectId: f.projectId, type: 'victim', name: 'Della Ross' });
  const theo = await createCard(db(), { projectId: f.projectId, type: 'suspect', name: 'Theo Thomas' });
  const note = await createCard(db(), { projectId: f.projectId, type: 'evidence', name: 'Torn note' });
  await updateCard(db(), theo.id, { privateNotes: 'SECRET-DEBT' });
  const fact = await createFact(db(), { cardId: note.id, surfaceText: 'Signed V. Reese', trueText: 'TRUE-VICTOR-JR', tag: 'misleading' });
  const b = (type: 'card' | 'fact', id: string, i: number, kind: 'introduce' | 'surface' | 'retire' | 'reframe', extra: Record<string, unknown> = {}) =>
    createBeat(db(), { targetType: type, targetId: id, nodeId: f.chapters[i]!.id, kind, ...extra });
  await b('card', victim.id, 0, 'introduce');
  await b('card', theo.id, 1, 'introduce');
  await b('card', note.id, 1, 'introduce');
  await b('fact', fact.id, 1, 'surface');
  await b('fact', fact.id, 2, 'reframe', { readerText: 'A younger hand wrote it' });
  await b('card', theo.id, 3, 'retire', { retireDisplay: 'resolved' });
  await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'prime_suspect' });
  await createConnection(db(), { projectId: f.projectId, fromCardId: note.id, toCardId: theo.id, label: 'Same hand', revealNodeId: f.chapters[2]!.id });
  for (let i = 0; i < 4; i++) await publishChapter(db(), f.chapters[i]!.id);
}

const open = (html: string) => new JSDOM(html, { runScripts: 'dangerously' }).window;
const board = (doc: Document) => doc.getElementById('board')!.textContent ?? '';
const cards = (w: ReturnType<typeof open>) => [...w.document.querySelectorAll('.card:not(.hidden)')].map((c) => c.querySelector('h3')!.textContent);

describe('interactive board', () => {
  it('embeds only reader-facing data', async () => {
    await story();
    const html = await buildInteractiveBoard(db(), f.projectId, 'Test mystery');
    for (const secret of ['TRUE-VICTOR-JR', 'SECRET-DEBT', 'misleading', 'privateNotes', 'trueText']) expect(html).not.toContain(secret);
    expect(html).toContain('A younger hand wrote it');
  });

  it('does not let embedded text break out of the script', () => {
    const view = { version: 1 as const, projectTitle: 'x', chapter: { id: 'c', number: 1, title: '</script><img src=x onerror=alert(1)>', actTitle: null }, cards: [], connections: [] };
    const html = buildInteractiveHtml('<b>T</b>', [view]);
    expect(html).not.toContain('</script><img');
    expect(html).toContain('&lt;b&gt;T&lt;/b&gt;');
    const w = open(html);
    expect(w.document.querySelector('img')).toBeNull();
  });

  it('opens on the latest chapter and steps through the story with the slider and buttons', async () => {
    await story();
    const w = open(await buildInteractiveBoard(db(), f.projectId, 'Test mystery'));
    const doc = w.document;
    expect(doc.getElementById('chapter-label')!.textContent).toBe('Chapter 4: Ch 4');
    expect(cards(w).sort()).toEqual(['Della Ross', 'Theo Thomas', 'Torn note']);
    expect(doc.querySelector('.card.resolved .stamp')!.textContent).toBe('Resolved');
    expect(doc.querySelector('.label')!.textContent).toBe('Same hand');

    const slider = doc.getElementById('slider') as HTMLInputElement;
    slider.value = '0';
    slider.dispatchEvent(new w.Event('input'));
    expect(doc.getElementById('chapter-label')!.textContent).toBe('Chapter 1: Ch 1');
    expect(cards(w)).toEqual(['Della Ross']);
    expect((doc.getElementById('prev') as HTMLButtonElement).disabled).toBe(true);
    expect(doc.querySelector('.label')).toBeNull();

    (doc.getElementById('next') as HTMLButtonElement).click();
    expect(cards(w).sort()).toEqual(['Della Ross', 'Theo Thomas', 'Torn note']);
    expect(doc.querySelectorAll('.card.new')).toHaveLength(2);
    expect(doc.querySelector('.badge')!.textContent).toBe('Prime suspect');
    expect(board(doc)).toContain('Signed V. Reese');

    (doc.getElementById('next') as HTMLButtonElement).click();
    expect(board(doc)).toContain('A younger hand wrote it');
    expect(board(doc)).not.toContain('Signed V. Reese');
    expect(doc.querySelector('.card .fresh')).not.toBeNull();
  });

  it('opens a detail panel for a card and follows the chapter', async () => {
    await story();
    const w = open(await buildInteractiveBoard(db(), f.projectId, 'Test mystery'));
    const doc = w.document;
    const note = [...doc.querySelectorAll<HTMLButtonElement>('.card')].find((c) => c.querySelector('h3')!.textContent === 'Torn note')!;
    note.click();
    const panel = doc.getElementById('detail')!;
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain('A younger hand wrote it (reframed)');
    expect(panel.textContent).toContain('Theo Thomas: Same hand');
    (doc.getElementById('slider') as HTMLInputElement).value = '0';
    doc.getElementById('slider')!.dispatchEvent(new w.Event('input'));
    expect(panel.hidden).toBe(true);
  });

  it('shows a friendly message before anything is published, and writes the file', async () => {
    const html = await buildInteractiveBoard(db(), f.projectId, 'Test mystery');
    expect(open(html).document.getElementById('stage')!.textContent).toContain('No chapters have been published yet.');
    await story();
    const dir = mkdtempSync(join(tmpdir(), 'mb-int-'));
    expect(await writeInteractiveBoard(db(), f.projectId, 'Test mystery', dir)).toBe('board/index.html');
    expect(existsSync(join(dir, 'board/index.html'))).toBe(true);
    expect(readFileSync(join(dir, 'board/index.html'), 'utf8')).toContain('Della Ross');
  });
});
