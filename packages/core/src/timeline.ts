import { asc, eq } from 'drizzle-orm';
import type { Db } from './db';
import { logChange } from './changelog';
import { NotFoundError, ValidationError, requireText } from './errors';
import { newId } from './ids';
import { positionBetween } from './positions';
import { cards, projects, timelineEventCards, timelineEvents } from './schema';

export type TimelineEvent = typeof timelineEvents.$inferSelect;
export interface TimelineEntry {
  event: TimelineEvent;
  cardIds: string[];
}

export async function listTimeline(db: Db, projectId: string): Promise<TimelineEntry[]> {
  const events = await db.select().from(timelineEvents).where(eq(timelineEvents.projectId, projectId)).orderBy(asc(timelineEvents.position), asc(timelineEvents.id));
  const links = (await db.select({ l: timelineEventCards }).from(timelineEventCards).innerJoin(timelineEvents, eq(timelineEventCards.eventId, timelineEvents.id)).where(eq(timelineEvents.projectId, projectId))).map((r) => r.l);
  return events.map((event) => ({ event, cardIds: links.filter((l) => l.eventId === event.id).map((l) => l.cardId).sort() }));
}

async function checkCards(db: Pick<Db, 'select'>, projectId: string, cardIds: string[]) {
  for (const id of cardIds) {
    const c = (await db.select().from(cards).where(eq(cards.id, id)))[0];
    if (!c) throw new NotFoundError('Card not found.');
    if (c.projectId !== projectId) throw new ValidationError('That card belongs to a different project.');
  }
}

export interface TimelineInput {
  whenLabel: string;
  /** What the public (and reader) believe happened. */
  publicVersion?: string | null;
  /** What really happened. */
  trueVersion?: string | null;
  cardIds?: string[];
}

export async function createTimelineEvent(db: Db, projectId: string, input: TimelineInput & { afterId?: string | null }): Promise<TimelineEntry> {
  const whenLabel = requireText(input.whenLabel, 'whenLabel');
  const cardIds = [...new Set(input.cardIds ?? [])];
  return await db.transaction(async (tx) => {
      if (!(await tx.select().from(projects).where(eq(projects.id, projectId)))[0]) throw new NotFoundError('Project not found.');
      await checkCards(tx, projectId, cardIds);
      const all = await tx.select().from(timelineEvents).where(eq(timelineEvents.projectId, projectId)).orderBy(asc(timelineEvents.position), asc(timelineEvents.id));
      let position: number;
      if (input.afterId) {
        const i = all.findIndex((e) => e.id === input.afterId);
        if (i === -1) throw new ValidationError('"afterId" is not an event in this project.');
        position = positionBetween(all[i]!.position, all[i + 1]?.position);
      } else {
        position = positionBetween(all.at(-1)?.position);
      }
      const event = (await tx.insert(timelineEvents).values({ id: newId(), projectId, position, whenLabel, publicVersion: input.publicVersion?.trim() || null, trueVersion: input.trueVersion?.trim() || null }).returning())[0]!;
      for (const cardId of cardIds) await tx.insert(timelineEventCards).values({ eventId: event.id, cardId });
      await logChange(tx, { projectId, entityType: 'timeline_event', entityId: event.id, change: { op: 'create', whenLabel } });
      return { event, cardIds: cardIds.sort() };
    });
}

export async function updateTimelineEvent(db: Db, id: string, patch: Partial<TimelineInput>): Promise<TimelineEntry> {
  const existing = (await db.select().from(timelineEvents).where(eq(timelineEvents.id, id)))[0];
  if (!existing) throw new NotFoundError('Timeline event not found.');
  const set: Partial<typeof timelineEvents.$inferInsert> = {};
  if (patch.whenLabel !== undefined) set.whenLabel = requireText(patch.whenLabel, 'whenLabel');
  for (const key of ['publicVersion', 'trueVersion'] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (v !== null && typeof v !== 'string') throw new ValidationError(`"${key}" must be text or null.`);
    set[key] = v?.trim() || null;
  }
  return await db.transaction(async (tx) => {
      if (patch.cardIds) await checkCards(tx, existing.projectId, patch.cardIds);
      const event = Object.keys(set).length ? (await tx.update(timelineEvents).set(set).where(eq(timelineEvents.id, id)).returning())[0]! : existing;
      if (patch.cardIds) {
        await tx.delete(timelineEventCards).where(eq(timelineEventCards.eventId, id));
        for (const cardId of new Set(patch.cardIds)) await tx.insert(timelineEventCards).values({ eventId: id, cardId });
      }
      const cardIds = (await tx.select().from(timelineEventCards).where(eq(timelineEventCards.eventId, id))).map((l) => l.cardId).sort();
      await logChange(tx, { projectId: existing.projectId, entityType: 'timeline_event', entityId: id, change: { op: 'update', patch: { ...set, cardIds: patch.cardIds } } });
      return { event, cardIds };
    });
}

export async function deleteTimelineEvent(db: Db, id: string): Promise<void> {
  const existing = (await db.select().from(timelineEvents).where(eq(timelineEvents.id, id)))[0];
  if (!existing) throw new NotFoundError('Timeline event not found.');
  await db.transaction(async (tx) => {
        await tx.delete(timelineEvents).where(eq(timelineEvents.id, id));
        await logChange(tx, { projectId: existing.projectId, entityType: 'timeline_event', entityId: id, change: { op: 'delete', whenLabel: existing.whenLabel } });
      });
}

/** Swap an event one place earlier or later. */
export async function moveTimelineEvent(db: Db, id: string, direction: 'earlier' | 'later'): Promise<void> {
  const existing = (await db.select().from(timelineEvents).where(eq(timelineEvents.id, id)))[0];
  if (!existing) throw new NotFoundError('Timeline event not found.');
  const all = await db.select().from(timelineEvents).where(eq(timelineEvents.projectId, existing.projectId)).orderBy(asc(timelineEvents.position), asc(timelineEvents.id));
  const i = all.findIndex((e) => e.id === id);
  let position: number | undefined;
  if (direction === 'earlier' && i > 0) position = positionBetween(all[i - 2]?.position, all[i - 1]!.position);
  if (direction === 'later' && i < all.length - 1) position = positionBetween(all[i + 1]!.position, all[i + 2]?.position);
  if (position !== undefined) await db.update(timelineEvents).set({ position }).where(eq(timelineEvents.id, id));
}
