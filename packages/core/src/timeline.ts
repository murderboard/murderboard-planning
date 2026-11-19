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

export function listTimeline(db: Db, projectId: string): TimelineEntry[] {
  const events = db.select().from(timelineEvents).where(eq(timelineEvents.projectId, projectId)).orderBy(asc(timelineEvents.position), asc(timelineEvents.id)).all();
  const links = db.select({ l: timelineEventCards }).from(timelineEventCards).innerJoin(timelineEvents, eq(timelineEventCards.eventId, timelineEvents.id)).where(eq(timelineEvents.projectId, projectId)).all().map((r) => r.l);
  return events.map((event) => ({ event, cardIds: links.filter((l) => l.eventId === event.id).map((l) => l.cardId).sort() }));
}

function checkCards(db: Pick<Db, 'select'>, projectId: string, cardIds: string[]) {
  for (const id of cardIds) {
    const c = db.select().from(cards).where(eq(cards.id, id)).get();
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

export function createTimelineEvent(db: Db, projectId: string, input: TimelineInput & { afterId?: string | null }): TimelineEntry {
  const whenLabel = requireText(input.whenLabel, 'whenLabel');
  const cardIds = [...new Set(input.cardIds ?? [])];
  return db.transaction((tx) => {
    if (!tx.select().from(projects).where(eq(projects.id, projectId)).get()) throw new NotFoundError('Project not found.');
    checkCards(tx, projectId, cardIds);
    const all = tx.select().from(timelineEvents).where(eq(timelineEvents.projectId, projectId)).orderBy(asc(timelineEvents.position), asc(timelineEvents.id)).all();
    let position: number;
    if (input.afterId) {
      const i = all.findIndex((e) => e.id === input.afterId);
      if (i === -1) throw new ValidationError('"afterId" is not an event in this project.');
      position = positionBetween(all[i]!.position, all[i + 1]?.position);
    } else {
      position = positionBetween(all.at(-1)?.position);
    }
    const event = tx.insert(timelineEvents).values({ id: newId(), projectId, position, whenLabel, publicVersion: input.publicVersion?.trim() || null, trueVersion: input.trueVersion?.trim() || null }).returning().get();
    for (const cardId of cardIds) tx.insert(timelineEventCards).values({ eventId: event.id, cardId }).run();
    logChange(tx, { projectId, entityType: 'timeline_event', entityId: event.id, change: { op: 'create', whenLabel } });
    return { event, cardIds: cardIds.sort() };
  });
}

export function updateTimelineEvent(db: Db, id: string, patch: Partial<TimelineInput>): TimelineEntry {
  const existing = db.select().from(timelineEvents).where(eq(timelineEvents.id, id)).get();
  if (!existing) throw new NotFoundError('Timeline event not found.');
  const set: Partial<typeof timelineEvents.$inferInsert> = {};
  if (patch.whenLabel !== undefined) set.whenLabel = requireText(patch.whenLabel, 'whenLabel');
  for (const key of ['publicVersion', 'trueVersion'] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (v !== null && typeof v !== 'string') throw new ValidationError(`"${key}" must be text or null.`);
    set[key] = v?.trim() || null;
  }
  return db.transaction((tx) => {
    if (patch.cardIds) checkCards(tx, existing.projectId, patch.cardIds);
    const event = Object.keys(set).length ? tx.update(timelineEvents).set(set).where(eq(timelineEvents.id, id)).returning().get() : existing;
    if (patch.cardIds) {
      tx.delete(timelineEventCards).where(eq(timelineEventCards.eventId, id)).run();
      for (const cardId of new Set(patch.cardIds)) tx.insert(timelineEventCards).values({ eventId: id, cardId }).run();
    }
    const cardIds = tx.select().from(timelineEventCards).where(eq(timelineEventCards.eventId, id)).all().map((l) => l.cardId).sort();
    logChange(tx, { projectId: existing.projectId, entityType: 'timeline_event', entityId: id, change: { op: 'update', patch: { ...set, cardIds: patch.cardIds } } });
    return { event, cardIds };
  });
}

export function deleteTimelineEvent(db: Db, id: string): void {
  const existing = db.select().from(timelineEvents).where(eq(timelineEvents.id, id)).get();
  if (!existing) throw new NotFoundError('Timeline event not found.');
  db.transaction((tx) => {
    tx.delete(timelineEvents).where(eq(timelineEvents.id, id)).run();
    logChange(tx, { projectId: existing.projectId, entityType: 'timeline_event', entityId: id, change: { op: 'delete', whenLabel: existing.whenLabel } });
  });
}

/** Swap an event one place earlier or later. */
export function moveTimelineEvent(db: Db, id: string, direction: 'earlier' | 'later'): void {
  const existing = db.select().from(timelineEvents).where(eq(timelineEvents.id, id)).get();
  if (!existing) throw new NotFoundError('Timeline event not found.');
  const all = db.select().from(timelineEvents).where(eq(timelineEvents.projectId, existing.projectId)).orderBy(asc(timelineEvents.position), asc(timelineEvents.id)).all();
  const i = all.findIndex((e) => e.id === id);
  let position: number | undefined;
  if (direction === 'earlier' && i > 0) position = positionBetween(all[i - 2]?.position, all[i - 1]!.position);
  if (direction === 'later' && i < all.length - 1) position = positionBetween(all[i + 1]!.position, all[i + 2]?.position);
  if (position !== undefined) db.update(timelineEvents).set({ position }).where(eq(timelineEvents.id, id)).run();
}
