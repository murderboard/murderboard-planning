import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { addNode, createBeat, createCard, createFact, createProject, getCardDetail, getPlanner, listTimeline, openDb, type OpenedDb } from '@murderboard/core';
import { createServer } from '../src/tools';

let opened: OpenedDb;
let client: Client;
let pid: string;
let chapters: string[];
let actId: string;

beforeEach(async () => {
  opened = await openDb(':memory:');
  const tree = await createProject(opened.db, { title: 'The Orchard' });
  pid = tree.project.id;
  actId = tree.structure[0]!.node.id;
  chapters = [];
  for (const title of ['Ch 1', 'Ch 2']) chapters.push((await addNode(opened.db, { projectId: pid, parentId: actId, kind: 'chapter', title })).id);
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
const idIn = (text: string, after: string) => text.match(new RegExp(`${after}[^\\[]*\\[([^\\]]+)\\]`))![1]!;
const planner = () => getPlanner(opened.db, pid);

describe('saving a brainstorm through mcp', () => {
  it('creates a card with aliases, notes and facts in one call', async () => {
    const res = await call('create_card', {
      type: 'victim',
      name: 'Person A',
      aliases: ['Annie'],
      privateNotes: 'Killed by her brother.',
      facts: [{ surfaceText: 'Worked nights at the clinic' }, { surfaceText: 'Seemed happy', trueText: 'Was in debt', tag: 'misleading' }],
      notes: [{ title: 'Backstory', body: 'Grew up in the orchard.' }],
    });
    expect(res.isError).toBe(false);
    const cardId = idIn(res.text, 'Created victim card');
    const d = await getCardDetail(opened.db, cardId);
    expect(d.card).toMatchObject({ name: 'Person A', aliases: ['Annie'], privateNotes: 'Killed by her brother.', sections: [{ title: 'Backstory', body: 'Grew up in the orchard.' }] });
    expect(d.facts.map(({ fact }) => [fact.surfaceText, fact.trueText, fact.tag])).toEqual([
      ['Worked nights at the clinic', null, 'true'],
      ['Seemed happy', 'Was in debt', 'misleading'],
    ]);
    expect(res.text).toContain(`[${d.facts[1]!.fact.id}]`);
  });

  it('refuses a duplicate name or alias unless asked, and makes nothing when a fact is bad', async () => {
    await call('create_card', { type: 'victim', name: 'Person A', aliases: ['Annie'] });
    const dupe = await call('create_card', { type: 'suspect', name: ' annie ' });
    expect(dupe.isError).toBe(true);
    expect(dupe.text).toMatch(/"Person A" \(victim\) already exists/);
    expect((await call('create_card', { type: 'suspect', name: 'Annie', allowDuplicateName: true })).isError).toBe(false);

    const bad = await call('create_card', { type: 'place', name: 'Barn', facts: [{ surfaceText: '  ' }] });
    expect(bad.isError).toBe(true);
    expect((await planner()).cards.map((c) => c.card.name)).not.toContain('Barn');
  });

  it('adds and rewrites facts, and appends notes without overwriting', async () => {
    const card = await createCard(opened.db, { projectId: pid, type: 'suspect', name: 'Brother' });
    const added = await call('add_facts', { cardId: card.id, facts: [{ surfaceText: 'Has an alibi' }] });
    const factId = idIn(added.text, 'Fact: "Has an alibi"');
    await call('update_fact', { factId, trueText: 'The alibi is fake', tag: 'red_herring' });
    expect((await getCardDetail(opened.db, card.id)).facts[0]!.fact).toMatchObject({ surfaceText: 'Has an alibi', trueText: 'The alibi is fake', tag: 'red_herring' });

    expect((await call('add_card_note', { cardId: card.id, title: 'Brainstorm', body: 'Maybe he was at the bar.' })).text).toContain('Created the "Brainstorm" section');
    expect((await call('add_card_note', { cardId: card.id, title: 'brainstorm', body: 'Or the barn.' })).text).toContain('Added to the "Brainstorm" section');
    await call('add_card_note', { cardId: card.id, body: 'Plain note.' });
    expect((await getCardDetail(opened.db, card.id)).card.sections).toEqual([
      { title: 'Brainstorm', body: 'Maybe he was at the bar.\n\nOr the barn.' },
      { title: 'Notes', body: 'Plain note.' },
    ]);

    await call('update_card', { cardId: card.id, culprit: true, aliases: ['Bro'] });
    expect((await getCardDetail(opened.db, card.id)).card).toMatchObject({ culprit: true, aliases: ['Bro'], name: 'Brother' });
  });

  it('promotes a fact, connects cards and places beats', async () => {
    const victim = await createCard(opened.db, { projectId: pid, type: 'victim', name: 'Person A' });
    const suspect = await createCard(opened.db, { projectId: pid, type: 'suspect', name: 'Brother' });
    const fact = await createFact(opened.db, { cardId: victim.id, surfaceText: 'Struggled with addiction' });

    const placed = await call('place_beat', { targetType: 'fact', targetId: fact.id, nodeId: chapters[1], kind: 'surface', audience: 'both' });
    expect(placed.text).toContain('Placed surface "Struggled with addiction" for the both');

    const promoted = await call('promote_fact', { factId: fact.id });
    expect(promoted.text).toMatch(/Made "Struggled with addiction" \(finding\) .* from a fact on "Person A"/);
    const findingId = idIn(promoted.text, 'Made "Struggled with addiction"');

    const linked = await call('connect_cards', { fromCardId: suspect.id, toCardId: findingId, type: 'implicates', label: 'Supplied her', revealNodeId: chapters[1] });
    expect(linked.text).toContain('"Brother" → "Struggled with addiction" (implicates: Supplied her)');
    expect((await getCardDetail(opened.db, suspect.id)).connections).toEqual([expect.objectContaining({ otherCardId: findingId, revealedAt: chapters[1] })]);

    await call('place_beat', { targetType: 'card', targetId: suspect.id, nodeId: chapters[0], kind: 'introduce' });
    expect((await planner()).beats.filter((b) => b.targetId === suspect.id)).toEqual([expect.objectContaining({ kind: 'introduce', nodeId: chapters[0], audience: 'reader' })]);
  });

  it('adds structure and timeline events', async () => {
    const ch = await call('add_structure_node', { kind: 'chapter', title: 'Ch 3', parentId: actId, summary: 'The funeral' });
    const chId = idIn(ch.text, 'Added chapter "Ch 3"');
    expect((await planner()).columns.find((c) => c.node.id === chId)!.node).toMatchObject({ title: 'Ch 3', summary: 'The funeral' });
    expect((await call('add_structure_node', { kind: 'scene', title: 'Orphan' })).isError).toBe(true);

    const card = await createCard(opened.db, { projectId: pid, type: 'victim', name: 'Person A' });
    await call('add_timeline_event', { whenLabel: 'The night before', publicVersion: 'Went to bed', trueVersion: 'Met the dealer', cardIds: [card.id] });
    expect(await listTimeline(opened.db, pid)).toEqual([expect.objectContaining({ event: expect.objectContaining({ whenLabel: 'The night before', trueVersion: 'Met the dealer' }), cardIds: [card.id] })]);
  });

  it('refuses to change what readers have already seen', async () => {
    const card = await createCard(opened.db, { projectId: pid, type: 'victim', name: 'Person A' });
    const fact = await createFact(opened.db, { cardId: card.id, surfaceText: 'Seen' });
    await createBeat(opened.db, { targetType: 'fact', targetId: fact.id, nodeId: chapters[0]!, kind: 'surface', status: 'published' });
    const res = await call('promote_fact', { factId: fact.id });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/published.*ask the writer to make this change in the app/s);
    expect((await getCardDetail(opened.db, card.id)).facts).toHaveLength(1);
  });

  it('reports bad ids as tool errors', async () => {
    expect(await call('add_facts', { cardId: 'nope', facts: [{ surfaceText: 'x' }] })).toEqual({ text: 'Card not found.', isError: true });
  });
});
