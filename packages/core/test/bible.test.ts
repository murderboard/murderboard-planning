import { mkdtempSync, existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NotFoundError,
  ValidationError,
  buildBriefing,
  buildExport,
  createBeat,
  createCard,
  createConnection,
  createFact,
  createTimelineEvent,
  deleteCard,
  setSuspicion,
  slugify,
  updateCard,
  updateNode,
  writeExport,
  type BeatKind,
  type BeatTargetType,
} from '../src';
import { makeFixture, type Fixture } from './helpers';

let f: Fixture;
beforeEach(async () => {
  f = await makeFixture();
});
afterEach(() => f.opened.close());
const db = () => f.opened.db;
const place = (type: BeatTargetType, id: string, nodeId: string, kind: BeatKind, extra: Record<string, unknown> = {}) =>
  createBeat(db(), { targetType: type, targetId: id, nodeId, kind, ...extra });

/** A small mystery: victim Ch1, a misleading note surfacing Ch2 and reframed Ch4, a suspect, a red herring that retires. */
async function story() {
  const victim = await createCard(db(), { projectId: f.projectId, type: 'victim', name: 'Della Ross' });
  const theo = await createCard(db(), { projectId: f.projectId, type: 'suspect', name: 'Theo Thomas' });
  const note = await createCard(db(), { projectId: f.projectId, type: 'evidence', name: 'Torn note' });
  await updateCard(db(), theo.id, { aliases: ['the student'], privateNotes: 'He is innocent but hiding a debt' });
  const fact = await createFact(db(), { cardId: note.id, surfaceText: 'Signed V. Reese', trueText: 'Signed by Victor Jr., not Sr.', tag: 'misleading' });
  await place('card', victim.id, f.chapters[0]!.id, 'introduce', { audience: 'both' });
  await place('card', theo.id, f.chapters[1]!.id, 'introduce');
  await place('card', note.id, f.chapters[1]!.id, 'introduce');
  await place('fact', fact.id, f.chapters[1]!.id, 'surface', { note: 'Keep the signature half hidden' });
  await place('fact', fact.id, f.chapters[3]!.id, 'reframe', { readerText: 'The loops of the J are younger than Sr.' });
  await place('card', theo.id, f.chapters[4]!.id, 'retire', { retireDisplay: 'resolved' });
  await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[1]!.id, level: 'suspected', note: 'Lied about the alibi' });
  await setSuspicion(db(), { cardId: theo.id, nodeId: f.chapters[4]!.id, level: 'cleared' });
  await createConnection(db(), { projectId: f.projectId, fromCardId: note.id, toCardId: theo.id, label: 'Same hand', revealNodeId: f.chapters[3]!.id, readerShouldInfer: true });
  await createTimelineEvent(db(), f.projectId, { whenLabel: 'Friday 9pm', publicVersion: 'Della left alone', trueVersion: 'Della was taken', cardIds: [victim.id] });
  await updateNode(db(), f.chapters[3]!.id, { summary: 'The handwriting turns', turn: 'Sr. is not the writer', hook: 'Who is Jr.?', status: 'drafting' });
  return { victim, theo, note, fact };
}

