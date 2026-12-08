import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NotFoundError,
  ValidationError,
  buildReaderView,
  createBeat,
  createCard,
  createConnection,
  createFact,
  getBoard,
  latestSnapshots,
  listSnapshots,
  publishChapter,
  renderBoardPng,
  renderBoardSvg,
  setCardPosition,
  setSuspicion,
  updateCard,
  getPlanner,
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
  await updateCard(db(), theo.id, { privateNotes: 'SECRET-DEBT', sections: [{ title: 'Background', body: 'SECRET-SECTION text' }] });
  const fact = await createFact(db(), { cardId: note.id, surfaceText: 'Signed V. Reese', trueText: 'TRUE-VICTOR-JR', tag: 'misleading' });
  const secret = await createFact(db(), { cardId: note.id, surfaceText: 'Never planted', trueText: 'HIDDEN-PLANT' });
  const b = (type: 'card' | 'fact', id: string, i: number, kind: 'introduce' | 'surface' | 'plant' | 'retire' | 'reframe', extra: Record<string, unknown> = {}) =>
    createBeat(db(), { targetType: type, targetId: id, nodeId: f.chapters[i]!.id, kind, ...extra });
  await b('card', victim.id, 0, 'introduce', { audience: 'both' });
  await b('card', theo.id, 1, 'introduce');
  await b('card', note.id, 1, 'introduce');
  await b('fact', fact.id, 1, 'surface');
  await b('fact', secret.id, 1, 'plant');
  await b('card', theo.id, 3, 'retire', { retireDisplay: 'resolved' });
  await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'prime_suspect' });
  await createConnection(db(), { projectId: f.projectId, fromCardId: note.id, toCardId: theo.id, label: 'Same hand', revealNodeId: f.chapters[2]!.id });
  await setCardPosition(db(), { projectId: f.projectId, scopeNodeId: f.chapters[1]!.id, cardId: theo.id, x: 400, y: 120 });
  return { victim, theo, note, fact };
}

describe('reader view', () => {
  it('holds only what the reader has seen, and never the answer key', async () => {
    const { theo } = await story();
    await updateCard(db(), theo.id, { culprit: true });
    const view = await buildReaderView(db(), f.projectId, f.chapters[1]!.id);
    expect(view.chapter).toMatchObject({ number: 2, title: 'Ch 2' });
    expect(view.cards.map((c) => c.name).sort()).toEqual(['Della Ross', 'Theo Thomas', 'Torn note']);
    expect(view.cards.find((c) => c.name === 'Torn note')!.facts).toEqual([{ text: 'Signed V. Reese', phase: 'known' }]);
    expect(view.cards.find((c) => c.name === 'Theo Thomas')).toMatchObject({ x: 400, y: 120, suspicion: 'prime_suspect' });
    expect(view.connections).toEqual([]); // revealed in Ch 3
    const text = JSON.stringify(view);
    for (const secret of ['TRUE-VICTOR-JR', 'HIDDEN-PLANT', 'SECRET-DEBT', 'Never planted', 'misleading', 'privateNotes', 'trueText', 'SECRET-SECTION', 'sections', 'culprit']) expect(text).not.toContain(secret);
  });

  it('shows revealed connections and resolved cards later', async () => {
    await story();
    const view = await buildReaderView(db(), f.projectId, f.chapters[3]!.id);
    expect(view.connections.map((c) => c.label)).toEqual(['Same hand']);
    expect(view.cards.find((c) => c.name === 'Theo Thomas')!.state).toBe('resolved');
  });

  it('only describes chapters', async () => {
    await expect(() => buildReaderView(db(), f.projectId, f.acts[0]!.id)).rejects.toThrow(ValidationError);
    await expect(() => buildReaderView(db(), f.projectId, 'nope')).rejects.toThrow(NotFoundError);
  });
});

