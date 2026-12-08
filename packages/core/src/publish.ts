/**
 * Publishing a chapter freezes what the reader saw. The snapshot stores the reader view as data (including
 * card positions), so rearranging the board later never alters a board you already published.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { asStore, type FileStore } from './files';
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

export async function listSnapshots(db: Db, projectId: string): Promise<Snapshot[]> {
  return (await db.select().from(snapshots).where(eq(snapshots.projectId, projectId)).orderBy(asc(snapshots.id))).map(toSnapshot);
}

export async function getSnapshot(db: Db, id: string): Promise<Snapshot> {
  const row = (await db.select().from(snapshots).where(eq(snapshots.id, id)))[0];
  if (!row) throw new NotFoundError('Snapshot not found.');
  return toSnapshot(row);
}

/** The most recent snapshot of each chapter, in story order. */
export async function latestSnapshots(db: Db, projectId: string): Promise<Snapshot[]> {
  const latest = new Map<string, Snapshot>();
  for (const s of await listSnapshots(db, projectId)) latest.set(s.nodeId, s);
  return [...latest.values()];
}

export function imageBaseName(view: ReaderView): string {
  return `boards/${String(view.chapter.number).padStart(2, '0')}-${slugify(view.chapter.title)}`;
}

/** The three files drawn from a snapshot: its SVG, PNG and reader-view JSON, keyed by relative path. */
export async function snapshotImageFiles(snapshot: Snapshot): Promise<{ path: string; data: string | Uint8Array }[]> {
  const base = imageBaseName(snapshot.readerView);
  const svg = renderBoardSvg(snapshot.readerView);
  return [
    { path: `${base}.svg`, data: svg },
    { path: `${base}.png`, data: await renderBoardPng(svg) },
    { path: `${base}.json`, data: JSON.stringify(snapshot.readerView, null, 2) + '\n' },
  ];
}

/** Write a snapshot's SVG, PNG and JSON into a folder or store. Returns the relative paths. */
export async function writeSnapshotImages(snapshot: Snapshot, target: string | FileStore): Promise<string[]> {
  const store = asStore(target);
  const files = await snapshotImageFiles(snapshot);
  for (const f of files) await store.put(f.path, f.data);
  return files.map((f) => f.path);
}

/**
 * Publish a chapter: take a snapshot of the reader's view, and mark the beats placed in that chapter (and
 * its scenes) as published. Publishing again takes a fresh snapshot and keeps the old one.
 */
export async function publishChapter(db: Db, chapterId: string, opts: { imageDir?: string; store?: FileStore } = {}): Promise<PublishResult> {
  const node = (await db.select().from(nodes).where(eq(nodes.id, chapterId)))[0];
  if (!node) throw new NotFoundError('Chapter not found.');
  const view = await buildReaderView(db, node.projectId, chapterId);

  const allNodes = await db.select().from(nodes).where(eq(nodes.projectId, node.projectId));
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

  const atHere = await db.select().from(beats).where(inArray(beats.nodeId, ids));
  const unwritten = atHere.filter((b) => b.status === 'planned').length;
  if (unwritten > 0) warnings.push(`${unwritten} beat${unwritten === 1 ? ' was' : 's were'} still marked planned in this chapter and are now published. Check they made it into the prose.`);

  const id = newId();
  await db.transaction(async (tx) => {
        await tx.insert(snapshots)
                .values({ id, projectId: node.projectId, nodeId: chapterId, readerView: view, layout: view.cards.map((c) => ({ cardId: c.id, x: c.x, y: c.y })), imagePath: null });
        await tx.update(beats).set({ status: 'published' }).where(and(inArray(beats.nodeId, ids)));
        const connIds = (await tx.select({ id: connections.id }).from(connections).where(eq(connections.projectId, node.projectId))).map((c) => c.id);
        if (connIds.length > 0) await tx.update(connectionBeats).set({ status: 'published' }).where(and(inArray(connectionBeats.nodeId, ids), inArray(connectionBeats.connectionId, connIds)));
        await tx.update(nodes).set({ status: 'published' }).where(eq(nodes.id, chapterId));
        await logChange(tx, { projectId: node.projectId, entityType: 'node', entityId: chapterId, change: { published: true, snapshotId: id, cards: view.cards.length } });
      });

  let snapshot = await getSnapshot(db, id);
  let files: string[] = [];
  const target = opts.store ?? opts.imageDir;
  if (target) {
    files = await writeSnapshotImages(snapshot, target);
    await db.update(snapshots).set({ imagePath: files[1]! }).where(eq(snapshots.id, id));
    snapshot = await getSnapshot(db, id);
  }
  return { snapshot, warnings, files };
}
