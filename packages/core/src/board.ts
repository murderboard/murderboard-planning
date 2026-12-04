/**
 * The murder board at a point in the story, derived from beats and hand-pinned layouts.
 *
 * Timing lives only in beats. A card is on the board from its introduce beat until a retire beat
 * (and may come back with a later introduce). A beat placed at an act means "somewhere in this act",
 * so it only counts once the whole act is behind the chapter you are viewing; the same goes for a
 * chapter-level beat when viewing one of its scenes.
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Beat } from './beats';
import type { Card } from './cards';
import { computeSpans } from './continuity';
import type { Connection, ConnectionBeat } from './connections';
import type { Db } from './db';
import { NotFoundError, ValidationError } from './errors';
import { newId } from './ids';
import { getProjectTree, type StructureNode } from './projects';
import { beats, cards, connectionBeats, connections, layouts, nodes, type BeatAudience } from './schema';

/** active: on the board. resolved: retired but kept on the board in a resolved look. gone: retired and removed (shown only in the overview). */
export type BoardCardState = 'active' | 'resolved' | 'gone';
export type PositionSource = 'pinned' | 'inherited' | 'default';

export interface BoardCard {
  card: Card;
  state: BoardCardState;
  x: number;
  y: number;
  source: PositionSource;
  /** The chapter whose layout supplies an inherited position (null for the overview or a default). */
  inheritedFrom: string | null;
}

export interface BoardConnection {
  connection: Connection;
  /** Where the reader first sees this link, or null while it is hidden. */
  revealedAt: string | null;
}

export interface BoardData {
  /** Null for the overview. */
  scopeNodeId: string | null;
  scopeTitle: string;
  cards: BoardCard[];
  connections: BoardConnection[];
}

const READER_SEES: ReadonlySet<BeatAudience> = new Set<BeatAudience>(['reader', 'both']);

function validateScope(allNodes: StructureNode[], scopeNodeId: string | null): StructureNode | null {
  if (scopeNodeId === null) return null;
  const node = allNodes.find((n) => n.id === scopeNodeId);
  if (!node) throw new NotFoundError('Structure node not found.');
  if (node.kind === 'act') throw new ValidationError('A board layout belongs to a chapter or scene, not an act.');
  return node;
}

interface Event {
  kind: 'introduce' | 'retire';
  start: number;
  position: number;
  display: 'remove' | 'resolved' | null;
}

