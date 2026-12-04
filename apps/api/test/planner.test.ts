import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Beat, type Card, type OpenedDb, type PlannerData, type ProjectTree } from '@murderboard/core';
import { createApp } from '../src/app';

let opened: OpenedDb;
let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  opened = await openDb(':memory:');
  app = createApp(opened.db);
});
afterEach(() => opened.close());

async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as T };
}

async function setup() {
  const tree = (await call<ProjectTree>('POST', '/api/projects', { title: 'M' })).body;
  const pid = tree.project.id;
  const act = tree.structure[0]!.node;
  const ch1 = (await call<{ node: { id: string } }>('POST', `/api/projects/${pid}/nodes`, { parentId: act.id, kind: 'chapter', title: 'Ch 1' })).body.node;
  const ch2 = (await call<{ node: { id: string } }>('POST', `/api/projects/${pid}/nodes`, { parentId: act.id, kind: 'chapter', title: 'Ch 2' })).body.node;
  const card = (await call<{ card: Card }>('POST', `/api/projects/${pid}/cards`, { type: 'victim', name: 'Della' })).body.card;
  return { pid, act, ch1, ch2, card };
}

describe('planner api', () => {
  it('moves a beat between chapters and reports it in needs-attention', async () => {
    const { pid, ch1, ch2, card } = await setup();
    const intro = (await call<{ beat: Beat }>('POST', '/api/beats', { targetType: 'card', targetId: card.id, nodeId: ch2.id, kind: 'introduce' })).body.beat;
    await call('POST', '/api/beats', { targetType: 'card', targetId: card.id, nodeId: ch1.id, kind: 'surface' });

    let planner = (await call<PlannerData>('GET', `/api/projects/${pid}/planner`)).body;
    expect(planner.attention.map((a) => a.rule)).toEqual(['beat_before_card_introduced']);
    expect(planner.columns.map((c) => c.node.title)).toEqual(['Act 1', 'Ch 1', 'Ch 2', 'Act 2', 'Act 3']);

    const moved = await call<{ beat: Beat; warnings: string[] }>('POST', `/api/beats/${intro.id}/move`, { nodeId: ch1.id });
    expect(moved.status).toBe(200);
    expect(moved.body.beat.nodeId).toBe(ch1.id);

    planner = (await call<PlannerData>('GET', `/api/projects/${pid}/planner`)).body;
    expect(planner.attention).toEqual([]);
  });

  it('promotes a fact to its own finding card, asking first when readers have seen it', async () => {
    const { pid, ch1, card } = await setup();
    const fact = (await call<{ fact: { id: string } }>('POST', `/api/cards/${card.id}/facts`, { surfaceText: 'Was using again' })).body.fact;
    await call('POST', '/api/beats', { targetType: 'fact', targetId: fact.id, nodeId: ch1.id, kind: 'surface', status: 'published' });
    const refused = await call<{ code: string }>('POST', `/api/facts/${fact.id}/promote`, {});
    expect(refused.status).toBe(409);
    const ok = await call<{ card: Card; connection: { toCardId: string } }>('POST', `/api/facts/${fact.id}/promote?confirmPublished=true`, {});
    expect(ok.status).toBe(201);
    expect(ok.body.card).toMatchObject({ type: 'finding', name: 'Was using again' });
    expect(ok.body.connection.toCardId).toBe(card.id);
    const planner = (await call<PlannerData>('GET', `/api/projects/${pid}/planner`)).body;
    expect(planner.cards.find((c) => c.card.id === ok.body.card.id)!.facts.map((x) => x.id)).toEqual([fact.id]);
    expect((await call('POST', '/api/facts/nope/promote', {})).status).toBe(404);
  });

  it('returns 409 for a published beat until confirmed', async () => {
    const { ch1, ch2, card } = await setup();
    const beat = (await call<{ beat: Beat }>('POST', '/api/beats', { targetType: 'card', targetId: card.id, nodeId: ch1.id, kind: 'introduce', status: 'published' })).body.beat;
    const refused = await call<{ code: string }>('POST', `/api/beats/${beat.id}/move`, { nodeId: ch2.id });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('confirmation_required');
    const ok = await call<{ warnings: string[] }>('POST', `/api/beats/${beat.id}/move`, { nodeId: ch2.id, confirmPublished: true });
    expect(ok.status).toBe(200);
    expect(ok.body.warnings[0]).toMatch(/published/);
  });

  it('maps validation and missing things to 400 and 404', async () => {
    const { pid, card } = await setup();
    expect((await call('POST', `/api/projects/${pid}/cards`, { type: 'dragon', name: 'x' })).status).toBe(400);
    expect((await call('POST', `/api/projects/${pid}/cards`, [])).status).toBe(400);
    expect((await call('GET', '/api/projects/nope/planner')).status).toBe(404);
    expect((await call('PATCH', '/api/cards/nope', { name: 'x' })).status).toBe(404);
    expect((await call('POST', '/api/nodes/nope/reorder', { direction: 'sideways' })).status).toBe(400);
    expect((await call('POST', '/api/beats', { targetType: 'card', targetId: card.id, nodeId: 'nope', kind: 'introduce' })).status).toBe(404);
  });

  it('edits cards and facts, reorders and deletes structure', async () => {
    const { pid, act, ch1, card } = await setup();
    expect((await call<{ card: Card }>('PATCH', `/api/cards/${card.id}`, { name: 'Della D.' })).body.card.name).toBe('Della D.');
    const fact = (await call<{ fact: { id: string } }>('POST', `/api/cards/${card.id}/facts`, { surfaceText: 'Found at dawn', tag: 'true' })).body.fact;
    expect((await call('PATCH', `/api/facts/${fact.id}`, { trueText: 'Moved after death' })).status).toBe(200);
    expect((await call('POST', `/api/nodes/${ch1.id}/reorder`, { direction: 'later' })).status).toBe(200);
    await call('POST', '/api/beats', { targetType: 'fact', targetId: fact.id, nodeId: ch1.id, kind: 'plant' });
    expect((await call<{ movedBeats: number }>('DELETE', `/api/nodes/${ch1.id}`)).body.movedBeats).toBe(1);
    const planner = (await call<PlannerData>('GET', `/api/projects/${pid}/planner`)).body;
    expect(planner.beats[0]!.nodeId).toBe(act.id);
    expect((await call('DELETE', `/api/facts/${fact.id}`)).status).toBe(200);
    expect((await call('DELETE', `/api/cards/${card.id}`)).status).toBe(200);
  });
});
