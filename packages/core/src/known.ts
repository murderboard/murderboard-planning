/**
 * "What do we know at chapter N", derived from beats.
 *
 * Whose knowledge: the reader hears beats marked reader or both; the protagonist hears protagonist or both.
 * What counts as already known: beats placed at or before the end of the chosen chapter. A beat placed at an
 * act means "somewhere in this act", so it counts from the act's last chapter on.
 * Only a safe projection is returned: never true readings that no beat has revealed, fact tags, or private notes.
 * What a fact says: its surface text until a reframe or resolve beat reveals more; a beat's own text, when set,
 * wins. The true reading is only ever emitted once a reframe or resolve beat has revealed it.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { Beat } from './beats';
import type { BoardCardState } from './board';
import type { Card, Fact } from './cards';
import { computeSpans } from './continuity';
import type { Connection, ConnectionBeat } from './connections';
import type { Db } from './db';
import { NotFoundError, ValidationError } from './errors';
import { getProjectTree, type StructureNode } from './projects';
import { beats, cards, connectionBeats, connections, facts, nodes, type BeatAudience, type BeatKind } from './schema';

export type Audience = 'reader' | 'protagonist';
export type KnownPhase = 'planted' | 'known' | 'reframed' | 'resolved';

/** The parts of a card an audience may see. No private notes, canon status or other planning fields. */
export interface KnownCardInfo {
  id: string;
  type: Card['type'];
  name: string;
  aliases: string[];
  image: string | null;
}

export interface KnownFact {
  factId: string;
  phase: KnownPhase;
  /** What this audience has been told, as of the chapter. */
  text: string;
  /** Where it first reached them. */
  sinceNodeId: string;
  /** Where it last changed. */
  lastNodeId: string;
}

export interface KnownCard {
  card: KnownCardInfo;
  state: BoardCardState;
  facts: KnownFact[];
}

export interface KnownConnection {
  id: string;
  type: Connection['type'];
  label: string | null;
  fromCardId: string;
  toCardId: string;
  fromName: string;
  toName: string;
  revealedAt: string;
}

export interface KnownChange {
  beatId: string;
  kind: BeatKind;
  cardId: string;
  cardName: string;
  factId: string | null;
  text: string;
  nodeId: string;
  nodeTitle: string;
  /** True when the beat is placed at a larger part (an act) that only finished at this chapter. */
  broad: boolean;
}

export interface KnownData {
  scopeNodeId: string | null;
  scopeTitle: string;
  audience: Audience;
  cards: KnownCard[];
  connections: KnownConnection[];
  /** Beats that landed in this chapter (or its scenes). Empty for the overview. */
  changes: KnownChange[];
}

const HEARS: Record<Audience, ReadonlySet<BeatAudience>> = {
  reader: new Set<BeatAudience>(['reader', 'both']),
  protagonist: new Set<BeatAudience>(['protagonist', 'both']),
};

const KIND_RANK: Record<BeatKind, number> = { introduce: 0, plant: 1, surface: 2, reframe: 3, resolve: 4, retire: 5 };
const PHASE: Partial<Record<BeatKind, KnownPhase>> = { introduce: 'known', surface: 'known', plant: 'planted', reframe: 'reframed', resolve: 'resolved' };

/** The text a beat gives its audience about a fact. Only reframe and resolve may reveal the true reading. */
export function beatText(beat: Pick<Beat, 'kind' | 'readerText'>, fact: Pick<Fact, 'surfaceText' | 'trueText'>): string {
  const own = beat.readerText?.trim();
  if (own) return own;
  return (beat.kind === 'reframe' || beat.kind === 'resolve' ? fact.trueText : null) ?? fact.surfaceText;
}

export interface ScopeView {
  scope: StructureNode | null;
  /** Has everything placed at this node already happened by the end of the scope? */
  applicable: (nodeId: string) => boolean;
  /** The node is the scope itself or inside it. */
  isHere: (nodeId: string) => boolean;
  startOf: (nodeId: string) => number;
}

export function makeScopeView(allNodes: StructureNode[], scopeNodeId: string | null): ScopeView {
  const spans = computeSpans(allNodes);
  const scope = scopeNodeId === null ? null : (allNodes.find((n) => n.id === scopeNodeId) ?? null);
  if (scopeNodeId !== null && !scope) throw new NotFoundError('Structure node not found.');
  const s = scope ? spans.get(scope.id) : undefined;
  return {
    scope,
    applicable: (id) => {
      if (!s) return true;
      const n = spans.get(id);
      return !!n && n.end <= s.end;
    },
    isHere: (id) => {
      if (!s) return false;
      const n = spans.get(id);
      return !!n && n.start >= s.start && n.end <= s.end;
    },
    startOf: (id) => spans.get(id)?.start ?? 0,
  };
}

