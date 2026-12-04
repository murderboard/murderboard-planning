import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db, Executor } from './db';
import { logChange } from './changelog';
import { ConfirmationRequiredError, NotFoundError, ValidationError, assertOneOf, requireText } from './errors';
import { newId } from './ids';
import { positionBetween } from './positions';
import { NODE_KINDS, NODE_STATUSES, beats, type NodeMetaField, connectionBeats, layouts, nodes, projects, snapshots, suspicion, type NodeKind, type NodeStatus } from './schema';
import type { StructureNode } from './projects';

const PARENT_KIND: Record<NodeKind, NodeKind | null> = { act: null, chapter: 'act', scene: 'chapter' };

export interface AddNodeInput {
  projectId: string;
  /** Null for an act; an act id for a chapter; a chapter id for a scene. */
  parentId: string | null;
  kind: NodeKind;
  title: string;
  /** Insert right after this sibling instead of at the end. */
  afterId?: string | null;
}

async function siblingsOf(db: Executor, projectId: string, parentId: string | null): Promise<StructureNode[]> {
  return await db
      .select()
      .from(nodes)
      .where(and(eq(nodes.projectId, projectId), parentId === null ? isNull(nodes.parentId) : eq(nodes.parentId, parentId)))
      .orderBy(asc(nodes.position), asc(nodes.id));
}

export async function getNode(db: Db, id: string): Promise<StructureNode> {
  const node = (await db.select().from(nodes).where(eq(nodes.id, id)))[0];
  if (!node) throw new NotFoundError('Structure node not found.');
  return node;
}

export async function addNode(db: Db, input: AddNodeInput): Promise<StructureNode> {
  const title = requireText(input.title, 'title');
  assertOneOf(input.kind, NODE_KINDS, 'kind');

  return await db.transaction(async (tx) => {
      if (!(await tx.select().from(projects).where(eq(projects.id, input.projectId)))[0]) {
        throw new NotFoundError('Project not found.');
      }

      const expected = PARENT_KIND[input.kind];
      if (expected === null) {
        if (input.parentId !== null) throw new ValidationError('An act has no parent.');
      } else {
        if (!input.parentId) throw new ValidationError(`A ${input.kind} must sit under a${expected === 'act' ? 'n' : ''} ${expected}.`);
        const parent = (await tx.select().from(nodes).where(eq(nodes.id, input.parentId)))[0];
        if (!parent || parent.projectId !== input.projectId) throw new NotFoundError('Parent not found.');
        if (parent.kind !== expected) throw new ValidationError(`A ${input.kind} must sit under a${expected === 'act' ? 'n' : ''} ${expected}.`);
      }

      const siblings = await siblingsOf(tx, input.projectId, input.parentId);
      let position: number;
      if (input.afterId) {
        const i = siblings.findIndex((s) => s.id === input.afterId);
        if (i === -1) throw new ValidationError('"afterId" is not a sibling.');
        position = positionBetween(siblings[i]!.position, siblings[i + 1]?.position);
      } else {
        position = positionBetween(siblings.at(-1)?.position);
      }

      const created = (await tx
            .insert(nodes)
            .values({ id: newId(), projectId: input.projectId, parentId: input.parentId, kind: input.kind, position, title })
            .returning())[0]!;
      await logChange(tx, { projectId: input.projectId, entityType: 'node', entityId: created.id, change: { op: 'add', kind: input.kind, title } });
      return created;
    });
}

export interface NodePatch {
  title?: string;
  summary?: string | null;
  status?: NodeStatus;
  track?: string | null;
  storyDay?: string | null;
  wordTarget?: number | null;
  turn?: string | null;
  hook?: string | null;
  warmBeat?: string | null;
  antagonistFelt?: string | null;
  meta?: NodeMetaField[];
}

const MAX_META = 20;

/** Trim labelled details, dropping any without a label or a value. */
export function cleanMeta(input: unknown): NodeMetaField[] {
  if (!Array.isArray(input) || input.some((m) => typeof m !== 'object' || m === null || typeof (m as NodeMetaField).label !== 'string' || typeof (m as NodeMetaField).value !== 'string')) {
    throw new ValidationError('"meta" must be a list of { label, value } text.');
  }
  const out = (input as NodeMetaField[]).map((m) => ({ label: m.label.trim().slice(0, 60), value: m.value.replace(/\r\n/g, '\n').trim().slice(0, 2000) })).filter((m) => m.label && m.value);
  if (out.length > MAX_META) throw new ValidationError(`An act, chapter or scene can have at most ${MAX_META} details.`);
  return out;
}

