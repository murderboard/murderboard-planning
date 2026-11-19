import { and, desc, eq } from 'drizzle-orm';
import type { Db, Executor } from './db';
import { logChange } from './changelog';
import { ConfirmationRequiredError, NotFoundError, ValidationError, assertOneOf } from './errors';
import { newId } from './ids';
import { positionBetween } from './positions';
import {
  BEAT_AUDIENCES,
  BEAT_KINDS,
  BEAT_STATUSES,
  BEAT_TARGET_TYPES,
  RETIRE_DISPLAYS,
  beats,
  cards,
  facts,
  nodes,
  type BeatAudience,
  type BeatKind,
  type BeatStatus,
  type BeatTargetType,
  type RetireDisplay,
} from './schema';

export type Beat = typeof beats.$inferSelect;

export function getBeat(db: Executor, id: string): Beat {
  const beat = db.select().from(beats).where(eq(beats.id, id)).get();
  if (!beat) throw new NotFoundError('Beat not found.');
  return beat;
}

/** Which project does a card or fact belong to? */
function targetProjectId(db: Executor, type: BeatTargetType, id: string): string {
  if (type === 'card') {
    const card = db.select({ projectId: cards.projectId }).from(cards).where(eq(cards.id, id)).get();
    if (!card) throw new NotFoundError('Card not found.');
    return card.projectId;
  }
  const row = db
    .select({ projectId: cards.projectId })
    .from(facts)
    .innerJoin(cards, eq(facts.cardId, cards.id))
    .where(eq(facts.id, id))
    .get();
  if (!row) throw new NotFoundError('Fact not found.');
  return row.projectId;
}

function nodeProjectId(db: Executor, nodeId: string): string {
  const node = db.select({ projectId: nodes.projectId }).from(nodes).where(eq(nodes.id, nodeId)).get();
  if (!node) throw new NotFoundError('Structure node not found.');
  return node.projectId;
}

function assertNotDuplicate(db: Executor, b: Pick<Beat, 'targetType' | 'targetId' | 'nodeId' | 'kind'>, exceptId?: string) {
  const dupe = db
    .select()
    .from(beats)
    .where(and(eq(beats.targetType, b.targetType), eq(beats.targetId, b.targetId), eq(beats.nodeId, b.nodeId), eq(beats.kind, b.kind)))
    .get();
  if (dupe && dupe.id !== exceptId) throw new ValidationError('That beat is already placed there.');
}

export interface CreateBeatInput {
  targetType: BeatTargetType;
  targetId: string;
  nodeId: string;
  kind: BeatKind;
  audience?: BeatAudience;
  status?: BeatStatus;
  readerText?: string | null;
  note?: string | null;
  retireDisplay?: RetireDisplay | null;
}

export function createBeat(db: Db, input: CreateBeatInput): Beat {
  assertOneOf(input.targetType, BEAT_TARGET_TYPES, 'targetType');
  assertOneOf(input.kind, BEAT_KINDS, 'kind');
  const audience = input.audience ?? 'reader';
  const status = input.status ?? 'planned';
  assertOneOf(audience, BEAT_AUDIENCES, 'audience');
  assertOneOf(status, BEAT_STATUSES, 'status');
  if (input.kind === 'retire' && input.targetType !== 'card') {
    throw new ValidationError('Only a card can be retired from the board.');
  }
  let retireDisplay: RetireDisplay | null = null;
  if (input.kind === 'retire') {
    retireDisplay = input.retireDisplay ?? 'remove';
    assertOneOf(retireDisplay, RETIRE_DISPLAYS, 'retireDisplay');
  } else if (input.retireDisplay) {
    throw new ValidationError('"retireDisplay" only applies to a retire beat.');
  }

  return db.transaction((tx) => {
    const projectId = nodeProjectId(tx, input.nodeId);
    if (targetProjectId(tx, input.targetType, input.targetId) !== projectId) {
      throw new ValidationError('The card or fact and the structure node belong to different projects.');
    }
    assertNotDuplicate(tx, input);

    const last = tx.select().from(beats).where(eq(beats.nodeId, input.nodeId)).orderBy(desc(beats.position)).get();
    const beat = tx
      .insert(beats)
      .values({
        id: newId(),
        targetType: input.targetType,
        targetId: input.targetId,
        nodeId: input.nodeId,
        kind: input.kind,
        audience,
        status,
        readerText: input.readerText?.trim() || null,
        note: input.note?.trim() || null,
        retireDisplay,
        position: positionBetween(last?.position),
      })
      .returning()
      .get();
    logChange(tx, { projectId, entityType: 'beat', entityId: beat.id, change: { op: 'create', kind: beat.kind, nodeId: beat.nodeId, targetType: beat.targetType, targetId: beat.targetId } });
    return beat;
  });
}

export interface BeatPatch {
  kind?: BeatKind;
  audience?: BeatAudience;
  status?: BeatStatus;
  readerText?: string | null;
  note?: string | null;
  retireDisplay?: RetireDisplay | null;
}