export async function getKnown(db: Db, projectId: string, scopeNodeId: string | null, audience: Audience): Promise<KnownData> {
  if (audience !== 'reader' && audience !== 'protagonist') throw new ValidationError('"audience" must be "reader" or "protagonist".');
  if (!await getProjectTree(db, projectId)) throw new NotFoundError('Project not found.');

  const allNodes = await db.select().from(nodes).where(eq(nodes.projectId, projectId));
  const view = makeScopeView(allNodes, scopeNodeId);
  const nodeTitle = (id: string) => allNodes.find((n) => n.id === id)?.title ?? '';

  const allCards = await db.select().from(cards).where(and(eq(cards.projectId, projectId), eq(cards.hidden, false))).orderBy(asc(cards.id));
  const allFacts = (await db.select({ f: facts }).from(facts).innerJoin(cards, eq(facts.cardId, cards.id)).where(and(eq(cards.projectId, projectId), eq(cards.hidden, false))).orderBy(asc(facts.position), asc(facts.id))).map((r) => r.f);
  const heard: Beat[] = (await db
      .select({ b: beats })
      .from(beats)
      .innerJoin(nodes, eq(beats.nodeId, nodes.id))
      .where(eq(nodes.projectId, projectId)))
    .map((r) => r.b)
    .filter((b) => HEARS[audience].has(b.audience) && view.applicable(b.nodeId));

  const order = (a: Beat, b: Beat) => view.startOf(a.nodeId) - view.startOf(b.nodeId) || KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.position - b.position;
  const cardBeats = new Map<string, Beat[]>();
  const factBeats = new Map<string, Beat[]>();
  for (const b of heard) {
    const map = b.targetType === 'card' ? cardBeats : factBeats;
    map.set(b.targetId, [...(map.get(b.targetId) ?? []), b]);
  }

  const factsByCard = new Map<string, Fact[]>();
  for (const f of allFacts) factsByCard.set(f.cardId, [...(factsByCard.get(f.cardId) ?? []), f]);

  const knownCards: KnownCard[] = [];
  for (const card of allCards) {
    const events = (cardBeats.get(card.id) ?? []).filter((b) => b.kind === 'introduce' || b.kind === 'retire').sort(order);
    if (!events.some((e) => e.kind === 'introduce')) continue;
    const last = events.at(-1)!;
    const state: BoardCardState = last.kind === 'introduce' ? 'active' : last.retireDisplay === 'resolved' ? 'resolved' : 'gone';

    const knownFacts: KnownFact[] = [];
    for (const fact of factsByCard.get(card.id) ?? []) {
      const seq = (factBeats.get(fact.id) ?? []).filter((b) => PHASE[b.kind]).sort(order);
      const first = seq[0];
      const latest = seq.at(-1);
      if (!first || !latest) continue;
      knownFacts.push({ factId: fact.id, phase: PHASE[latest.kind]!, text: beatText(latest, fact), sinceNodeId: first.nodeId, lastNodeId: latest.nodeId });
    }
    knownCards.push({ card: { id: card.id, type: card.type, name: card.name, aliases: card.aliases, image: card.image }, state, facts: knownFacts });
  }

  const known = new Set(knownCards.map((k) => k.card.id));
  const nameOf = new Map(allCards.map((c) => [c.id, c.name]));
  const allConns = await db.select().from(connections).where(eq(connections.projectId, projectId)).orderBy(asc(connections.id));
  const connBeats: ConnectionBeat[] = (await db.select({ cb: connectionBeats }).from(connectionBeats).innerJoin(connections, eq(connectionBeats.connectionId, connections.id)).where(eq(connections.projectId, projectId))).map((r) => r.cb);
  const knownConns: KnownConnection[] = [];
  for (const conn of allConns) {
    if (!known.has(conn.fromCardId) || !known.has(conn.toCardId)) continue;
    const events = connBeats
      .filter((cb) => cb.connectionId === conn.id && (cb.kind === 'introduce' || cb.kind === 'retire') && view.applicable(cb.nodeId))
      .sort((a, b) => view.startOf(a.nodeId) - view.startOf(b.nodeId) || Number(a.kind === 'retire') - Number(b.kind === 'retire'));
    const last = events.at(-1);
    if (last?.kind !== 'introduce') continue;
    knownConns.push({ id: conn.id, type: conn.type, label: conn.label, fromCardId: conn.fromCardId, toCardId: conn.toCardId, fromName: nameOf.get(conn.fromCardId) ?? '', toName: nameOf.get(conn.toCardId) ?? '', revealedAt: events.find((e) => e.kind === 'introduce')!.nodeId });
  }

  // What landed in this chapter: beats here or in its scenes, plus act-level beats that only became certain now.
  const changes: KnownChange[] = [];
  const scope = view.scope;
  if (scope) {
    const factById = new Map(allFacts.map((f) => [f.id, f]));
    const spans = computeSpans(allNodes);
    const scopeSpan = spans.get(scope.id)!;
    for (const b of [...heard].sort(order)) {
      const sp = spans.get(b.nodeId)!;
      const here = view.isHere(b.nodeId);
      const closesNow = !here && sp.start <= scopeSpan.start && sp.end === scopeSpan.end;
      if (!here && !closesNow) continue;
      const fact = b.targetType === 'fact' ? factById.get(b.targetId) : undefined;
      const card = allCards.find((c) => c.id === (fact ? fact.cardId : b.targetId));
      if (!card) continue;
      changes.push({ beatId: b.id, kind: b.kind, cardId: card.id, cardName: card.name, factId: fact?.id ?? null, text: fact ? beatText(b, fact) : (b.readerText?.trim() ?? ''), nodeId: b.nodeId, nodeTitle: nodeTitle(b.nodeId), broad: !here });
    }
  }

  return { scopeNodeId, scopeTitle: scope ? scope.title : 'Whole story', audience, cards: knownCards, connections: knownConns, changes };
}
