import type { Context, Hono } from 'hono';
import {
  ConfirmationRequiredError,
  NotFoundError,
  ValidationError,
  addNode,
  clearCardPosition,
  createBeat,
  createConnection,
  deleteConnection,
  getBoard,
  getCardDetail,
  getKnown,
  setCardPosition,
  setConnectionReveal,
  updateConnection,
  createCard,
  createFact,
  deleteBeat,
  deleteCard,
  deleteFact,
  deleteNode,
  getPlanner,
  moveBeat,
  reorderNode,
  updateBeat,
  updateCard,
  updateFact,
  updateNode,
  type Db,
} from '@murderboard/core';

type Body = Record<string, unknown>;

/** Read a JSON object body, or throw a 400. */
async function readBody(c: Context): Promise<Body> {
  const body: unknown = await c.req.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ValidationError('Send a JSON object as the request body.');
  }
  return body as Body;
}

/** Deletes have no body; confirmation travels as ?confirmPublished=true. */
const confirmed = (c: Context, body?: Body) => c.req.query('confirmPublished') === 'true' || body?.confirmPublished === true;

/** Turn core errors into HTTP responses. */
export function handleError(err: unknown, c: Context) {
  if (err instanceof ValidationError) return c.json({ error: err.message }, 400);
  if (err instanceof NotFoundError) return c.json({ error: err.message }, 404);
  if (err instanceof ConfirmationRequiredError) return c.json({ error: err.message, code: 'confirmation_required' }, 409);
  console.error(err);
  return c.json({ error: 'Something went wrong.' }, 500);
}

export function registerPlannerRoutes(app: Hono, db: Db) {
  app.onError(handleError);

  app.get('/api/projects/:id/planner', (c) => c.json(getPlanner(db, c.req.param('id'))));

  // Structure
  app.post('/api/projects/:id/nodes', async (c) => {
    const b = await readBody(c);
    const node = addNode(db, {
      projectId: c.req.param('id'),
      parentId: (b.parentId as string | null | undefined) ?? null,
      kind: b.kind as never,
      title: b.title as string,
      afterId: (b.afterId as string | null | undefined) ?? null,
    });
    return c.json({ node }, 201);
  });
  app.patch('/api/nodes/:id', async (c) => c.json({ node: updateNode(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.post('/api/nodes/:id/reorder', async (c) => {
    const b = await readBody(c);
    if (b.direction !== 'earlier' && b.direction !== 'later') throw new ValidationError('"direction" must be "earlier" or "later".');
    return c.json({ node: reorderNode(db, c.req.param('id'), b.direction) });
  });
  app.delete('/api/nodes/:id', (c) => c.json(deleteNode(db, c.req.param('id'), { confirmPublished: confirmed(c) })));

  // Cards and facts
  app.post('/api/projects/:id/cards', async (c) => {
    const b = await readBody(c);
    return c.json({ card: createCard(db, { projectId: c.req.param('id'), type: b.type as never, name: b.name as string }) }, 201);
  });
  app.patch('/api/cards/:id', async (c) => c.json({ card: updateCard(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.delete('/api/cards/:id', (c) => c.json(deleteCard(db, c.req.param('id'), { confirmPublished: confirmed(c) })));

  app.post('/api/cards/:id/facts', async (c) => {
    const b = await readBody(c);
    return c.json({ fact: createFact(db, { cardId: c.req.param('id'), surfaceText: b.surfaceText as string, trueText: b.trueText as string | null | undefined, tag: b.tag as never }) }, 201);
  });
  app.patch('/api/facts/:id', async (c) => c.json({ fact: updateFact(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.delete('/api/facts/:id', (c) => c.json(deleteFact(db, c.req.param('id'), { confirmPublished: confirmed(c) })));

  // Beats
  app.post('/api/beats', async (c) => c.json({ beat: createBeat(db, (await readBody(c)) as never) }, 201));
  app.patch('/api/beats/:id', async (c) => {
    const b = await readBody(c);
    const { confirmPublished: _ignored, ...patch } = b;
    return c.json({ beat: updateBeat(db, c.req.param('id'), patch as never, { confirmPublished: confirmed(c, b) }) });
  });
  app.post('/api/beats/:id/move', async (c) => {
    const b = await readBody(c);
    if (typeof b.nodeId !== 'string') throw new ValidationError('"nodeId" is required.');
    return c.json(moveBeat(db, c.req.param('id'), { nodeId: b.nodeId, confirmPublished: confirmed(c, b) }));
  });
  app.delete('/api/beats/:id', (c) => {
    deleteBeat(db, c.req.param('id'), { confirmPublished: confirmed(c) });
    return c.json({ ok: true });
  });

  // Board, layouts and connections
  app.get('/api/projects/:id/board', (c) => {
    const scope = c.req.query('scope');
    return c.json(getBoard(db, c.req.param('id'), !scope || scope === 'overview' ? null : scope));
  });
  app.put('/api/projects/:id/layout', async (c) => {
    const b = await readBody(c);
    if (typeof b.cardId !== 'string') throw new ValidationError('"cardId" is required.');
    if (typeof b.x !== 'number' || typeof b.y !== 'number') throw new ValidationError('"x" and "y" must be numbers.');
    setCardPosition(db, { projectId: c.req.param('id'), scopeNodeId: typeof b.scopeNodeId === 'string' ? b.scopeNodeId : null, cardId: b.cardId, x: b.x, y: b.y });
    return c.json({ ok: true });
  });
  app.delete('/api/projects/:id/layout', (c) => {
    const cardId = c.req.query('cardId');
    if (!cardId) throw new ValidationError('"cardId" is required.');
    const scope = c.req.query('scope');
    clearCardPosition(db, { projectId: c.req.param('id'), scopeNodeId: !scope || scope === 'overview' ? null : scope, cardId });
    return c.json({ ok: true });
  });
  app.post('/api/projects/:id/connections', async (c) => {
    const b = await readBody(c);
    return c.json({ connection: createConnection(db, { ...(b as object), projectId: c.req.param('id') } as never) }, 201);
  });
  app.patch('/api/connections/:id', async (c) => c.json({ connection: updateConnection(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.put('/api/connections/:id/reveal', async (c) => {
    const b = await readBody(c);
    const nodeId = typeof b.nodeId === 'string' ? b.nodeId : null;
    return c.json({ beat: setConnectionReveal(db, c.req.param('id'), nodeId, { confirmPublished: confirmed(c, b) }) });
  });
  app.delete('/api/connections/:id', (c) => {
    deleteConnection(db, c.req.param('id'), { confirmPublished: confirmed(c) });
    return c.json({ ok: true });
  });

  // Known at a chapter, and the card drawer
  app.get('/api/projects/:id/known', (c) => {
    const scope = c.req.query('scope');
    const audience = c.req.query('audience') ?? 'reader';
    return c.json(getKnown(db, c.req.param('id'), !scope || scope === 'overview' ? null : scope, audience as never));
  });
  app.get('/api/cards/:id/detail', (c) => c.json(getCardDetail(db, c.req.param('id'))));
}