const PUBLISHED_PROTECTED = ['kind', 'audience', 'readerText', 'retireDisplay'] as const;

export function updateBeat(db: Db, id: string, patch: BeatPatch, opts: { confirmPublished?: boolean } = {}): Beat {
  const existing = getBeat(db, id);
  const set: Partial<typeof beats.$inferInsert> = {};

  if (patch.kind !== undefined) {
    assertOneOf(patch.kind, BEAT_KINDS, 'kind');
    if (patch.kind === 'retire' && existing.targetType !== 'card') throw new ValidationError('Only a card can be retired from the board.');
    set.kind = patch.kind;
  }
  if (patch.audience !== undefined) {
    assertOneOf(patch.audience, BEAT_AUDIENCES, 'audience');
    set.audience = patch.audience;
  }
  if (patch.status !== undefined) {
    assertOneOf(patch.status, BEAT_STATUSES, 'status');
    set.status = patch.status;
  }
  for (const key of ['readerText', 'note'] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (v !== null && typeof v !== 'string') throw new ValidationError(`"${key}" must be text or null.`);
    set[key] = v === null || v.trim() === '' ? null : v.trim();
  }

  const finalKind = set.kind ?? existing.kind;
  if (finalKind === 'retire') {
    const display = patch.retireDisplay ?? existing.retireDisplay ?? 'remove';
    assertOneOf(display, RETIRE_DISPLAYS, 'retireDisplay');
    set.retireDisplay = display;
  } else {
    if (patch.retireDisplay) throw new ValidationError('"retireDisplay" only applies to a retire beat.');
    if (existing.retireDisplay !== null) set.retireDisplay = null;
  }

  if (Object.keys(set).length === 0) return existing;

  if (existing.status === 'published' && !opts.confirmPublished) {
    const changed = PUBLISHED_PROTECTED.filter((k) => k in set && set[k] !== existing[k]);
    if (changed.length > 0) {
      throw new ConfirmationRequiredError('This beat is published: readers have already seen it. Changing it will not change what they read.');
    }
  }

  return db.transaction((tx) => {
    if (set.kind && set.kind !== existing.kind) assertNotDuplicate(tx, { ...existing, kind: set.kind }, id);
    const projectId = nodeProjectId(tx, existing.nodeId);
    const updated = tx.update(beats).set(set).where(eq(beats.id, id)).returning().get();
    logChange(tx, { projectId, entityType: 'beat', entityId: id, change: { op: 'update', patch: set, wasStatus: existing.status } });
    return updated;
  });
}

export interface MoveBeatResult {
  beat: Beat;
  /** Things worth knowing about this move; shown to the author, not errors. */
  warnings: string[];
}

/** Move a beat to another structure node. */
export function moveBeat(db: Db, id: string, input: { nodeId: string; confirmPublished?: boolean }): MoveBeatResult {
  const existing = getBeat(db, id);
  if (existing.nodeId === input.nodeId) return { beat: existing, warnings: [] };

  if (existing.status === 'published' && !input.confirmPublished) {
    throw new ConfirmationRequiredError('This beat is published: readers have already seen it in its current place. Moving it will not change what they read.');
  }

  return db.transaction((tx) => {
    const projectId = nodeProjectId(tx, existing.nodeId);
    if (nodeProjectId(tx, input.nodeId) !== projectId) {
      throw new ValidationError('That structure node belongs to a different project.');
    }
    assertNotDuplicate(tx, { ...existing, nodeId: input.nodeId }, id);

    const last = tx.select().from(beats).where(eq(beats.nodeId, input.nodeId)).orderBy(desc(beats.position)).get();
    const beat = tx
      .update(beats)
      .set({ nodeId: input.nodeId, position: positionBetween(last?.position) })
      .where(eq(beats.id, id))
      .returning()
      .get();
    logChange(tx, { projectId, entityType: 'beat', entityId: id, change: { op: 'move', from: existing.nodeId, to: input.nodeId, status: existing.status } });

    const warnings: string[] = [];
    if (existing.status === 'drafted') warnings.push('This beat is already drafted, so the prose may need to change.');
    if (existing.status === 'published') warnings.push('This beat is published. Readers have already seen the earlier placement.');
    return { beat, warnings };
  });
}

export function deleteBeat(db: Db, id: string, opts: { confirmPublished?: boolean } = {}): void {
  const existing = getBeat(db, id);
  if (existing.status === 'published' && !opts.confirmPublished) {
    throw new ConfirmationRequiredError('This beat is published: readers have already seen it.');
  }
  db.transaction((tx) => {
    const projectId = nodeProjectId(tx, existing.nodeId);
    tx.delete(beats).where(eq(beats.id, id)).run();
    logChange(tx, { projectId, entityType: 'beat', entityId: id, change: { op: 'delete', kind: existing.kind, nodeId: existing.nodeId, status: existing.status } });
  });
}