export async function getBoard(db: Db, projectId: string, scopeNodeId: string | null): Promise<BoardData> {
  const tree = await getProjectTree(db, projectId);
  if (!tree) throw new NotFoundError('Project not found.');

  const allNodes = await db.select().from(nodes).where(eq(nodes.projectId, projectId));
  const scope = validateScope(allNodes, scopeNodeId);
  const spans = computeSpans(allNodes);
  const scopeSpan = scope ? spans.get(scope.id) : undefined;

  const allCards = await db.select().from(cards).where(and(eq(cards.projectId, projectId), eq(cards.hidden, false))).orderBy(asc(cards.id));
  const cardBeats: Beat[] = (await db
      .select({ beat: beats })
      .from(beats)
      .innerJoin(nodes, eq(beats.nodeId, nodes.id))
      .where(and(eq(nodes.projectId, projectId), eq(beats.targetType, 'card'))))
    .map((r) => r.beat)
    .filter((b) => READER_SEES.has(b.audience));
  const allConnections = await db.select().from(connections).where(eq(connections.projectId, projectId)).orderBy(asc(connections.id));
  const connBeats: ConnectionBeat[] = (await db
      .select({ cb: connectionBeats })
      .from(connectionBeats)
      .innerJoin(connections, eq(connectionBeats.connectionId, connections.id))
      .where(eq(connections.projectId, projectId)))
    .map((r) => r.cb);
  const layoutRows = await db.select().from(layouts).where(eq(layouts.projectId, projectId));

  /** Beats that have already happened by the end of the scope. In the overview, everything has. */
  const applicable = (nodeId: string): boolean => {
    if (!scopeSpan) return true;
    const s = spans.get(nodeId);
    return !!s && s.end <= scopeSpan.end;
  };
  const startOf = (nodeId: string) => spans.get(nodeId)?.start ?? 0;

  // 1. Which cards are on the board, and in what state.
  const eventsByCard = new Map<string, Event[]>();
  for (const b of cardBeats) {
    if ((b.kind !== 'introduce' && b.kind !== 'retire') || !applicable(b.nodeId)) continue;
    const list = eventsByCard.get(b.targetId) ?? [];
    list.push({ kind: b.kind, start: startOf(b.nodeId), position: b.position, display: b.retireDisplay });
    eventsByCard.set(b.targetId, list);
  }

  const states = new Map<string, BoardCardState>();
  for (const card of allCards) {
    const events = (eventsByCard.get(card.id) ?? []).sort(
      (a, b) => a.start - b.start || Number(a.kind === 'retire') - Number(b.kind === 'retire') || a.position - b.position,
    );
    const last = events.at(-1);
    if (!last) {
      // Overview shows every card; a chapter shows only cards the reader has met.
      if (!scope) states.set(card.id, 'active');
      continue;
    }
    states.set(card.id, last.kind === 'introduce' ? 'active' : last.display === 'resolved' ? 'resolved' : 'gone');
  }
  const shown = allCards.filter((c) => {
    const s = states.get(c.id);
    return s === 'active' || s === 'resolved' || (!scope && s === 'gone');
  });

  // 2. Where each shown card sits: its own pin, else the nearest earlier chapter's pin, else a default.
  const rowsByCard = new Map<string, typeof layoutRows>();
  for (const row of layoutRows) rowsByCard.set(row.cardId, [...(rowsByCard.get(row.cardId) ?? []), row]);

  const placed = new Map<string, { x: number; y: number; source: PositionSource; inheritedFrom: string | null }>();
  for (const card of shown) {
    const rows = rowsByCard.get(card.id) ?? [];
    if (!scope) {
      const overview = rows.find((r) => r.scopeNodeId === null);
      if (overview) {
        placed.set(card.id, { x: overview.x, y: overview.y, source: 'pinned', inheritedFrom: null });
        continue;
      }
      // No overview pin yet: follow the latest chapter pin so the end-state board starts out sensible.
      const latest = rows.filter((r) => r.scopeNodeId !== null).sort((a, b) => startOf(b.scopeNodeId!) - startOf(a.scopeNodeId!))[0];
      if (latest) placed.set(card.id, { x: latest.x, y: latest.y, source: 'inherited', inheritedFrom: latest.scopeNodeId });
      continue;
    }
    const best = rows
      .filter((r) => r.scopeNodeId !== null && startOf(r.scopeNodeId) <= startOf(scope.id))
      .sort((a, b) => startOf(b.scopeNodeId!) - startOf(a.scopeNodeId!))[0];
    if (best) {
      placed.set(card.id, {
        x: best.x,
        y: best.y,
        source: best.scopeNodeId === scope.id ? 'pinned' : 'inherited',
        inheritedFrom: best.scopeNodeId === scope.id ? null : best.scopeNodeId,
      });
    }
  }

  // 3. New cards land near the cards they connect to, or in a tidy row below everything else.
  const GRID_X = 220;
  const GRID_Y = 150;
  const maxY = Math.max(-GRID_Y + 60, ...[...placed.values()].map((p) => p.y));
  let loose = 0;
  let nudge = 0;
  for (const card of shown) {
    if (placed.has(card.id)) continue;
    const neighbours = allConnections
      .filter((c) => c.fromCardId === card.id || c.toCardId === card.id)
      .map((c) => placed.get(c.fromCardId === card.id ? c.toCardId : c.fromCardId))
      .filter((p): p is NonNullable<typeof p> => !!p);
    if (neighbours.length > 0) {
      const mx = neighbours.reduce((s, p) => s + p.x, 0) / neighbours.length;
      const my = neighbours.reduce((s, p) => s + p.y, 0) / neighbours.length;
      placed.set(card.id, { x: Math.round(mx + GRID_X * 0.9), y: Math.round(my + 40 * nudge++), source: 'default', inheritedFrom: null });
    } else {
      placed.set(card.id, { x: 60 + (loose % 4) * GRID_X, y: maxY + GRID_Y + Math.floor(loose / 4) * GRID_Y, source: 'default', inheritedFrom: null });
      loose++;
    }
  }

  // 4. Connections: reader-visible once revealed and both ends are on the board; the overview shows all.
  const beatsByConn = new Map<string, ConnectionBeat[]>();
  for (const cb of connBeats) beatsByConn.set(cb.connectionId, [...(beatsByConn.get(cb.connectionId) ?? []), cb]);
  const onBoard = new Set(shown.filter((c) => states.get(c.id) !== 'gone').map((c) => c.id));
  const shownIds = new Set(shown.map((c) => c.id));

  const boardConnections: BoardConnection[] = [];
  for (const conn of allConnections) {
    const events = (beatsByConn.get(conn.id) ?? [])
      .filter((cb) => cb.kind === 'introduce' || cb.kind === 'retire')
      .sort((a, b) => startOf(a.nodeId) - startOf(b.nodeId) || Number(a.kind === 'retire') - Number(b.kind === 'retire'));
    const firstIntro = events.find((e) => e.kind === 'introduce');
    const revealedAt = firstIntro?.nodeId ?? null;
    if (!scope) {
      if (shownIds.has(conn.fromCardId) && shownIds.has(conn.toCardId)) boardConnections.push({ connection: conn, revealedAt });
      continue;
    }
    const visibleEvents = events.filter((e) => applicable(e.nodeId));
    const last = visibleEvents.at(-1);
    if (last?.kind === 'introduce' && onBoard.has(conn.fromCardId) && onBoard.has(conn.toCardId)) {
      boardConnections.push({ connection: conn, revealedAt });
    }
  }

  return {
    scopeNodeId,
    scopeTitle: scope ? scope.title : 'Overview',
    cards: shown.map((card) => ({ card, state: states.get(card.id)!, ...placed.get(card.id)! })),
    connections: boardConnections,
  };
}