describe('chapter briefing', () => {
  it('lists what the reader knows going in, what the chapter must do, and keeps the answer key labelled', async () => {
    await story();
    const md = await buildBriefing(db(), f.projectId, f.chapters[3]!.id);
    expect(md).toContain('# Chapter 4 briefing: Ch 4');
    expect(md).toContain('Act: Act 2 · Status: drafting');
    expect(md).toContain('**Turn:** Sr. is not the writer');

    const going = md.slice(md.indexOf('## The reader knows going in'), md.indexOf('## The protagonist knows going in'));
    expect(going).toContain('**Della Ross** (victim)');
    expect(going).toContain('Signed V. Reese _(known, since Ch 2)_');
    expect(going).not.toContain('Victor Jr.');
    expect(going).not.toContain('younger than Sr.');

    const must = md.slice(md.indexOf('## This chapter must'), md.indexOf('## Connections revealed here'));
    expect(must).toContain('### Reframe');
    expect(must).toContain('**Torn note:** The loops of the J are younger than Sr. _(reader, planned)_');
    expect(must).not.toContain('### Introduce');

    expect(md).toContain('## Connections revealed here');
    expect(md).toContain('Torn note → Theo Thomas: Same hand _(the reader should work this out; do not spell it out)_');
  });

  it('flags the true reading as answer key when a fact is planted or surfaced', async () => {
    await story();
    const md = await buildBriefing(db(), f.projectId, f.chapters[1]!.id);
    expect(md).toContain('### Surface');
    expect(md).toContain('Answer key, do not state in prose: really Signed by Victor Jr., not Sr. (misleading)');
    expect(md).toContain('Note: Keep the signature half hidden');
    expect(md.slice(md.indexOf('## The reader knows going in'), md.indexOf('## The protagonist'))).toContain('**Della Ross** (victim)');
  });

  it('reports suspicion with changes, the opening chapter\'s empty "going in", and guardrails', async () => {
    await story();
    const first = await buildBriefing(db(), f.projectId, f.chapters[0]!.id);
    expect(first).toContain('Nothing yet. The reader has not met anything before this chapter.');
    const ch2 = await buildBriefing(db(), f.projectId, f.chapters[1]!.id);
    expect(ch2).toContain('**Theo Thomas:** suspected (was unsuspected) — Lied about the alibi');
    const ch4 = await buildBriefing(db(), f.projectId, f.chapters[3]!.id);
    expect(ch4).toContain('**Theo Thomas:** suspected — Lied about the alibi');
    expect(ch4).not.toContain('(was');
    const ch5 = await buildBriefing(db(), f.projectId, f.chapters[4]!.id);
    expect(ch5).toContain('**Theo Thomas:** cleared (was suspected)');
    expect(ch5).toContain('stays on the board marked resolved');
    expect(ch5).toContain('Theo Thomas: also called the student.');
    expect(ch5).toContain('Theo Thomas (private): He is innocent but hiding a debt');
  });

  it('tells the writer to avoid superseded cards and lists open warnings for the chapter', async () => {
    const { note } = await story();
    const old = await createCard(db(), { projectId: f.projectId, type: 'suspect', name: 'Victor Reese' });
    await updateCard(db(), old.id, { canonStatus: 'superseded', privateNotes: 'Use Victor Reese Jr. now' });
    const stray = await createFact(db(), { cardId: note.id, surfaceText: 'Smells of smoke' });
    await place('fact', stray.id, f.chapters[1]!.id, 'resolve');
    const md = await buildBriefing(db(), f.projectId, f.chapters[1]!.id);
    expect(md).toContain('**Do not use Victor Reese.** It has been superseded. Use Victor Reese Jr. now');
    expect(md).toMatch(/## Open warnings\n\n- .*Smells of smoke.*never introduced, planted or surfaced/);
  });

  it('lists beats still placed at the act', async () => {
    const { note } = await story();
    await place('card', note.id, f.acts[0]!.id, 'surface', { note: 'Somewhere in Act 1' });
    expect(await buildBriefing(db(), f.projectId, f.chapters[2]!.id)).toContain('## Still unplaced within Act 1');
  });

  it('rejects an unknown chapter and non-chapters', async () => {
    await expect(() => buildBriefing(db(), f.projectId, 'nope')).rejects.toThrow(NotFoundError);
    await expect(() => buildBriefing(db(), f.projectId, f.acts[0]!.id)).rejects.toThrow(NotFoundError);
  });
});

describe('full export', () => {
  it('produces project.json, card pages, briefings, timeline and answer key with stable paths', async () => {
    await story();
    const files = await buildExport(db(), f.projectId);
    const paths = files.map((x) => x.path);
    expect(paths).toEqual(expect.arrayContaining([
      'project.json',
      'bible/characters/della-ross.md',
      'bible/characters/theo-thomas.md',
      'bible/evidence/torn-note.md',
      'bible/chapters/01-ch-1.md',
      'bible/chapters/04-ch-4.md',
      'bible/chapters/06-ch-6.md',
      'bible/timeline.md',
      'bible/answer-key.md',
    ]));
    expect(paths.filter((p) => p.startsWith('bible/chapters/'))).toHaveLength(6);

    const get = (p: string) => files.find((x) => x.path === p)!.content;
    expect(get('bible/evidence/torn-note.md')).toContain('Really means: Signed by Victor Jr., not Sr. (misleading)');
    expect(get('bible/evidence/torn-note.md')).toContain('Ch 4: reframe');
    expect(get('bible/characters/theo-thomas.md')).toContain('Ch 5: cleared');
    expect(get('bible/timeline.md')).toContain('What really happened: Della was taken');
    expect(get('bible/answer-key.md')).toContain('**misleading** Reader sees "Signed V. Reese"; really Signed by Victor Jr., not Sr.. Revealed at Ch 4.');

    const json = JSON.parse(get('project.json'));
    expect(json).toMatchObject({ format: 'murderboard-project', version: 1 });
    expect(json.cards).toHaveLength(3);
    expect(json.beats.length).toBeGreaterThan(5);
    expect(json.timeline[0].cardIds).toHaveLength(1);
  });

  it('is deterministic between runs', async () => {
    await story();
    expect(await buildExport(db(), f.projectId)).toEqual(await buildExport(db(), f.projectId));
  });

  it('gives cards with the same name different files', async () => {
    await f.card('Ring', 'evidence');
    await f.card('Ring', 'evidence');
    const paths = (await buildExport(db(), f.projectId)).map((x) => x.path).filter((p) => p.startsWith('bible/evidence/'));
    expect(paths.sort()).toEqual(['bible/evidence/ring-2.md', 'bible/evidence/ring.md']);
  });

  it('slugifies names', () => {
    expect(slugify('Dr. Zoë O\'Neil!')).toBe('dr-zoe-o-neil');
    expect(slugify('???')).toBe('untitled');
  });
});

describe('writeExport', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'mb-export-'));

  it('writes files, skips unchanged ones, and removes only files it generated earlier', async () => {
    const { theo } = await story();
    const out = dir();
    const first = await writeExport(await buildExport(db(), f.projectId), out);
    expect(first.written).toContain('bible/characters/theo-thomas.md');
    expect(existsSync(join(out, 'project.json'))).toBe(true);

    writeFileSync(join(out, 'my-own-notes.md'), 'mine');
    const second = await writeExport(await buildExport(db(), f.projectId), out);
    expect(second.written).toEqual([]);
    expect(second.unchanged.length).toBe(first.written.length);

    await deleteCard(db(), theo.id);
    const third = await writeExport(await buildExport(db(), f.projectId), out);
    expect(third.removed).toContain('bible/characters/theo-thomas.md');
    expect(existsSync(join(out, 'bible/characters/theo-thomas.md'))).toBe(false);
    expect(readFileSync(join(out, 'my-own-notes.md'), 'utf8')).toBe('mine');
    expect(readdirSync(join(out, 'bible'))).toContain('chapters');
  });

  it('rewrites a file that was edited by hand', async () => {
    await story();
    const out = dir();
    await writeExport(await buildExport(db(), f.projectId), out);
    writeFileSync(join(out, 'bible/timeline.md'), 'tampered');
    expect((await writeExport(await buildExport(db(), f.projectId), out)).written).toEqual(['bible/timeline.md']);
  });

  it('refuses paths that escape the folder', async () => {
    await expect(writeExport([{ path: '../evil.md', content: 'x' }], dir())).rejects.toThrow(ValidationError);
    await expect(writeExport([{ path: '/etc/evil.md', content: 'x' }], dir())).rejects.toThrow(ValidationError);
  });
});