describe('rendering', () => {
  it('draws cards, labels and a resolved stamp, and escapes text', async () => {
    const { theo } = await story();
    await updateCard(db(), theo.id, { name: 'Theo <&> Thomas' });
    const svg = renderBoardSvg(await buildReaderView(db(), f.projectId, f.chapters[3]!.id));
    expect(svg).toContain('Theo &lt;&amp;&gt; Thomas');
    expect(svg).toContain('RESOLVED');
    expect(svg).toContain('Same hand');
    expect(svg).toContain('PRIME SUSPECT');
    expect(svg).not.toContain('TRUE-VICTOR-JR');
  });

  it('is deterministic and produces a real PNG, including for an empty board', async () => {
    await story();
    const svg = renderBoardSvg(await buildReaderView(db(), f.projectId, f.chapters[1]!.id));
    expect(renderBoardSvg(await buildReaderView(db(), f.projectId, f.chapters[1]!.id))).toBe(svg);
    const png = await renderBoardPng(svg);
    expect([...png.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const empty = await buildReaderView(db(), f.projectId, f.chapters[5]!.id);
    expect(renderBoardSvg({ ...empty, cards: [], connections: [] })).toContain('Nothing on the board yet.');
  });
});

describe('publishing', () => {
  it('stores a snapshot, marks the chapter and its beats published, and warns about unwritten beats', async () => {
    await story();
    const result = await publishChapter(db(), f.chapters[1]!.id);
    expect(result.snapshot.readerView.cards).toHaveLength(3);
    expect(result.snapshot.layout.find((l) => l.x === 400)).toBeTruthy();
    expect(result.warnings.join(' ')).toMatch(/Earlier chapters not marked published: Ch 1/);
    expect(result.warnings.join(' ')).toMatch(/still marked planned/);
    const planner = await getPlanner(db(), f.projectId);
    expect(planner.columns.find((c) => c.node.id === f.chapters[1]!.id)!.node.status).toBe('published');
    expect(planner.beats.filter((b) => b.nodeId === f.chapters[1]!.id).every((b) => b.status === 'published')).toBe(true);
    expect(planner.beats.filter((b) => b.nodeId === f.chapters[3]!.id).every((b) => b.status === 'planned')).toBe(true);
  });

  it('keeps the snapshot frozen when the board changes afterwards', async () => {
    const { theo } = await story();
    const first = (await publishChapter(db(), f.chapters[1]!.id)).snapshot;
    await setCardPosition(db(), { projectId: f.projectId, scopeNodeId: f.chapters[1]!.id, cardId: theo.id, x: 900, y: 900 });
    await updateCard(db(), theo.id, { name: 'Renamed' });
    expect((await getBoard(db(), f.projectId, f.chapters[1]!.id)).cards.find((c) => c.card.id === theo.id)!.x).toBe(900);
    const stored = (await listSnapshots(db(), f.projectId))[0]!;
    expect(stored.id).toBe(first.id);
    expect(stored.readerView.cards.find((c) => c.id === theo.id)).toMatchObject({ name: 'Theo Thomas', x: 400, y: 120 });
  });

  it('republishing keeps history, and latestSnapshots returns one per chapter', async () => {
    await story();
    await publishChapter(db(), f.chapters[0]!.id);
    await publishChapter(db(), f.chapters[1]!.id);
    await publishChapter(db(), f.chapters[1]!.id);
    expect(await listSnapshots(db(), f.projectId)).toHaveLength(3);
    expect((await latestSnapshots(db(), f.projectId)).map((s) => s.readerView.chapter.number)).toEqual([1, 2]);
  });

  it('writes svg, png and json when given a folder', async () => {
    await story();
    const dir = mkdtempSync(join(tmpdir(), 'mb-pub-'));
    const { files, snapshot } = await publishChapter(db(), f.chapters[1]!.id, { imageDir: dir });
    expect(files).toEqual(['boards/02-ch-2.svg', 'boards/02-ch-2.png', 'boards/02-ch-2.json']);
    for (const p of files) expect(existsSync(join(dir, p))).toBe(true);
    expect(snapshot.imagePath).toBe('boards/02-ch-2.png');
    expect(readFileSync(join(dir, files[2]!), 'utf8')).not.toContain('TRUE-VICTOR-JR');
  });

  it('rejects acts and unknown ids', async () => {
    await expect(() => publishChapter(db(), f.acts[0]!.id)).rejects.toThrow(ValidationError);
    await expect(() => publishChapter(db(), 'nope')).rejects.toThrow(NotFoundError);
  });
});