export async function updateNode(db: Db, id: string, patch: NodePatch): Promise<StructureNode> {
  const existing = await getNode(db, id);
  const set: Partial<typeof nodes.$inferInsert> = {};
  if (patch.title !== undefined) set.title = requireText(patch.title, 'title');
  if (patch.status !== undefined) {
    assertOneOf(patch.status, NODE_STATUSES, 'status');
    set.status = patch.status;
  }
  if (patch.wordTarget !== undefined) {
    if (patch.wordTarget !== null && (!Number.isInteger(patch.wordTarget) || patch.wordTarget < 0)) {
      throw new ValidationError('"wordTarget" must be a non-negative whole number.');
    }
    set.wordTarget = patch.wordTarget;
  }
  if (patch.meta !== undefined) set.meta = cleanMeta(patch.meta);
  for (const key of ['summary', 'track', 'storyDay', 'turn', 'hook', 'warmBeat', 'antagonistFelt'] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (v !== null && typeof v !== 'string') throw new ValidationError(`"${key}" must be text or null.`);
    set[key] = v === null || v.trim() === '' ? null : v;
  }
  if (Object.keys(set).length === 0) return existing;

  return await db.transaction(async (tx) => {
      const updated = (await tx.update(nodes).set(set).where(eq(nodes.id, id)).returning())[0]!;
      await logChange(tx, { projectId: existing.projectId, entityType: 'node', entityId: id, change: { op: 'update', patch: set } });
      return updated;
    });
}

export interface MoveNodeInput {
  /** The new parent: null for an act, an act for a chapter, a chapter for a scene. */
  parentId: string | null;
  /** Insert before this sibling; leave out to put it last. */
  beforeId?: string | null;
  confirmPublished?: boolean;
}

/**
 * Move an act, chapter or scene to a new place, possibly under a different parent (a chapter into another act,
 * a scene into another chapter). Everything beneath it, and every beat placed in it, goes along. Changing the
 * order of anything readers have already seen needs confirmation.
 */
export async function moveNode(db: Db, id: string, input: MoveNodeInput): Promise<StructureNode> {
  const { node, doomed } = await subtreeOf(db, id);
  const wantKind = PARENT_KIND[node.kind];
  if (wantKind === null) {
    if (input.parentId !== null) throw new ValidationError('An act sits at the top of the story and cannot have a parent.');
  } else {
    const parent = input.parentId ? await getNode(db, input.parentId) : null;
    if (!parent || parent.projectId !== node.projectId || parent.kind !== wantKind) {
      throw new ValidationError(`A ${node.kind} can only go inside a${wantKind === 'act' ? 'n' : ''} ${wantKind}.`);
    }
  }
  const siblings = (await siblingsOf(db, node.projectId, input.parentId)).filter((s) => s.id !== id);
  let index = siblings.length;
  if (input.beforeId) {
    index = siblings.findIndex((s) => s.id === input.beforeId);
    if (index === -1) throw new ValidationError('"beforeId" is not in the place you are moving to.');
  }
  const before = siblings[index - 1];
  const after = siblings[index];

  // Nothing to do when it would land exactly where it already is.
  const current = await siblingsOf(db, node.projectId, node.parentId);
  if (input.parentId === node.parentId && current.findIndex((s) => s.id === id) === index) return node;

  const all = await db.select().from(nodes).where(eq(nodes.projectId, node.projectId));
  const published =
    (await db.select().from(beats)).filter((b) => doomed.has(b.nodeId) && b.status === 'published').length +
    all.filter((n) => doomed.has(n.id) && n.status === 'published').length +
    (await db.select().from(snapshots).where(eq(snapshots.projectId, node.projectId))).filter((s) => doomed.has(s.nodeId)).length;
  if (published > 0 && !input.confirmPublished) {
    throw new ConfirmationRequiredError(`${node.title} has already been published. Moving it changes the order readers have seen, and its published boards keep the old chapter numbers.`);
  }

  const position = positionBetween(before?.position, after?.position);
  return await db.transaction(async (tx) => {
      const moved = (await tx.update(nodes).set({ parentId: input.parentId, position }).where(eq(nodes.id, id)).returning())[0]!;
      await logChange(tx, { projectId: node.projectId, entityType: 'node', entityId: id, change: { op: 'move', from: node.parentId, to: input.parentId } });
      return moved;
    });
}

/** Swap a node one place earlier or later among its siblings. No-op at the ends. */
export async function reorderNode(db: Db, id: string, direction: 'earlier' | 'later'): Promise<StructureNode> {
  const node = await getNode(db, id);
  const siblings = await siblingsOf(db, node.projectId, node.parentId);
  const i = siblings.findIndex((s) => s.id === id);

  let position: number | undefined;
  if (direction === 'earlier' && i > 0) {
    position = positionBetween(siblings[i - 2]?.position, siblings[i - 1]!.position);
  } else if (direction === 'later' && i < siblings.length - 1) {
    position = positionBetween(siblings[i + 1]!.position, siblings[i + 2]?.position);
  }
  if (position === undefined) return node;

  return await db.transaction(async (tx) => {
      const moved = (await tx.update(nodes).set({ position }).where(eq(nodes.id, id)).returning())[0]!;
      await logChange(tx, { projectId: node.projectId, entityType: 'node', entityId: id, change: { op: 'reorder', direction } });
      return moved;
    });
}

