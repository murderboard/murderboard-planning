import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { Db } from './db';
import { logChange } from './changelog';
import { ConfirmationRequiredError, NotFoundError, ValidationError, assertOneOf, requireText } from './errors';
import { newId } from './ids';
import { positionBetween } from './positions';
import {
  CANON_STATUSES,
  CARD_TYPES,
  FACT_TAGS,
  beats,
  cards,
  facts,
  projects,
  type CanonStatus,
  type CardSection,
  type CardType,
  type FactTag,
} from './schema';

export type Card = typeof cards.$inferSelect;
export type Fact = typeof facts.$inferSelect;

export async function getCard(db: Db, id: string): Promise<Card> {
  const card = (await db.select().from(cards).where(eq(cards.id, id)))[0];
  if (!card) throw new NotFoundError('Card not found.');
  return card;
}

export async function getFact(db: Db, id: string): Promise<Fact> {
  const fact = (await db.select().from(facts).where(eq(facts.id, id)))[0];
  if (!fact) throw new NotFoundError('Fact not found.');
  return fact;
}

export async function createCard(db: Db, input: { projectId: string; type: CardType; name: string }): Promise<Card> {
  const name = requireText(input.name, 'name');
  assertOneOf(input.type, CARD_TYPES, 'type');
  return await db.transaction(async (tx) => {
      if (!(await tx.select().from(projects).where(eq(projects.id, input.projectId)))[0]) {
        throw new NotFoundError('Project not found.');
      }
      const card = (await tx.insert(cards).values({ id: newId(), projectId: input.projectId, type: input.type, name }).returning())[0]!;
      await logChange(tx, { projectId: input.projectId, entityType: 'card', entityId: card.id, change: { op: 'create', type: card.type, name } });
      return card;
    });
}

export interface CardPatch {
  name?: string;
  type?: CardType;
  privateNotes?: string | null;
  image?: string | null;
  aliases?: string[];
  sections?: CardSection[];
  culprit?: boolean;
  /** Hide the card from this story (or bring it back). Hiding a card readers have already seen needs `confirmPublished`. */
  hidden?: boolean;
  canonStatus?: CanonStatus;
}

const MAX_SECTIONS = 20;

/** Trim sections, drop empty ones, and give an untitled one the title "Notes". */
export function cleanSections(input: unknown): CardSection[] {
  if (!Array.isArray(input) || input.some((s) => typeof s !== 'object' || s === null || typeof (s as CardSection).body !== 'string' || ((s as CardSection).title !== undefined && typeof (s as CardSection).title !== 'string'))) {
    throw new ValidationError('"sections" must be a list of { title, body } text.');
  }
  const out = (input as CardSection[])
    .map((s) => ({ title: (s.title ?? '').trim().slice(0, 80) || 'Notes', body: s.body.replace(/\r\n/g, '\n').trim().slice(0, 20000) }))
    .filter((s) => s.body);
  if (out.length > MAX_SECTIONS) throw new ValidationError(`A card can have at most ${MAX_SECTIONS} sections.`);
  return out;
}

export async function updateCard(db: Db, id: string, patch: CardPatch, opts: { confirmPublished?: boolean } = {}): Promise<Card> {
  const existing = await getCard(db, id);
  const set: Partial<typeof cards.$inferInsert> = {};
  if (patch.name !== undefined) set.name = requireText(patch.name, 'name');
  if (patch.type !== undefined) {
    assertOneOf(patch.type, CARD_TYPES, 'type');
    set.type = patch.type;
  }
  if (patch.canonStatus !== undefined) {
    assertOneOf(patch.canonStatus, CANON_STATUSES, 'canonStatus');
    set.canonStatus = patch.canonStatus;
  }
  if (patch.aliases !== undefined) {
    if (!Array.isArray(patch.aliases) || patch.aliases.some((a) => typeof a !== 'string')) {
      throw new ValidationError('"aliases" must be a list of text.');
    }
    set.aliases = patch.aliases.map((a) => a.trim()).filter(Boolean);
  }
  if (patch.sections !== undefined) set.sections = cleanSections(patch.sections);
  if (patch.hidden !== undefined) {
    if (typeof patch.hidden !== 'boolean') throw new ValidationError('"hidden" must be true or false.');
    if (patch.hidden && !existing.hidden && !opts.confirmPublished) {
      const factIds = (await db.select({ id: facts.id }).from(facts).where(eq(facts.cardId, id))).map((f) => f.id);
      const published = (await beatsForTargets(db, id, factIds)).filter((b) => b.status === 'published').length;
      if (published > 0) {
        throw new ConfirmationRequiredError(`${published} published beat${published === 1 ? '' : 's'} involve "${existing.name}". Readers have already seen ${published === 1 ? 'it' : 'them'}, and hiding the card leaves it off boards you publish from now on.`);
      }
    }
    set.hidden = patch.hidden;
  }
  if (patch.culprit !== undefined) {
    if (typeof patch.culprit !== 'boolean') throw new ValidationError('"culprit" must be true or false.');
    set.culprit = patch.culprit;
  }
  for (const key of ['privateNotes', 'image'] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (v !== null && typeof v !== 'string') throw new ValidationError(`"${key}" must be text or null.`);
    set[key] = v === null || v.trim() === '' ? null : v;
  }
  if (Object.keys(set).length === 0) return existing;

  return await db.transaction(async (tx) => {
      const updated = (await tx.update(cards).set(set).where(eq(cards.id, id)).returning())[0]!;
      await logChange(tx, { projectId: existing.projectId, entityType: 'card', entityId: id, change: { op: 'update', patch: set } });
      return updated;
    });
}

