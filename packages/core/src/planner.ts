import { and, asc, eq } from 'drizzle-orm';
import type { Beat } from './beats';
import type { Card, Fact } from './cards';
import { checkContinuity, type AttentionItem } from './continuity';
import type { Db } from './db';
import { NotFoundError } from './errors';
import { getProjectTree, type NodeTree, type Project, type StructureNode } from './projects';
import { beats, cards, facts, nodes, suspicion } from './schema';

export interface PlannerColumn {
  node: StructureNode;
  /** 0 for an act, 1 for a chapter, 2 for a scene. */
  depth: number;
}

export interface PlannerCard {
  card: Card;
  facts: Fact[];
}

/** Everything the beat planner needs in one go. */
export interface PlannerData {
  project: Project;
  structure: NodeTree[];
  /** The structure flattened in story order: one grid column per node. */
  columns: PlannerColumn[];
  /** Cards in this story. Hidden cards are left out here and listed in `hiddenCards`. */
  cards: PlannerCard[];
  /** Cards kept for reference but hidden from the story. */
  hiddenCards: Card[];
  beats: Beat[];
  attention: AttentionItem[];
}

function flatten(trees: NodeTree[], depth = 0): PlannerColumn[] {
  return trees.flatMap((t) => [{ node: t.node, depth }, ...flatten(t.children, depth + 1)]);
}

export async function getPlanner(db: Db, projectId: string): Promise<PlannerData> {
  const tree = await getProjectTree(db, projectId);
  if (!tree) throw new NotFoundError('Project not found.');

  const allNodes = await db.select().from(nodes).where(eq(nodes.projectId, projectId));
  const everyCard = await db.select().from(cards).where(eq(cards.projectId, projectId)).orderBy(asc(cards.id));
  const allCards = everyCard.filter((c) => !c.hidden);
  const hiddenCards = everyCard.filter((c) => c.hidden);
  const allFacts = (await db
      .select({ fact: facts })
      .from(facts)
      .innerJoin(cards, eq(facts.cardId, cards.id))
      .where(and(eq(cards.projectId, projectId), eq(cards.hidden, false)))
      .orderBy(asc(facts.position), asc(facts.id)))
    .map((r) => r.fact);
  const visibleCards = new Set(allCards.map((c) => c.id));
  const visibleFacts = new Set(allFacts.map((f) => f.id));
  const allBeats = (await db
      .select({ beat: beats })
      .from(beats)
      .innerJoin(nodes, eq(beats.nodeId, nodes.id))
      .where(eq(nodes.projectId, projectId))
      .orderBy(asc(beats.position), asc(beats.id)))
    .map((r) => r.beat)
    .filter((b) => (b.targetType === 'card' ? visibleCards : visibleFacts).has(b.targetId));

  const allSuspicion = (await db.select({ s: suspicion }).from(suspicion).innerJoin(cards, eq(suspicion.cardId, cards.id)).where(and(eq(cards.projectId, projectId), eq(cards.hidden, false)))).map((r) => r.s);

  const factsByCard = new Map<string, Fact[]>();
  for (const f of allFacts) factsByCard.set(f.cardId, [...(factsByCard.get(f.cardId) ?? []), f]);

  return {
    project: tree.project,
    structure: tree.structure,
    columns: flatten(tree.structure),
    cards: allCards.map((card) => ({ card, facts: factsByCard.get(card.id) ?? [] })),
    hiddenCards,
    beats: allBeats,
    attention: checkContinuity({ nodes: allNodes, cards: allCards, facts: allFacts, beats: allBeats, suspicion: allSuspicion }),
  };
}
