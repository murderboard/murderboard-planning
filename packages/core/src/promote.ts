import { and, desc, eq } from 'drizzle-orm';
import type { Db } from './db';
import { logChange } from './changelog';
import { getCard, getFact, type Card } from './cards';
import { type Connection } from './connections';
import { ConfirmationRequiredError, ValidationError, assertOneOf } from './errors';
import { newId } from './ids';
import { positionBetween } from './positions';
import { getProjectTree, type NodeTree } from './projects';
import { CARD_TYPES, beats, cards, connectionBeats, connections, facts, type CardType } from './schema';

export interface PromoteFactInput {
  /** Name for the new card. Defaults to the start of the fact's surface text. */
  name?: string;
  /** Defaults to `finding`. */
  type?: CardType;
  /** Moving a fact readers have already seen changes which card it shows under; that needs confirming. */
  confirmPublished?: boolean;
}

export interface PromoteFactResult {
  card: Card;
  connection: Connection;
}

const NAME_LIMIT = 60;

/** A card name from a fact's text: the whole thing if short, otherwise cut at a word boundary. */
export function nameFromFact(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  if (clean.length <= NAME_LIMIT) return clean;
  const cut = clean.slice(0, NAME_LIMIT);
  const space = cut.lastIndexOf(' ');
  return (space > 20 ? cut.slice(0, space) : cut).replace(/[,;:]+$/, '');
}

function storyOrder(trees: NodeTree[]): string[] {
  return trees.flatMap((t) => [t.node.id, ...storyOrder(t.children)]);
}

/**
 * Turn a fact into a card of its own, for a finding big enough to sit on the board.
 *
 * The fact moves onto the new card with its readings and beats, so nothing is placed twice. The new card is
 * introduced where the fact first shows up, to the same audience, and gets a connection back to the card the fact
 * came from, revealed at that same point. A fact with no beats yet gives a card with no placement and a hidden
 * connection, ready to place.
 */
export async function promoteFact(db: Db, factId: string, input: PromoteFactInput = {}): Promise<PromoteFactResult> {
  const fact = await getFact(db, factId);
  const parent = await getCard(db, fact.cardId);
  const type = input.type ?? 'finding';
  assertOneOf(type, CARD_TYPES, 'type');
  const name = input.name === undefined ? nameFromFact(fact.surfaceText) : input.name.trim();
  if (!name) throw new ValidationError('"name" is required.');

  const factBeats = await db.select().from(beats).where(and(eq(beats.targetType, 'fact'), eq(beats.targetId, factId)));
  const published = factBeats.filter((b) => b.status === 'published').length;
  if (published > 0 && !input.confirmPublished) {
    throw new ConfirmationRequiredError(
      `${published} published beat${published === 1 ? '' : 's'} involve this fact. Readers have already seen it under "${parent.name}".`,
    );
  }

  const order = storyOrder((await getProjectTree(db, parent.projectId))?.structure ?? []);
  const rank = (nodeId: string) => {
    const i = order.indexOf(nodeId);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  const first = [...factBeats].sort((a, b) => rank(a.nodeId) - rank(b.nodeId) || a.position - b.position)[0];

  return await db.transaction(async (tx) => {
      const card = (await tx.insert(cards).values({ id: newId(), projectId: parent.projectId, type, name }).returning())[0]!;
      await tx.update(facts).set({ cardId: card.id, position: positionBetween() }).where(eq(facts.id, factId));

      if (first) {
        const last = (await tx.select().from(beats).where(eq(beats.nodeId, first.nodeId)).orderBy(desc(beats.position)))[0];
        await tx.insert(beats)
                  .values({ id: newId(), targetType: 'card', targetId: card.id, nodeId: first.nodeId, kind: 'introduce', audience: first.audience, position: positionBetween(last?.position) });
      }

      const connection = (await tx
            .insert(connections)
            .values({ id: newId(), projectId: parent.projectId, fromCardId: card.id, toCardId: parent.id, type: 'related', label: null, readerShouldInfer: false })
            .returning())[0]!;
      if (first) await tx.insert(connectionBeats).values({ id: newId(), connectionId: connection.id, nodeId: first.nodeId, kind: 'introduce' });

      await logChange(tx, {
              projectId: parent.projectId,
              entityType: 'fact',
              entityId: factId,
              change: { op: 'promote', fromCardId: parent.id, toCardId: card.id, connectionId: connection.id },
            });
      await logChange(tx, { projectId: parent.projectId, entityType: 'card', entityId: card.id, change: { op: 'create', type, name, fromFact: factId } });
      return { card, connection };
    });
}