export interface SetPositionInput {
  projectId: string;
  /** A chapter or scene id, or null for the overview layout. */
  scopeNodeId: string | null;
  cardId: string;
  x: number;
  y: number;
}

async function checkTarget(db: Db, projectId: string, scopeNodeId: string | null, cardId: string) {
  const card = (await db.select().from(cards).where(eq(cards.id, cardId)))[0];
  if (!card) throw new NotFoundError('Card not found.');
  if (card.projectId !== projectId) throw new ValidationError('That card belongs to a different project.');
  if (scopeNodeId !== null) {
    const node = (await db.select().from(nodes).where(eq(nodes.id, scopeNodeId)))[0];
    if (!node) throw new NotFoundError('Structure node not found.');
    if (node.projectId !== projectId) throw new ValidationError('That structure node belongs to a different project.');
    if (node.kind === 'act') throw new ValidationError('A board layout belongs to a chapter or scene, not an act.');
  }
}

const scopeMatch = (scopeNodeId: string | null) => (scopeNodeId === null ? isNull(layouts.scopeNodeId) : eq(layouts.scopeNodeId, scopeNodeId));

/** Pin a card at a position for one scope. Later chapters that inherit from here follow it. */
export async function setCardPosition(db: Db, input: SetPositionInput): Promise<void> {
  if (!Number.isFinite(input.x) || !Number.isFinite(input.y)) throw new ValidationError('"x" and "y" must be numbers.');
  await checkTarget(db, input.projectId, input.scopeNodeId, input.cardId);
  await db.transaction(async (tx) => {
        const existing = (await tx.select().from(layouts).where(and(scopeMatch(input.scopeNodeId), eq(layouts.cardId, input.cardId))))[0];
        if (existing) {
          await tx.update(layouts).set({ x: input.x, y: input.y }).where(eq(layouts.id, existing.id));
        } else {
          await tx.insert(layouts).values({ id: newId(), projectId: input.projectId, scopeNodeId: input.scopeNodeId, cardId: input.cardId, x: input.x, y: input.y });
        }
      });
}

/** Remove a card's pin for one scope so it goes back to inheriting. */
export async function clearCardPosition(db: Db, input: { projectId: string; scopeNodeId: string | null; cardId: string }): Promise<void> {
  await checkTarget(db, input.projectId, input.scopeNodeId, input.cardId);
  await db.delete(layouts).where(and(scopeMatch(input.scopeNodeId), eq(layouts.cardId, input.cardId)));
}