describe('card sections', () => {
  it('are validated, cleaned and appear on the card page but not in the answer key', async () => {
    const { theo } = await story();
    await updateCard(db(), theo.id, { sections: [{ title: ' Family history ', body: ' Old money. ' }, { title: '', body: 'Loose text' }, { title: 'Empty', body: '   ' }] });
    await expect(() => updateCard(db(), theo.id, { sections: 'nope' as never })).rejects.toThrow(ValidationError);
    await expect(() => updateCard(db(), theo.id, { sections: Array.from({ length: 21 }, (_, i) => ({ title: `T${i}`, body: 'x' })) })).rejects.toThrow(ValidationError);
    const files = await buildExport(db(), f.projectId);
    const page = files.find((x) => x.path === 'bible/characters/theo-thomas.md')!.content;
    expect(page).toContain('## Family history\n\nOld money.');
    expect(page).toContain('## Notes\n\nLoose text');
    expect(page).not.toContain('## Empty');
    expect(files.find((x) => x.path === 'bible/answer-key.md')!.content).not.toContain('Old money');
  });
});

describe('culprit', () => {
  it('is validated, listed first in the answer key and marked on the card page', async () => {
    const { theo } = await story();
    await expect(() => updateCard(db(), theo.id, { culprit: 'yes' as never })).rejects.toThrow(ValidationError);
    let files = await buildExport(db(), f.projectId);
    expect(files.find((x) => x.path === 'bible/answer-key.md')!.content).toContain('## The culprit\n\n_Not set yet.');
    await updateCard(db(), theo.id, { culprit: true });
    files = await buildExport(db(), f.projectId);
    const key = files.find((x) => x.path === 'bible/answer-key.md')!.content;
    expect(key).toContain('## The culprit\n\n- **Theo Thomas** (suspect)');
    expect(key.indexOf('## The culprit')).toBeLessThan(key.indexOf('## Theo Thomas'));
    expect(files.find((x) => x.path === 'bible/characters/theo-thomas.md')!.content).toContain('suspect · **culprit** · canon: current');
    await updateCard(db(), theo.id, { culprit: false });
    expect((await buildExport(db(), f.projectId)).find((x) => x.path === 'bible/answer-key.md')!.content).toContain('_Not set yet.');
  });
});
