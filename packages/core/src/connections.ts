import { and, asc, eq } from 'drizzle-orm';
import type { Db } from './db';
import { logChange } from './changelog';
import { ConfirmationRequiredError, NotFoundError, ValidationError, assertOneOf } from './errors';
import { newId } from './ids';
import { CONNECTION_TYPES, cards, connectionBeats, connections, nodes, type ConnectionType } from './schema';

export type Connection = typeof connections.$inferSelect;
export type ConnectionBeat = typeof connectionBeats.$inferSelect;

export function getConnection(db: Db, id: string): Connection {
  const c = db.select().from(connections).where(eq(connections.id, id)).get();
  if (!c) throw new NotFoundError('Connection not found.');
  return c;
}

export interface CreateConnectionInput {
  projectId: string;
  fromCardId: string;
  toCardId: string;
  type?: ConnectionType;
  label?: string | null;
  /** True when the reader is meant to draw this link themselves. */
  readerShouldInfer?: boolean;
  /** Structure node where the link becomes visible to the reader. Leave out to keep it hidden for now. */
  revealNodeId?: string | null;
}

export function createConnection(db: Db, input: CreateConnectionInput): Connection {
  const type = input.type ?? 'related';
  assertOneOf(type, CONNECTION_TYPES, 'type');
  if (input.fromCardId === input.toCardId) throw new ValidationError('A card cannot connect to itself.');

  return db.transaction((tx) => {
    for (const id of [input.fromCardId, input.toCardId]) {
      const card = tx.select().from(cards).where(eq(cards.id, id)).get();
      if (!card) throw new NotFoundError('Card not found.');
      if (card.projectId !== input.projectId) throw new ValidationError('Both cards must belong to the project.');
    }
    const conn = tx
      .insert(connections)
      .values({
        id: newId(),
        projectId: input.projectId,
        fromCardId: input.fromCardId,
        toCardId: input.toCardId,
        type,
        label: input.label?.trim() || null,
        readerShouldInfer: input.readerShouldInfer ?? false,
      })
      .returning()
      .get();
    if (input.revealNodeId) {
      assertNodeInProject(tx, input.revealNodeId, input.projectId);
      tx.insert(connectionBeats).values({ id: newId(), connectionId: conn.id, nodeId: input.revealNodeId, kind: 'introduce' }).run();
    }
    logChange(tx, { projectId: input.projectId, entityType: 'connection', entityId: conn.id, change: { op: 'create', from: conn.fromCardId, to: conn.toCardId, type } });
    return conn;
  });
}

function assertNodeInProject(db: Pick<Db, 'select'>, nodeId: string, projectId: string) {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get();
  if (!node) throw new NotFoundError('Structure node not found.');
  if (node.projectId !== projectId) throw new ValidationError('That structure node belongs to a different project.');
}

export interface ConnectionPatch {
  type?: ConnectionType;
  label?: string | null;
  readerShouldInfer?: boolean;
}

export function updateConnection(db: Db, id: string, patch: ConnectionPatch): Connection {
  const existing = getConnection(db, id);
  const set: Partial<typeof connections.$inferInsert> = {};
  if (patch.type !== undefined) {
    assertOneOf(patch.type, CONNECTION_TYPES, 'type');
    set.type = patch.type;
  }
  if (patch.label !== undefined) {
    if (patch.label !== null && typeof patch.label !== 'string') throw new ValidationError('"label" must be text or null.');
    set.label = patch.label?.trim() || null;
  }
  if (patch.readerShouldInfer !== undefined) {
    if (typeof patch.readerShouldInfer !== 'boolean') throw new ValidationError('"readerShouldInfer" must be true or false.');
    set.readerShouldInfer = patch.readerShouldInfer;
  }
  if (Object.keys(set).length === 0) return existing;
  return db.transaction((tx) => {
    const updated = tx.update(connections).set(set).where(eq(connections.id, id)).returning().get();
    logChange(tx, { projectId: existing.projectId, entityType: 'connection', entityId: id, change: { op: 'update', patch: set } });
    return updated;
  });
}

export function deleteConnection(db: Db, id: string, opts: { confirmPublished?: boolean } = {}): void {
  const existing = getConnection(db, id);
  const published = db.select().from(connectionBeats).where(and(eq(connectionBeats.connectionId, id), eq(connectionBeats.status, 'published'))).all();
  if (published.length > 0 && !opts.confirmPublished) {
    throw new ConfirmationRequiredError('This connection is published: readers have already seen it.');
  }
  db.transaction((tx) => {
    tx.delete(connections).where(eq(connections.id, id)).run();
    logChange(tx, { projectId: existing.projectId, entityType: 'connection', entityId: id, change: { op: 'delete', from: existing.fromCardId, to: existing.toCardId } });
  });
}

/**
 * Choose where a connection becomes visible to the reader, or hide it again with null.
 * Replaces the connection's introduce beat; its status carries over.
 */
export function setConnectionReveal(db: Db, id: string, nodeId: string | null, opts: { confirmPublished?: boolean } = {}): ConnectionBeat | null {
  const conn = getConnection(db, id);
  const current = db
    .select()
    .from(connectionBeats)
    .where(and(eq(connectionBeats.connectionId, id), eq(connectionBeats.kind, 'introduce')))
    .orderBy(asc(connectionBeats.id))
    .get();
  if (current?.status === 'published' && current.nodeId !== nodeId && !opts.confirmPublished) {
    throw new ConfirmationRequiredError('This connection is published: readers have already seen it at its current place.');
  }
  return db.transaction((tx) => {
    if (nodeId) assertNodeInProject(tx, nodeId, conn.projectId);
    let result: ConnectionBeat | null = null;
    if (current && nodeId) {
      result = tx.update(connectionBeats).set({ nodeId }).where(eq(connectionBeats.id, current.id)).returning().get();
    } else if (current) {
      tx.delete(connectionBeats).where(eq(connectionBeats.id, current.id)).run();
    } else if (nodeId) {
      result = tx.insert(connectionBeats).values({ id: newId(), connectionId: id, nodeId, kind: 'introduce' }).returning().get();
    }
    logChange(tx, { projectId: conn.projectId, entityType: 'connection', entityId: id, change: { op: 'reveal', from: current?.nodeId ?? null, to: nodeId } });
    return result;
  });
}
