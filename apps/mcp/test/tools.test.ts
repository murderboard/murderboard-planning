import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { addNode, createBeat, createCard, createFact, createProject, createTimelineEvent, openDb, updateCard, type OpenedDb } from '@murderboard/core';
import { createServer } from '../src/tools';

const READ_TOOLS = ['get_beat_plan', 'get_card', 'get_chapter_briefing', 'get_continuity_issues', 'get_outline', 'get_timeline', 'list_cards', 'list_projects', 'what_audience_knows'];
const WRITE_TOOLS = ['add_card_note', 'add_facts', 'add_structure_node', 'add_timeline_event', 'connect_cards', 'create_card', 'place_beat', 'promote_fact', 'update_card', 'update_fact'];

let opened: OpenedDb;
let client: Client;

beforeEach(async () => {
  opened = await openDb(':memory:');
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(opened.db).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  await opened.close();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { text: res.content.map((c) => c.text).join('\n'), isError: !!res.isError };
}

async function seed() {
  const db = opened.db;
  const tree = await createProject(db, { title: 'The Orchard' });
  const pid = tree.project.id;
  const act = tree.structure[0]!.node;
  const ch: string[] = [];
  for (const title of ['Ch 1', 'Ch 2', 'Ch 3']) ch.push((await addNode(db, { projectId: pid, parentId: act.id, kind: 'chapter', title })).id);
  const note = await createCard(db, { projectId: pid, type: 'evidence', name: 'Note' });
  await updateCard(db, note.id, { privateNotes: 'Planted by Jr.' });
  const fact = await createFact(db, { cardId: note.id, surfaceText: 'Sr. wrote it', trueText: 'Jr. wrote it', tag: 'misleading' });
  await createBeat(db, { targetType: 'card', targetId: note.id, nodeId: ch[0]!, kind: 'introduce', audience: 'both' });
  await createBeat(db, { targetType: 'fact', targetId: fact.id, nodeId: ch[1]!, kind: 'surface', audience: 'reader' });
  await createBeat(db, { targetType: 'fact', targetId: fact.id, nodeId: ch[2]!, kind: 'reframe' });
  await createTimelineEvent(db, pid, { whenLabel: 'Night before', publicVersion: 'Sr. writes a note', trueVersion: 'Jr. forges it', cardIds: [note.id] });
  return { pid, ch, note, fact };
}

describe('murderboard mcp', () => {
  it('marks read tools read-only and offers write tools that never delete', async () => {
    const { tools } = await client.listTools();
    const read = tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name).sort();
    expect(read).toEqual(READ_TOOLS);
    const write = tools.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name).sort();
    expect(write).toEqual(WRITE_TOOLS);
    expect(tools.some((t) => /delete|remove/.test(t.name))).toBe(false);
  });

  it('leaves the write tools out when read-only', async () => {
    const [c, s] = InMemoryTransport.createLinkedPair();
    await createServer(opened.db, { readOnly: true }).connect(s);
    const ro = new Client({ name: 'ro', version: '0' });
    await ro.connect(c);
    expect((await ro.listTools()).tools.map((t) => t.name).sort()).toEqual(READ_TOOLS);
    await ro.close();
  });

  it('defaults to the only project and lists ids in the outline', async () => {
    const { ch, note } = await seed();
    const { text } = await call('get_outline');
    expect(text).toContain('# The Orchard');
    expect(text).toContain(`Ch 2 [${ch[1]}]`);
    expect(text).toContain(`evidence: Note [${note.id}]`);
  });

  it('asks for a project id when there are several', async () => {
    await seed();
    await createProject(opened.db, { title: 'Other' });
    const res = await call('get_outline');
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/2 projects; pass projectId/);
  });

  it('keeps the answer key out of what the reader knows', async () => {
    const { ch } = await seed();
    const mid = await call('what_audience_knows', { nodeId: ch[1] });
    expect(mid.text).toContain('known: "Sr. wrote it"');
    expect(mid.text).not.toMatch(/Jr\.|misleading|Planted/);
    const end = await call('what_audience_knows', { nodeId: ch[2] });
    expect(end.text).toContain('reframed: "Jr. wrote it"');
    const first = await call('what_audience_knows', { nodeId: ch[0] });
    expect(first.text).toContain('- introduce Note (Ch 1)');
  });

  it('shows the full card, with fact ids', async () => {
    const { note, fact } = await seed();
    const { text } = await call('get_card', { cardId: note.id });
    expect(text).toContain('Planted by Jr.');
    expect(text).toContain('Really means');
    expect(text).toContain(`[${fact.id}]`);
  });

  it('lays out beats per chapter with the answer key', async () => {
    const { ch } = await seed();
    const all = await call('get_beat_plan');
    expect(all.text).toMatch(/surface \*\*Note\*\*: "Sr\. wrote it" \(really: "Jr\. wrote it"\) \[misleading\]/);
    const one = await call('get_beat_plan', { nodeId: ch[0] });
    expect(one.text).toContain('introduce **Note**');
    expect(one.text).not.toContain('surface');
  });

  it('serves briefings, the timeline, search and continuity', async () => {
    const { ch } = await seed();
    expect((await call('get_chapter_briefing', { chapterId: ch[1] })).text).toContain('Chapter 2 briefing: Ch 2');
    const tl = (await call('get_timeline')).text;
    expect(tl).toContain('**Night before**');
    expect(tl).toContain('Truly: Jr. forges it');
    expect(tl).toContain('Cards: Note');
    expect((await call('list_cards', { search: 'not' })).text).toContain('Note (evidence)');
    expect((await call('list_cards', { type: 'suspect' })).text).toBe('No cards match.');
    expect((await call('get_continuity_issues')).isError).toBe(false);
  });

  it('reports missing things as tool errors, not crashes', async () => {
    await seed();
    const res = await call('get_card', { cardId: 'nope' });
    expect(res).toEqual({ text: 'Card not found.', isError: true });
  });
});
