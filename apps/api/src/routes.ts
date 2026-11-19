import type { Context, Hono } from 'hono';
import {
  ConfirmationRequiredError,
  NotFoundError,
  ValidationError,
  addNode,
  buildBriefing,
  buildInteractiveBoard,
  getSnapshot,
  writeInteractiveBoard,
  listSnapshots,
  publishChapter,
  renderBoardPng,
  renderBoardSvg,
  buildExport,
  clearSuspicion,
  createTimelineEvent,
  deleteTimelineEvent,
  listTimeline,
  moveTimelineEvent,
  setSuspicion,
  updateTimelineEvent,
  writeExport,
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

export interface RouteOptions {
  /** Where "write files" puts the generated bible. */
  outputDir?: string;
}

export function registerPlannerRoutes(app: Hono, db: Db, options: RouteOptions = {}) {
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
  // Suspicion, set by hand per chapter or scene
  app.put('/api/cards/:id/suspicion', async (c) => {
    const b = await readBody(c);
    return c.json({ ok: true, suspicion: setSuspicion(db, { cardId: c.req.param('id'), nodeId: b.nodeId as string, level: b.level as never, ...(typeof b.note === 'string' ? { note: b.note } : {}) }) });
  });
  app.delete('/api/cards/:id/suspicion/:nodeId', (c) => {
    clearSuspicion(db, { cardId: c.req.param('id'), nodeId: c.req.param('nodeId') });
    return c.json({ ok: true });
  });

  // Timeline of what really happened vs what is public
  app.get('/api/projects/:id/timeline', (c) => c.json({ events: listTimeline(db, c.req.param('id')) }));
  app.post('/api/projects/:id/timeline', async (c) => {
    const b = await readBody(c);
    return c.json({ entry: createTimelineEvent(db, c.req.param('id'), b as never) }, 201);
  });
  app.patch('/api/timeline/:id', async (c) => c.json({ entry: updateTimelineEvent(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.post('/api/timeline/:id/move', async (c) => {
    const b = await readBody(c);
    if (b.direction !== 'earlier' && b.direction !== 'later') throw new ValidationError('"direction" must be "earlier" or "later".');
    moveTimelineEvent(db, c.req.param('id'), b.direction);
    return c.json({ ok: true });
  });
  app.delete('/api/timeline/:id', (c) => {
    deleteTimelineEvent(db, c.req.param('id'));
    return c.json({ ok: true });
  });

  // Exports
  app.get('/api/projects/:id/briefing/:nodeId', (c) => c.json({ markdown: buildBriefing(db, c.req.param('id'), c.req.param('nodeId')) }));
  app.get('/api/projects/:id/export', (c) => {
    const files = buildExport(db, c.req.param('id'));
    return c.json({ outputDir: options.outputDir ?? null, files: files.map((f) => ({ path: f.path, bytes: Buffer.byteLength(f.content) })) });
  });
  app.post('/api/projects/:id/export', (c) => {
    if (!options.outputDir) throw new ValidationError('No output folder is configured.');
    const result = writeExport(buildExport(db, c.req.param('id')), options.outputDir);
    return c.json({ outputDir: options.outputDir, ...result });
  });
  // Publishing: freeze what the reader saw, and draw it
  app.post('/api/nodes/:id/publish', (c) => {
    const { snapshot, warnings, files } = publishChapter(db, c.req.param('id'), options.outputDir ? { imageDir: options.outputDir } : {});
    // Keep the shareable interactive page in step with what is published.
    if (options.outputDir) files.push(writeInteractiveBoard(db, snapshot.projectId, snapshot.readerView.projectTitle, options.outputDir));
    return c.json({ snapshot: snapshotSummary(snapshot), warnings, files }, 201);
  });
  app.get('/api/projects/:id/snapshots', (c) => c.json({ snapshots: listSnapshots(db, c.req.param('id')).map(snapshotSummary) }));
  app.get('/api/projects/:id/interactive.html', (c) => {
    const id = c.req.param('id');
    return c.html(buildInteractiveBoard(db, id, getPlanner(db, id).project.title));
  });
  app.get('/api/snapshots/:id/board.svg', (c) => c.body(renderBoardSvg(getSnapshot(db, c.req.param('id')).readerView), 200, { 'content-type': 'image/svg+xml' }));
  app.get('/api/snapshots/:id/board.png', (c) => c.body(Buffer.from(renderBoardPng(renderBoardSvg(getSnapshot(db, c.req.param('id')).readerView))), 200, { 'content-type': 'image/png' }));
}

function snapshotSummary(s: ReturnType<typeof getSnapshot>) {
  return {
    id: s.id,
    nodeId: s.nodeId,
    takenAt: s.takenAt,
    chapterNumber: s.readerView.chapter.number,
    chapterTitle: s.readerView.chapter.title,
    cardCount: s.readerView.cards.length,
    imagePath: s.imagePath,
  };
}