/** Beats point at cards and facts without a foreign key, so they are removed here. */
async function beatsForTargets(db: Db, cardId: string, factIds: string[]) {
  const clauses = [and(eq(beats.targetType, 'card'), eq(beats.targetId, cardId))];
  if (factIds.length > 0) clauses.push(and(eq(beats.targetType, 'fact'), inArray(beats.targetId, factIds)));
  return await db.select().from(beats).where(or(...clauses));
}

export async function deleteCard(db: Db, id: string, opts: { confirmPublished?: boolean } = {}): Promise<{ removedBeats: number }> {
  const card = await getCard(db, id);
  const factIds = (await db.select({ id: facts.id }).from(facts).where(eq(facts.cardId, id))).map((f) => f.id);
  const doomed = await beatsForTargets(db, id, factIds);
  const published = doomed.filter((b) => b.status === 'published').length;
  if (published > 0 && !opts.confirmPublished) {
    throw new ConfirmationRequiredError(`${published} published beat${published === 1 ? '' : 's'} involve "${card.name}". Readers have already seen ${published === 1 ? 'it' : 'them'}.`);
  }
  return await db.transaction(async (tx) => {
      if (doomed.length > 0) await tx.delete(beats).where(inArray(beats.id, doomed.map((b) => b.id)));
      await tx.delete(cards).where(eq(cards.id, id));
      await logChange(tx, { projectId: card.projectId, entityType: 'card', entityId: id, change: { op: 'delete', name: card.name, removedBeats: doomed.length } });
      return { removedBeats: doomed.length };
    });
}

export interface CreateFactInput {
  cardId: string;
  surfaceText: string;
  /** What it really means. Leave out when the surface reading is accurate. */
  trueText?: string | null;
  tag?: FactTag;
}

export async function createFact(db: Db, input: CreateFactInput): Promise<Fact> {
  const surfaceText = requireText(input.surfaceText, 'surfaceText');
  const tag = input.tag ?? 'true';
  assertOneOf(tag, FACT_TAGS, 'tag');
  const trueText = typeof input.trueText === 'string' && input.trueText.trim() ? input.trueText.trim() : null;

  return await db.transaction(async (tx) => {
      const card = (await tx.select().from(cards).where(eq(cards.id, input.cardId)))[0];
      if (!card) throw new NotFoundError('Card not found.');
      const last = (await tx.select().from(facts).where(eq(facts.cardId, input.cardId)).orderBy(asc(facts.position))).at(-1);
      const fact = (await tx
            .insert(facts)
            .values({ id: newId(), cardId: input.cardId, surfaceText, trueText, tag, position: positionBetween(last?.position) })
            .returning())[0]!;
      await logChange(tx, { projectId: card.projectId, entityType: 'fact', entityId: fact.id, change: { op: 'create', cardId: card.id, surfaceText } });
      return fact;
    });
}

export interface FactPatch {
  surfaceText?: string;
  trueText?: string | null;
  tag?: FactTag;
}

export async function updateFact(db: Db, id: string, patch: FactPatch): Promise<Fact> {
  const existing = await getFact(db, id);
  const set: Partial<typeof facts.$inferInsert> = {};
  if (patch.surfaceText !== undefined) set.surfaceText = requireText(patch.surfaceText, 'surfaceText');
  if (patch.trueText !== undefined) {
    if (patch.trueText !== null && typeof patch.trueText !== 'string') throw new ValidationError('"trueText" must be text or null.');
    set.trueText = patch.trueText === null || patch.trueText.trim() === '' ? null : patch.trueText.trim();
  }
  if (patch.tag !== undefined) {
    assertOneOf(patch.tag, FACT_TAGS, 'tag');
    set.tag = patch.tag;
  }
  if (Object.keys(set).length === 0) return existing;

  const card = await getCard(db, existing.cardId);
  return await db.transaction(async (tx) => {
      const updated = (await tx.update(facts).set(set).where(eq(facts.id, id)).returning())[0]!;
      await logChange(tx, { projectId: card.projectId, entityType: 'fact', entityId: id, change: { op: 'update', patch: set } });
      return updated;
    });
}

export async function deleteFact(db: Db, id: string, opts: { confirmPublished?: boolean } = {}): Promise<{ removedBeats: number }> {
  const fact = await getFact(db, id);
  const card = await getCard(db, fact.cardId);
  const doomed = await db.select().from(beats).where(and(eq(beats.targetType, 'fact'), eq(beats.targetId, id)));
  const published = doomed.filter((b) => b.status === 'published').length;
  if (published > 0 && !opts.confirmPublished) {
    throw new ConfirmationRequiredError(`${published} published beat${published === 1 ? '' : 's'} involve this fact. Readers have already seen ${published === 1 ? 'it' : 'them'}.`);
  }
  return await db.transaction(async (tx) => {
      if (doomed.length > 0) await tx.delete(beats).where(inArray(beats.id, doomed.map((b) => b.id)));
      await tx.delete(facts).where(eq(facts.id, id));
      await logChange(tx, { projectId: card.projectId, entityType: 'fact', entityId: id, change: { op: 'delete', surfaceText: fact.surfaceText, removedBeats: doomed.length } });
      return { removedBeats: doomed.length };
    });
}
