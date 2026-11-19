import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db, Executor } from './db';
import { logChange } from './changelog';
import { ConfirmationRequiredError, NotFoundError, ValidationError, assertOneOf, requireText } from './errors';
import { newId } from './ids';
import { positionBetween } from './positions';
import { NODE_KINDS, NODE_STATUSES, beats, nodes, projects, type NodeKind, type NodeStatus } from './schema';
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

function siblingsOf(db: Executor, projectId: string, parentId: string | null): StructureNode[] {
  return db
    .select()
    .from(nodes)
    .where(and(eq(nodes.projectId, projectId), parentId === null ? isNull(nodes.parentId) : eq(nodes.parentId, parentId)))
    .orderBy(asc(nodes.position), asc(nodes.id))
    .all();
}

export function getNode(db: Db, id: string): StructureNode {
  const node = db.select().from(nodes).where(eq(nodes.id, id)).get();
  if (!node) throw new NotFoundError('Structure node not found.');
  return node;
}

export function addNode(db: Db, input: AddNodeInput): StructureNode {
  const title = requireText(input.title, 'title');
  assertOneOf(input.kind, NODE_KINDS, 'kind');

  return db.transaction((tx) => {
    if (!tx.select().from(projects).where(eq(projects.id, input.projectId)).get()) {
      throw new NotFoundError('Project not found.');
    }

    const expected = PARENT_KIND[input.kind];
    if (expected === null) {
      if (input.parentId !== null) throw new ValidationError('An act has no parent.');
    } else {
      if (!input.parentId) throw new ValidationError(`A ${input.kind} must sit under a${expected === 'act' ? 'n' : ''} ${expected}.`);
      const parent = tx.select().from(nodes).where(eq(nodes.id, input.parentId)).get();
      if (!parent || parent.projectId !== input.projectId) throw new NotFoundError('Parent not found.');
      if (parent.kind !== expected) throw new ValidationError(`A ${input.kind} must sit under a${expected === 'act' ? 'n' : ''} ${expected}.`);
    }

    const siblings = siblingsOf(tx, input.projectId, input.parentId);
    let position: number;
    if (input.afterId) {
      const i = siblings.findIndex((s) => s.id === input.afterId);
      if (i === -1) throw new ValidationError('"afterId" is not a sibling.');
      position = positionBetween(siblings[i]!.position, siblings[i + 1]?.position);
    } else {
      position = positionBetween(siblings.at(-1)?.position);
    }

    const created = tx
      .insert(nodes)
      .values({ id: newId(), projectId: input.projectId, parentId: input.parentId, kind: input.kind, position, title })
      .returning()
      .get();
    logChange(tx, { projectId: input.projectId, entityType: 'node', entityId: created.id, change: { op: 'add', kind: input.kind, title } });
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
}

export function updateNode(db: Db, id: string, patch: NodePatch): StructureNode {
  const existing = getNode(db, id);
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
  for (const key of ['summary', 'track', 'storyDay', 'turn', 'hook', 'warmBeat', 'antagonistFelt'] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (v !== null && typeof v !== 'string') throw new ValidationError(`"${key}" must be text or null.`);
    set[key] = v === null || v.trim() === '' ? null : v;
  }
  if (Object.keys(set).length === 0) return existing;

  return db.transaction((tx) => {
    const updated = tx.update(nodes).set(set).where(eq(nodes.id, id)).returning().get();
    logChange(tx, { projectId: existing.projectId, entityType: 'node', entityId: id, change: { op: 'update', patch: set } });
    return updated;
  });
}

/** Swap a node one place earlier or later among its siblings. No-op at the ends. */
export function reorderNode(db: Db, id: string, direction: 'earlier' | 'later'): StructureNode {
  const node = getNode(db, id);
  const siblings = siblingsOf(db, node.projectId, node.parentId);
  const i = siblings.findIndex((s) => s.id === id);

  let position: number | undefined;
  if (direction === 'earlier' && i > 0) {
    position = positionBetween(siblings[i - 2]?.position, siblings[i - 1]!.position);
  } else if (direction === 'later' && i < siblings.length - 1) {
    position = positionBetween(siblings[i + 1]!.position, siblings[i + 2]?.position);
  }
  if (position === undefined) return node;

  return db.transaction((tx) => {
    const moved = tx.update(nodes).set({ position }).where(eq(nodes.id, id)).returning().get();
    logChange(tx, { projectId: node.projectId, entityType: 'node', entityId: id, change: { op: 'reorder', direction } });
    return moved;
  });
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
export function deleteNode(db: Db, id: string, opts: { confirmPublished?: boolean } = {}): DeleteNodeResult {
  const node = getNode(db, id);

  const all = db.select().from(nodes).where(eq(nodes.projectId, node.projectId)).all();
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

  const affected = db.select().from(beats).orderBy(asc(beats.position), asc(beats.id)).all().filter((b) => doomed.has(b.nodeId));
  const published = affected.filter((b) => b.status === 'published').length;
  if (published > 0 && !opts.confirmPublished) {
    throw new ConfirmationRequiredError(
      `${published} published beat${published === 1 ? '' : 's'} sit${published === 1 ? 's' : ''} in this part of the structure. Readers have already seen ${published === 1 ? 'it' : 'them'}.`,
    );
  }

  return db.transaction((tx) => {
    let movedBeats = 0;
    let removedBeats = 0;
    const parentId = node.parentId;

    for (const b of affected) {
      if (!parentId) {
        removedBeats++;
        continue; // cascade removes it with the act
      }
      const duplicate = tx
        .select()
        .from(beats)
        .where(and(eq(beats.targetType, b.targetType), eq(beats.targetId, b.targetId), eq(beats.nodeId, parentId), eq(beats.kind, b.kind)))
        .get();
      if (duplicate) {
        tx.delete(beats).where(eq(beats.id, b.id)).run();
        removedBeats++;
      } else {
        tx.update(beats).set({ nodeId: parentId }).where(eq(beats.id, b.id)).run();
        movedBeats++;
      }
    }

    tx.delete(nodes).where(eq(nodes.id, id)).run();
    logChange(tx, { projectId: node.projectId, entityType: 'node', entityId: id, change: { op: 'delete', title: node.title, kind: node.kind, movedBeats, removedBeats } });
    return { movedBeats, removedBeats };
  });
}
