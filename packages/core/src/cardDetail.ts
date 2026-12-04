import { asc, eq, or } from 'drizzle-orm';
import type { Beat } from './beats';
import type { Card, Fact } from './cards';
import type { Connection } from './connections';
import { computeSpans, type AttentionItem } from './continuity';
import type { Db } from './db';
import { NotFoundError } from './errors';
import { getPlanner } from './planner';
import { beats, cards, connectionBeats, connections, facts, nodes, suspicion, type SuspicionLevel } from './schema';

export interface TimelineBeat {
  beat: Beat;
  nodeTitle: string;
}

export interface CardDetail {
  card: Card;
  /** Beats on the card itself, in story order. */
  beats: TimelineBeat[];
  facts: { fact: Fact; beats: TimelineBeat[] }[];
  connections: { connection: Connection; otherCardId: string; otherName: string; direction: 'out' | 'in'; revealedAt: string | null; revealedAtTitle: string | null }[];
  /** Hand-set suspicion, in story order. */
  suspicion: { nodeId: string; nodeTitle: string; level: SuspicionLevel; note: string | null }[];
  attention: AttentionItem[];
}

/** Everything the card drawer shows. Includes private notes and true readings: planning view only. */
export async function getCardDetail(db: Db, cardId: string): Promise<CardDetail> {
  const card = (await db.select().from(cards).where(eq(cards.id, cardId)))[0];
  if (!card) throw new NotFoundError('Card not found.');

  const allNodes = await db.select().from(nodes).where(eq(nodes.projectId, card.projectId));
  const spans = computeSpans(allNodes);
  const title = (id: string) => allNodes.find((n) => n.id === id)?.title ?? '';
  const timeline = (list: Beat[]): TimelineBeat[] =>
    [...list].sort((a, b) => (spans.get(a.nodeId)?.start ?? 0) - (spans.get(b.nodeId)?.start ?? 0) || a.position - b.position).map((beat) => ({ beat, nodeTitle: title(beat.nodeId) }));

  const cardFacts = await db.select().from(facts).where(eq(facts.cardId, cardId)).orderBy(asc(facts.position), asc(facts.id));
  const planner = await getPlanner(db, card.projectId);
  const byTarget = (type: 'card' | 'fact', id: string) => planner.beats.filter((b) => b.targetType === type && b.targetId === id);

  const conns = await db.select().from(connections).where(or(eq(connections.fromCardId, cardId), eq(connections.toCardId, cardId))).orderBy(asc(connections.id));
  const names = new Map(planner.cards.map((c) => [c.card.id, c.card.name]));
  const reveals = await db.select().from(connectionBeats).where(eq(connectionBeats.kind, 'introduce'));

  const factIds = new Set(cardFacts.map((f) => f.id));
  return {
    card,
    beats: timeline(byTarget('card', cardId)),
    facts: cardFacts.map((fact) => ({ fact, beats: timeline(byTarget('fact', fact.id)) })),
    connections: conns.map((connection) => {
      const out = connection.fromCardId === cardId;
      const otherCardId = out ? connection.toCardId : connection.fromCardId;
      const reveal = reveals.filter((r) => r.connectionId === connection.id).sort((a, b) => (spans.get(a.nodeId)?.start ?? 0) - (spans.get(b.nodeId)?.start ?? 0))[0];
      return { connection, otherCardId, otherName: names.get(otherCardId) ?? '', direction: out ? ('out' as const) : ('in' as const), revealedAt: reveal?.nodeId ?? null, revealedAtTitle: reveal ? title(reveal.nodeId) : null };
    }),
    suspicion: (await db.select().from(suspicion).where(eq(suspicion.cardId, cardId))).sort((a, b) => (spans.get(a.nodeId)?.start ?? 0) - (spans.get(b.nodeId)?.start ?? 0)).map((s) => ({ nodeId: s.nodeId, nodeTitle: title(s.nodeId), level: s.level, note: s.note })),
    attention: planner.attention.filter((a) => (a.targetType === 'card' && a.targetId === cardId) || (a.targetType === 'fact' && factIds.has(a.targetId))),
  };
}