export interface NodeDeletionImpact {
  title: string;
  kind: NodeKind;
  /** Chapters and scenes that go with it (not counting the node itself). */
  chapters: number;
  scenes: number;
  /** Beats placed in the node or anything beneath it. They move up to the parent, except for an act, where they are removed. */
  beats: number;
  publishedBeats: number;
  /** Removed along with the node whatever its kind, because they belong to a specific chapter or act. */
  chapterBoards: number;
  suspicionLevels: number;
  publishedSnapshots: number;
  connectionReveals: number;
}

async function subtreeOf(db: Executor, id: string): Promise<{ node: StructureNode; doomed: Set<string>; all: StructureNode[] }> {
  const node = await getNode(db, id);
  const all = await db.select().from(nodes).where(eq(nodes.projectId, node.projectId));
  const doomed = new Set<string>([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of all) {
      if (n.parentId && doomed.has(n.parentId) && !doomed.has(n.id)) {
        doomed.add(n.id);
        grew = true;
      }
    }
  }
  return { node, doomed, all };
}

/** What deleting this node would take with it, for the "are you sure" prompt. Changes nothing. */
export async function nodeDeletionImpact(db: Db, id: string): Promise<NodeDeletionImpact> {
  const { node, doomed, all } = await subtreeOf(db, id);
  const inTree = all.filter((n) => doomed.has(n.id) && n.id !== id);
  const affected = (await db.select().from(beats)).filter((b) => doomed.has(b.nodeId));
  const count = <T,>(rows: T[], key: (r: T) => string | null) => rows.filter((r) => { const k = key(r); return k !== null && doomed.has(k); }).length;
  return {
    title: node.title,
    kind: node.kind,
    chapters: inTree.filter((n) => n.kind === 'chapter').length,
    scenes: inTree.filter((n) => n.kind === 'scene').length,
    beats: affected.length,
    publishedBeats: affected.filter((b) => b.status === 'published').length,
    chapterBoards: count(await db.select().from(layouts).where(eq(layouts.projectId, node.projectId)), (r) => r.scopeNodeId),
    suspicionLevels: count(await db.select().from(suspicion), (r) => r.nodeId),
    publishedSnapshots: count(await db.select().from(snapshots).where(eq(snapshots.projectId, node.projectId)), (r) => r.nodeId),
    connectionReveals: count(await db.select().from(connectionBeats), (r) => r.nodeId),
  };
}

export interface DeleteNodeResult {
  /** Beats moved up to the parent (so they become "somewhere in" the parent). */
  movedBeats: number;
  /** Beats removed because there was nowhere to move them (deleting an act) or they duplicated one already there. */
  removedBeats: number;
}

/**
 * Delete a node and everything beneath it. Beats placed in the deleted nodes move up to
 * the deleted node's parent, so a deleted chapter's beats become act-level rather than lost.
 * Deleting an act removes its beats.
 */
export async function deleteNode(db: Db, id: string, opts: { confirmPublished?: boolean } = {}): Promise<DeleteNodeResult> {
  const { node, doomed } = await subtreeOf(db, id);

  const affected = (await db.select().from(beats).orderBy(asc(beats.position), asc(beats.id))).filter((b) => doomed.has(b.nodeId));
  const published = affected.filter((b) => b.status === 'published').length;
  if (published > 0 && !opts.confirmPublished) {
    throw new ConfirmationRequiredError(
      `${published} published beat${published === 1 ? '' : 's'} sit${published === 1 ? 's' : ''} in this part of the structure. Readers have already seen ${published === 1 ? 'it' : 'them'}.`,
    );
  }

  return await db.transaction(async (tx) => {
      let movedBeats = 0;
      let removedBeats = 0;
      const parentId = node.parentId;

      for (const b of affected) {
        if (!parentId) {
          removedBeats++;
          continue; // cascade removes it with the act
        }
        const duplicate = (await tx
                .select()
                .from(beats)
                .where(and(eq(beats.targetType, b.targetType), eq(beats.targetId, b.targetId), eq(beats.nodeId, parentId), eq(beats.kind, b.kind))))[0];
        if (duplicate) {
          await tx.delete(beats).where(eq(beats.id, b.id));
          removedBeats++;
        } else {
          await tx.update(beats).set({ nodeId: parentId }).where(eq(beats.id, b.id));
          movedBeats++;
        }
      }

      await tx.delete(nodes).where(eq(nodes.id, id));
      await logChange(tx, { projectId: node.projectId, entityType: 'node', entityId: id, change: { op: 'delete', title: node.title, kind: node.kind, movedBeats, removedBeats } });
      return { movedBeats, removedBeats };
    });
}
