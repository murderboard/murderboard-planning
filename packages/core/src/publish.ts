/**
 * Publishing a chapter freezes what the reader saw. The snapshot stores the reader view as data (including
 * card positions), so rearranging the board later never alters a board you already published.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { computeSpans } from './continuity';
import type { Db } from './db';
import { NotFoundError } from './errors';
import { newId } from './ids';
import { logChange } from './changelog';
import { buildReaderView, type ReaderView } from './readerView';
import { renderBoardPng, renderBoardSvg } from './render';
import { slugify } from './bible';
import { beats, connectionBeats, connections, nodes, snapshots } from './schema';

export interface Snapshot {
  id: string;
  projectId: string;
  nodeId: string;
  takenAt: Date;
  readerView: ReaderView;
  layout: { cardId: string; x: number; y: number }[];
  imagePath: string | null;
}

export interface PublishResult {
  snapshot: Snapshot;
  warnings: string[];
  /** Files written when an image folder was given (relative paths). */
  files: string[];
}

const toSnapshot = (row: typeof snapshots.$inferSelect): Snapshot => ({
  ...row,
  readerView: row.readerView as ReaderView,
  layout: row.layout as Snapshot['layout'],
});

export function listSnapshots(db: Db, projectId: string): Snapshot[] {
  return db.select().from(snapshots).where(eq(snapshots.projectId, projectId)).orderBy(asc(snapshots.id)).all().map(toSnapshot);
}

export function getSnapshot(db: Db, id: string): Snapshot {
  const row = db.select().from(snapshots).where(eq(snapshots.id, id)).get();
  if (!row) throw new NotFoundError('Snapshot not found.');
  return toSnapshot(row);
}

/** The most recent snapshot of each chapter, in story order. */
export function latestSnapshots(db: Db, projectId: string): Snapshot[] {
  const latest = new Map<string, Snapshot>();
  for (const s of listSnapshots(db, projectId)) latest.set(s.nodeId, s);
  return [...latest.values()];
}

export function imageBaseName(view: ReaderView): string {
  return `boards/${String(view.chapter.number).padStart(2, '0')}-${slugify(view.chapter.title)}`;
}

/** Write a snapshot's SVG and PNG into a folder. Returns the relative paths. */
export function writeSnapshotImages(snapshot: Snapshot, dir: string): string[] {
  const base = imageBaseName(snapshot.readerView);
  const svg = renderBoardSvg(snapshot.readerView);
  const out = [`${base}.svg`, `${base}.png`, `${base}.json`];
  mkdirSync(dirname(join(dir, base)), { recursive: true });
  writeFileSync(join(dir, out[0]!), svg);
  writeFileSync(join(dir, out[1]!), renderBoardPng(svg));
  writeFileSync(join(dir, out[2]!), JSON.stringify(snapshot.readerView, null, 2) + '\n');
  return out;
}

/**
 * Publish a chapter: take a snapshot of the reader's view, and mark the beats placed in that chapter (and
 * its scenes) as published. Publishing again takes a fresh snapshot and keeps the old one.
 */
export function publishChapter(db: Db, chapterId: string, opts: { imageDir?: string } = {}): PublishResult {
  const node = db.select().from(nodes).where(eq(nodes.id, chapterId)).get();
  if (!node) throw new NotFoundError('Chapter not found.');
  const view = buildReaderView(db, node.projectId, chapterId);

  const allNodes = db.select().from(nodes).where(eq(nodes.projectId, node.projectId)).all();
  const spans = computeSpans(allNodes);
  const mine = spans.get(chapterId);
  const here = allNodes.filter((n) => {
    const s = spans.get(n.id);
    return n.id === chapterId || (!!mine && !!s && n.kind === 'scene' && s.start >= mine.start && s.end <= mine.end);
  });
  const ids = here.map((n) => n.id);

  const warnings: string[] = [];
  const earlier = allNodes.filter((n) => n.kind === 'chapter' && (spans.get(n.id)?.start ?? 0) < (mine?.start ?? 0) && n.status !== 'published');
  if (earlier.length > 0) warnings.push(`Earlier chapters not marked published: ${earlier.map((n) => n.title).join(', ')}.`);

  const atHere = db.select().from(beats).where(inArray(beats.nodeId, ids)).all();
  const unwritten = atHere.filter((b) => b.status === 'planned').length;
  if (unwritten > 0) warnings.push(`${unwritten} beat${unwritten === 1 ? ' was' : 's were'} still marked planned in this chapter and are now published. Check they made it into the prose.`);

  const id = newId();
  db.transaction((tx) => {
    tx.insert(snapshots)
      .values({ id, projectId: node.projectId, nodeId: chapterId, readerView: view, layout: view.cards.map((c) => ({ cardId: c.id, x: c.x, y: c.y })), imagePath: null })
      .run();
    tx.update(beats).set({ status: 'published' }).where(and(inArray(beats.nodeId, ids))).run();
    const connIds = tx.select({ id: connections.id }).from(connections).where(eq(connections.projectId, node.projectId)).all().map((c) => c.id);
    if (connIds.length > 0) tx.update(connectionBeats).set({ status: 'published' }).where(and(inArray(connectionBeats.nodeId, ids), inArray(connectionBeats.connectionId, connIds))).run();
    tx.update(nodes).set({ status: 'published' }).where(eq(nodes.id, chapterId)).run();
    logChange(tx, { projectId: node.projectId, entityType: 'node', entityId: chapterId, change: { published: true, snapshotId: id, cards: view.cards.length } });
  });

  let snapshot = getSnapshot(db, id);
  let files: string[] = [];
  if (opts.imageDir) {
    files = writeSnapshotImages(snapshot, opts.imageDir);
    db.update(snapshots).set({ imagePath: files[1]! }).where(eq(snapshots.id, id)).run();
    snapshot = getSnapshot(db, id);
  }
  return { snapshot, warnings, files };
}
