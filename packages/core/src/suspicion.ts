import { and, eq } from 'drizzle-orm';
import type { Card } from './cards';
import { computeSpans } from './continuity';
import type { Db } from './db';
import { logChange } from './changelog';
import { NotFoundError, ValidationError, assertOneOf } from './errors';
import type { StructureNode } from './projects';
import { SUSPICION_LEVELS, cards, nodes, suspicion, type SuspicionLevel } from './schema';

export type SuspicionRow = typeof suspicion.$inferSelect;

export interface SuspicionAt {
  cardId: string;
  level: SuspicionLevel;
  note: string | null;
  /** The chapter that last set it, or null when it is still the default. */
  setAtNodeId: string | null;
  /** True when this chapter itself sets a new level. */
  changesHere: boolean;
}

/**
 * Suspicion as of a chapter. Hand-set per chapter and carried forward, like layouts: a chapter
 * without its own row keeps the level from the nearest earlier chapter. Suspects with no rows
 * are "unsuspected". In the overview this is the level at the end of the story.
 */
export function suspicionAt(allNodes: StructureNode[], allCards: Pick<Card, 'id' | 'type'>[], rows: SuspicionRow[], scopeNodeId: string | null): SuspicionAt[] {
  const spans = computeSpans(allNodes);
  const start = (id: string) => spans.get(id)?.start ?? 0;
  const limit = scopeNodeId === null ? Number.POSITIVE_INFINITY : start(scopeNodeId);
  const byCard = new Map<string, SuspicionRow[]>();
  for (const r of rows) byCard.set(r.cardId, [...(byCard.get(r.cardId) ?? []), r]);

  const out: SuspicionAt[] = [];
  for (const card of allCards) {
    const mine = (byCard.get(card.id) ?? []).sort((a, b) => start(a.nodeId) - start(b.nodeId));
    const current = mine.filter((r) => start(r.nodeId) <= limit).at(-1);
    if (!current) {
      if (card.type === 'suspect') out.push({ cardId: card.id, level: 'unsuspected', note: null, setAtNodeId: null, changesHere: false });
      continue;
    }
    out.push({ cardId: card.id, level: current.level, note: current.note, setAtNodeId: current.nodeId, changesHere: scopeNodeId !== null && current.nodeId === scopeNodeId });
  }
  return out;
}

export async function getSuspicion(db: Db, projectId: string, scopeNodeId: string | null): Promise<SuspicionAt[]> {
  const allNodes = await db.select().from(nodes).where(eq(nodes.projectId, projectId));
  if (scopeNodeId !== null && !allNodes.some((n) => n.id === scopeNodeId)) throw new NotFoundError('Structure node not found.');
  const allCards = await db.select().from(cards).where(and(eq(cards.projectId, projectId), eq(cards.hidden, false)));
  const rows = (await db.select({ s: suspicion }).from(suspicion).innerJoin(cards, eq(suspicion.cardId, cards.id)).where(and(eq(cards.projectId, projectId), eq(cards.hidden, false)))).map((r) => r.s);
  return suspicionAt(allNodes, allCards, rows, scopeNodeId);
}

/** Set how suspicious a card is as of a chapter or scene. Replaces any level already set there. */
export async function setSuspicion(db: Db, input: { cardId: string; nodeId: string; level: SuspicionLevel; note?: string | null }): Promise<SuspicionRow> {
  assertOneOf(input.level, SUSPICION_LEVELS, 'level');
  const card = (await db.select().from(cards).where(eq(cards.id, input.cardId)))[0];
  if (!card) throw new NotFoundError('Card not found.');
  const node = (await db.select().from(nodes).where(eq(nodes.id, input.nodeId)))[0];
  if (!node) throw new NotFoundError('Structure node not found.');
  if (node.projectId !== card.projectId) throw new ValidationError('That structure node belongs to a different project.');
  if (node.kind === 'act') throw new ValidationError('Suspicion is set at a chapter or scene, not an act.');
  const note = input.note?.trim() || null;
  return await db.transaction(async (tx) => {
      const existing = (await tx.select().from(suspicion).where(and(eq(suspicion.cardId, input.cardId), eq(suspicion.nodeId, input.nodeId))))[0];
      const row = existing
        ? (await tx.update(suspicion).set({ level: input.level, note }).where(and(eq(suspicion.cardId, input.cardId), eq(suspicion.nodeId, input.nodeId))).returning())[0]!
        : (await tx.insert(suspicion).values({ cardId: input.cardId, nodeId: input.nodeId, level: input.level, note }).returning())[0]!;
      await logChange(tx, { projectId: card.projectId, entityType: 'suspicion', entityId: card.id, change: { op: 'set', nodeId: input.nodeId, level: input.level, was: existing?.level ?? null } });
      return row;
    });
}

export async function clearSuspicion(db: Db, input: { cardId: string; nodeId: string }): Promise<void> {
  const card = (await db.select().from(cards).where(eq(cards.id, input.cardId)))[0];
  if (!card) throw new NotFoundError('Card not found.');
  await db.transaction(async (tx) => {
        await tx.delete(suspicion).where(and(eq(suspicion.cardId, input.cardId), eq(suspicion.nodeId, input.nodeId)));
        await logChange(tx, { projectId: card.projectId, entityType: 'suspicion', entityId: card.id, change: { op: 'clear', nodeId: input.nodeId } });
      });
}
