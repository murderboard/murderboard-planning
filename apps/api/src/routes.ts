import { zipSync, strToU8 } from 'fflate';
import type { Context, Hono } from 'hono';
import { DEFAULT_IMPORT_MODEL, mapLimit, type NoteParser } from './importer';
import {
  ConfirmationRequiredError,
  NotFoundError,
  ValidationError,
  addNode,
  applyImport,
  buildBriefing,
  buildProjectJson,
  findMatches,
  normalizeProposal,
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
  promoteFact,
  deleteNode,
  nodeDeletionImpact,
  getPlanner,
  moveBeat,
  moveNode,
  reorderNode,
  updateBeat,
  updateCard,
  updateFact,
  updateNode,
  type Db,
  contentTypeFor,
  createShare,
  findShare,
  listShares,
  revokeShare,
  localStore,
  slugify,
  snapshotImageFiles,
  latestSnapshots,
  type FileStore,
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

const MAX_IMPORT_FILES = 40;
const MAX_IMPORT_CHARS = 60_000;

export interface RouteOptions {
  /** Where "write files" puts the generated bible, boards and interactive page. */
  store?: FileStore;
  /** Shortcut for a local folder store. */
  outputDir?: string;
  /** Reads a note and proposes cards. Absent when no API key is configured. */
  parseNote?: NoteParser;
  importModel?: string;
}

export function registerPlannerRoutes(app: Hono, db: Db, options: RouteOptions = {}) {
  const store = options.store ?? (options.outputDir ? localStore(options.outputDir) : undefined);
  app.onError(handleError);

  app.get('/api/projects/:id/planner', async (c) => c.json(await getPlanner(db, c.req.param('id'))));

  // Structure
  app.post('/api/projects/:id/nodes', async (c) => {
    const b = await readBody(c);
    const node = await addNode(db, {
          projectId: c.req.param('id'),
          parentId: (b.parentId as string | null | undefined) ?? null,
          kind: b.kind as never,
          title: b.title as string,
          afterId: (b.afterId as string | null | undefined) ?? null,
        });
    return c.json({ node }, 201);
  });
  app.patch('/api/nodes/:id', async (c) => c.json({ node: await updateNode(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.post('/api/nodes/:id/move', async (c) => {
    const b = await readBody(c);
    if (b.parentId !== null && typeof b.parentId !== 'string') throw new ValidationError('"parentId" must be an id, or null for an act.');
    if (b.beforeId !== undefined && b.beforeId !== null && typeof b.beforeId !== 'string') throw new ValidationError('"beforeId" must be an id or null.');
    return c.json({ node: await moveNode(db, c.req.param('id'), { parentId: b.parentId, beforeId: (b.beforeId as string | null | undefined) ?? null, confirmPublished: confirmed(c, b) }) });
  });
  app.post('/api/nodes/:id/reorder', async (c) => {
    const b = await readBody(c);
    if (b.direction !== 'earlier' && b.direction !== 'later') throw new ValidationError('"direction" must be "earlier" or "later".');
    return c.json({ node: await reorderNode(db, c.req.param('id'), b.direction) });
  });
  app.get('/api/nodes/:id/deletion-impact', async (c) => c.json({ impact: await nodeDeletionImpact(db, c.req.param('id')) }));
  app.delete('/api/nodes/:id', async (c) => c.json(await deleteNode(db, c.req.param('id'), { confirmPublished: confirmed(c) })));

  // Cards and facts
  app.post('/api/projects/:id/cards', async (c) => {
    const b = await readBody(c);
    return c.json({ card: await createCard(db, { projectId: c.req.param('id'), type: b.type as never, name: b.name as string }) }, 201);
  });
  app.patch('/api/cards/:id', async (c) => c.json({ card: await updateCard(db, c.req.param('id'), (await readBody(c)) as never, { confirmPublished: confirmed(c) }) }));
  app.delete('/api/cards/:id', async (c) => c.json(await deleteCard(db, c.req.param('id'), { confirmPublished: confirmed(c) })));

  app.post('/api/cards/:id/facts', async (c) => {
    const b = await readBody(c);
    return c.json({ fact: await createFact(db, { cardId: c.req.param('id'), surfaceText: b.surfaceText as string, trueText: b.trueText as string | null | undefined, tag: b.tag as never }) }, 201);
  });
  app.patch('/api/facts/:id', async (c) => c.json({ fact: await updateFact(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.delete('/api/facts/:id', async (c) => c.json(await deleteFact(db, c.req.param('id'), { confirmPublished: confirmed(c) })));
  app.post('/api/facts/:id/promote', async (c) => {
    const b = await readBody(c);
    const name = typeof b.name === 'string' ? b.name : undefined;
    return c.json(await promoteFact(db, c.req.param('id'), { name, type: b.type as never, confirmPublished: confirmed(c, b) }), 201);
  });

  // Beats
  app.post('/api/beats', async (c) => c.json({ beat: await createBeat(db, (await readBody(c)) as never) }, 201));
  app.patch('/api/beats/:id', async (c) => {
    const b = await readBody(c);
    const { confirmPublished: _ignored, ...patch } = b;
    return c.json({ beat: await updateBeat(db, c.req.param('id'), patch as never, { confirmPublished: confirmed(c, b) }) });
  });
  app.post('/api/beats/:id/move', async (c) => {
    const b = await readBody(c);
    if (typeof b.nodeId !== 'string') throw new ValidationError('"nodeId" is required.');
    return c.json(await moveBeat(db, c.req.param('id'), { nodeId: b.nodeId, confirmPublished: confirmed(c, b) }));
  });
  app.delete('/api/beats/:id', async (c) => {
    await deleteBeat(db, c.req.param('id'), { confirmPublished: confirmed(c) });
    return c.json({ ok: true });
  });

  // Board, layouts and connections
  app.get('/api/projects/:id/board', async (c) => {
    const scope = c.req.query('scope');
    return c.json(await getBoard(db, c.req.param('id'), !scope || scope === 'overview' ? null : scope));
  });
  app.put('/api/projects/:id/layout', async (c) => {
    const b = await readBody(c);
    if (typeof b.cardId !== 'string') throw new ValidationError('"cardId" is required.');
    if (typeof b.x !== 'number' || typeof b.y !== 'number') throw new ValidationError('"x" and "y" must be numbers.');
    await setCardPosition(db, { projectId: c.req.param('id'), scopeNodeId: typeof b.scopeNodeId === 'string' ? b.scopeNodeId : null, cardId: b.cardId, x: b.x, y: b.y });
    return c.json({ ok: true });
  });
  app.delete('/api/projects/:id/layout', async (c) => {
    const cardId = c.req.query('cardId');
    if (!cardId) throw new ValidationError('"cardId" is required.');
    const scope = c.req.query('scope');
    await clearCardPosition(db, { projectId: c.req.param('id'), scopeNodeId: !scope || scope === 'overview' ? null : scope, cardId });
    return c.json({ ok: true });
  });
  app.post('/api/projects/:id/connections', async (c) => {
    const b = await readBody(c);
    return c.json({ connection: await createConnection(db, { ...(b as object), projectId: c.req.param('id') } as never) }, 201);
  });
  app.patch('/api/connections/:id', async (c) => c.json({ connection: await updateConnection(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.put('/api/connections/:id/reveal', async (c) => {
    const b = await readBody(c);
    const nodeId = typeof b.nodeId === 'string' ? b.nodeId : null;
    return c.json({ beat: await setConnectionReveal(db, c.req.param('id'), nodeId, { confirmPublished: confirmed(c, b) }) });
  });
  app.delete('/api/connections/:id', async (c) => {
    await deleteConnection(db, c.req.param('id'), { confirmPublished: confirmed(c) });
    return c.json({ ok: true });
  });

  // Known at a chapter, and the card drawer
  app.get('/api/projects/:id/known', async (c) => {
    const scope = c.req.query('scope');
    const audience = c.req.query('audience') ?? 'reader';
    return c.json(await getKnown(db, c.req.param('id'), !scope || scope === 'overview' ? null : scope, audience as never));
  });
  app.get('/api/cards/:id/detail', async (c) => c.json(await getCardDetail(db, c.req.param('id'))));
  // Suspicion, set by hand per chapter or scene
  app.put('/api/cards/:id/suspicion', async (c) => {
    const b = await readBody(c);
    return c.json({ ok: true, suspicion: await setSuspicion(db, { cardId: c.req.param('id'), nodeId: b.nodeId as string, level: b.level as never, ...(typeof b.note === 'string' ? { note: b.note } : {}) }) });
  });
  app.delete('/api/cards/:id/suspicion/:nodeId', async (c) => {
    await clearSuspicion(db, { cardId: c.req.param('id'), nodeId: c.req.param('nodeId') });
    return c.json({ ok: true });
  });

  // Timeline of what really happened vs what is public
  app.get('/api/projects/:id/timeline', async (c) => c.json({ events: await listTimeline(db, c.req.param('id')) }));
  app.post('/api/projects/:id/timeline', async (c) => {
    const b = await readBody(c);
    return c.json({ entry: await createTimelineEvent(db, c.req.param('id'), b as never) }, 201);
  });
  app.patch('/api/timeline/:id', async (c) => c.json({ entry: await updateTimelineEvent(db, c.req.param('id'), (await readBody(c)) as never) }));
  app.post('/api/timeline/:id/move', async (c) => {
    const b = await readBody(c);
    if (b.direction !== 'earlier' && b.direction !== 'later') throw new ValidationError('"direction" must be "earlier" or "later".');
    await moveTimelineEvent(db, c.req.param('id'), b.direction);
    return c.json({ ok: true });
  });
  app.delete('/api/timeline/:id', async (c) => {
    await deleteTimelineEvent(db, c.req.param('id'));
    return c.json({ ok: true });
  });

  // Exports
  app.get('/api/projects/:id/briefing/:nodeId', async (c) => c.json({ markdown: await buildBriefing(db, c.req.param('id'), c.req.param('nodeId')) }));
  app.get('/api/projects/:id/export', async (c) => {
    const files = await buildExport(db, c.req.param('id'));
    return c.json({ outputDir: store?.label ?? null, files: files.map((f) => ({ path: f.path, bytes: Buffer.byteLength(f.content) })) });
  });
  app.post('/api/projects/:id/export', async (c) => {
    if (!store) throw new ValidationError('No output folder is configured.');
    const result = await writeExport(await buildExport(db, c.req.param('id')), store);
    return c.json({ outputDir: store.label, ...result });
  });
  // Downloads: work anywhere, no output folder needed.
  const zipResponse = (c: Context, name: string, entries: Record<string, Uint8Array | string>) => {
    const data = zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])));
    return c.body(data as unknown as ArrayBuffer, 200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${name}.zip"` });
  };
  app.get('/api/projects/:id/export.zip', async (c) => {
    const id = c.req.param('id');
    const title = (await getPlanner(db, id)).project.title;
    const files = await buildExport(db, id);
    return zipResponse(c, `${slugify(title)}-bible`, Object.fromEntries(files.map((f) => [f.path, f.content])));
  });
  // A single-file backup of the whole plan, to keep somewhere of your own.
  app.get('/api/projects/:id/backup.json', async (c) => {
    const id = c.req.param('id');
    const title = (await getPlanner(db, id)).project.title;
    const stamp = new Date().toISOString().slice(0, 10);
    return c.body(await buildProjectJson(db, id), 200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${slugify(title)}-backup-${stamp}.json"` });
  });
  app.get('/api/projects/:id/boards.zip', async (c) => {
    const id = c.req.param('id');
    const title = (await getPlanner(db, id)).project.title;
    const entries: Record<string, Uint8Array | string> = {};
    for (const snap of await latestSnapshots(db, id)) for (const f of await snapshotImageFiles(snap)) entries[f.path] = f.data;
    entries['board/index.html'] = await buildInteractiveBoard(db, id, title);
    return zipResponse(c, `${slugify(title)}-boards`, entries);
  });
  // Share links: made and revoked here (signed in), opened by anyone with the link at /s/:token.
  app.get('/api/projects/:id/shares', async (c) => c.json({ shares: (await listShares(db, c.req.param('id'))).map(shareSummary) }));
  app.post('/api/projects/:id/shares', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { label?: unknown };
    if (body.label !== undefined && body.label !== null && typeof body.label !== 'string') throw new ValidationError('"label" must be a string.');
    return c.json({ share: shareSummary(await createShare(db, c.req.param('id'), body.label as string | null | undefined)) }, 201);
  });
  app.delete('/api/shares/:id', async (c) => {
    await revokeShare(db, c.req.param('id'));
    return c.json({ ok: true });
  });
  app.get('/s/:token', async (c) => {
    const found = await findShare(db, c.req.param('token'));
    const headers = { 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
    // Unknown and revoked links look the same, so a link can't be probed.
    if (!found) return c.html('<!doctype html><meta name="robots" content="noindex"><title>Not available</title><p style="font:16px Georgia,serif;padding:2em">This link isn\'t available.</p>', 404, headers);
    const page = await buildInteractiveBoard(db, found.share.projectId, found.projectTitle);
    return c.html(page.replace('<head>', '<head>\n<meta name="robots" content="noindex, nofollow">\n<meta name="referrer" content="no-referrer">'), 200, headers);
  });
  // Stored files (board images, the interactive page) served back from wherever the store keeps them.
  app.get('/api/files/*', async (c) => {
    if (!store) return c.json({ error: 'No file storage is configured.' }, 404);
    const key = decodeURIComponent(c.req.path.slice('/api/files/'.length));
    let data: Uint8Array | null;
    try {
      data = await store.get(key);
    } catch (err) {
      if (err instanceof ValidationError) return c.json({ error: 'Not found.' }, 404);
      throw err;
    }
    if (!data) return c.json({ error: 'Not found.' }, 404);
    return c.body(data as unknown as ArrayBuffer, 200, { 'content-type': contentTypeFor(key), 'cache-control': 'private, max-age=60' });
  });
  // Publishing: freeze what the reader saw, and draw it
  app.post('/api/nodes/:id/publish', async (c) => {
    const { snapshot, warnings, files } = await publishChapter(db, c.req.param('id'), store ? { store } : {});
    // Keep the shareable interactive page in step with what is published.
    if (store) files.push(await writeInteractiveBoard(db, snapshot.projectId, snapshot.readerView.projectTitle, store));
    return c.json({ snapshot: snapshotSummary(snapshot), warnings, files }, 201);
  });
  app.get('/api/projects/:id/snapshots', async (c) => c.json({ snapshots: (await listSnapshots(db, c.req.param('id'))).map(snapshotSummary) }));
  app.get('/api/projects/:id/interactive.html', async (c) => {
    const id = c.req.param('id');
    return c.html(await buildInteractiveBoard(db, id, (await getPlanner(db, id)).project.title));
  });
  app.get('/api/snapshots/:id/board.svg', async (c) => c.body(renderBoardSvg((await getSnapshot(db, c.req.param('id'))).readerView), 200, { 'content-type': 'image/svg+xml' }));
  app.get('/api/snapshots/:id/board.png', async (c) => c.body(Buffer.from(await renderBoardPng(renderBoardSvg((await getSnapshot(db, c.req.param('id'))).readerView))), 200, { 'content-type': 'image/png' }));
  // Bulk import: parse notes into a proposal, then apply what the author approves
  app.get('/api/import/status', (c) => c.json({ available: !!options.parseNote, model: options.importModel ?? DEFAULT_IMPORT_MODEL }));
  app.post('/api/projects/:id/import/parse', async (c) => {
    const parse = options.parseNote;
    if (!parse) throw new ValidationError('Importing needs an Anthropic API key. Set ANTHROPIC_API_KEY and restart the app.');
    const body = await readBody(c);
    const files = body.files;
    if (!Array.isArray(files) || files.length === 0) throw new ValidationError('Send at least one note in "files".');
    if (files.length > MAX_IMPORT_FILES) throw new ValidationError(`Import up to ${MAX_IMPORT_FILES} notes at a time.`);
    const notes = files.map((f, i) => {
      const o = (f ?? {}) as Record<string, unknown>;
      if (typeof o.text !== 'string' || !o.text.trim()) throw new ValidationError(`Note ${i + 1} is empty.`);
      if (o.text.length > MAX_IMPORT_CHARS) throw new ValidationError(`"${String(o.name ?? i + 1)}" is too long to import (over ${MAX_IMPORT_CHARS} characters).`);
      return { name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : `Note ${i + 1}`, text: o.text };
    });
    const projectId = c.req.param('id');
    await getPlanner(db, projectId); // 404 for an unknown project
    const results = await mapLimit(notes, 3, async (note) => {
      try {
        const proposed = normalizeProposal(await parse(note));
        const matches = await findMatches(db, projectId, proposed);
        return { name: note.name, cards: proposed.map((p, i) => ({ ...p, match: matches[i] ?? null })) };
      } catch (err) {
        console.error(`Import of ${note.name} failed:`, err instanceof Error ? err.message : err);
        return { name: note.name, cards: [], error: 'Could not read this note. Try again, or split it up.' };
      }
    });
    return c.json({ results });
  });
  app.post('/api/projects/:id/import/apply', async (c) => {
    const body = await readBody(c);
    if (!Array.isArray(body.items)) throw new ValidationError('Send the approved cards in "items".');
    for (const item of body.items as Record<string, unknown>[]) {
      if (!['create', 'merge', 'skip'].includes(item?.action as string)) throw new ValidationError('Each card needs an action: create, merge or skip.');
    }
    return c.json(await applyImport(db, c.req.param('id'), body.items as never));
  });
}

function shareSummary(s: { id: string; token: string; label: string | null; createdAt: Date }) {
  return { id: s.id, token: s.token, label: s.label, createdAt: s.createdAt };
}

function snapshotSummary(s: Awaited<ReturnType<typeof getSnapshot>>) {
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
