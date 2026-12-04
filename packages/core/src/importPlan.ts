/**
 * Bulk import: turning proposed cards (from any parser) into real ones, safely.
 *
 * A parser only ever produces a proposal. Nothing is written until the author has reviewed it and chosen
 * create, merge or skip for each card. Proposals are cleaned here so a bad parse can't write junk.
 */
import { asc, eq } from 'drizzle-orm';
import { cleanSections, createCard, createFact, updateCard, type Card } from './cards';
import { logChange } from './changelog';
import type { Db } from './db';
import { NotFoundError } from './errors';
import { CARD_TYPES, FACT_TAGS, cards, facts, projects, type CardSection, type CardType, type FactTag } from './schema';

export interface ProposedFact {
  surfaceText: string;
  trueText: string | null;
  tag: FactTag;
}

export interface ProposedCard {
  type: CardType;
  name: string;
  aliases: string[];
  privateNotes: string | null;
  /** Background, family history and other reference write-ups. Author-only text, not tracked reveals. */
  sections: CardSection[];
  /** Discrete, reveal-relevant pieces of information (clues, claims, alibis, secrets). */
  facts: ProposedFact[];
}

export type ImportAction = 'create' | 'merge' | 'skip';

export interface ImportItem extends ProposedCard {
  action: ImportAction;
  /** Required when merging. */
  mergeIntoId?: string;
  /** For a new card: add it hidden, because it is related to the story but not in it. Ignored when merging. */
  hidden?: boolean;
  /** Where it came from (file name), kept in the change log. */
  source?: string;
}

export interface ImportResult {
  created: number;
  merged: number;
  skipped: number;
  factsAdded: number;
}

const MAX_NAME = 120;
const MAX_TEXT = 2000;
const MAX_FACTS = 40;
const MAX_ALIASES = 12;

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\r\n/g, '\n').trim();
  return t ? t.slice(0, max) : null;
};
const key = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Add sections to an existing list: a section with the same title gets the new text appended (unless already there). */
export function mergeSections(existing: CardSection[], incoming: CardSection[]): CardSection[] {
  const out = existing.map((s) => ({ ...s }));
  for (const s of incoming) {
    const hit = out.find((x) => key(x.title) === key(s.title));
    if (!hit) out.push({ ...s });
    else if (!hit.body.includes(s.body)) hit.body = `${hit.body}\n\n${s.body}`;
  }
  return out;
}

/**
 * Clean whatever a parser returned into proposed cards. Accepts both camelCase and snake_case keys,
 * coerces unknown types to "other" and unknown tags to "true", and drops empty or duplicate entries.
 */
export function normalizeProposal(raw: unknown): ProposedCard[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: ProposedCard[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as Record<string, unknown>;
    const name = text(e.name, MAX_NAME);
    if (!name) continue;
    const type = (CARD_TYPES as readonly string[]).includes(e.type as string) ? (e.type as CardType) : 'other';
    if (seen.has(`${type}:${key(name)}`)) continue;
    seen.add(`${type}:${key(name)}`);

    const aliases = (Array.isArray(e.aliases) ? e.aliases : [])
      .map((a) => text(a, MAX_NAME))
      .filter((a): a is string => !!a && key(a) !== key(name))
      .filter((a, i, all) => all.findIndex((b) => key(b) === key(a)) === i)
      .slice(0, MAX_ALIASES);

    const factSeen = new Set<string>();
    const proposedFacts: ProposedFact[] = [];
    for (const f of Array.isArray(e.facts) ? e.facts : []) {
      if (typeof f !== 'object' || f === null) continue;
      const r = f as Record<string, unknown>;
      const surfaceText = text(r.surfaceText ?? r.surface_text, MAX_TEXT);
      if (!surfaceText || factSeen.has(key(surfaceText))) continue;
      factSeen.add(key(surfaceText));
      const trueText = text(r.trueText ?? r.true_text, MAX_TEXT);
      const tag = (FACT_TAGS as readonly string[]).includes(r.tag as string) ? (r.tag as FactTag) : 'true';
      proposedFacts.push({ surfaceText, trueText: trueText && key(trueText) !== key(surfaceText) ? trueText : null, tag });
      if (proposedFacts.length >= MAX_FACTS) break;
    }

    let sections: CardSection[] = [];
    try {
      sections = mergeSections([], cleanSections(Array.isArray(e.sections) ? e.sections : []));
    } catch {
      sections = [];
    }
    out.push({ type, name, aliases, privateNotes: text(e.privateNotes ?? e.private_notes, MAX_TEXT * 2), sections, facts: proposedFacts });
  }
  return out;
}

/** For each proposed card, the existing card (same name or alias, any type) it most likely is. */
export async function findMatches(db: Db, projectId: string, proposed: ProposedCard[]): Promise<(Pick<Card, 'id' | 'name' | 'type' | 'hidden'> | null)[]> {
  const existing = await db.select().from(cards).where(eq(cards.projectId, projectId)).orderBy(asc(cards.id));
  return proposed.map((p) => {
    const names = new Set([key(p.name), ...p.aliases.map(key)]);
    const hit = existing.find((c) => names.has(key(c.name)) || c.aliases.some((a) => names.has(key(a))));
    return hit ? { id: hit.id, name: hit.name, type: hit.type, hidden: hit.hidden } : null;
  });
}

export async function applyImport(db: Db, projectId: string, rawItems: ImportItem[]): Promise<ImportResult> {
  if (!(await db.select().from(projects).where(eq(projects.id, projectId)))[0]) throw new NotFoundError('Project not found.');
  const result: ImportResult = { created: 0, merged: 0, skipped: 0, factsAdded: 0 };

  return await db.transaction(async (tx) => {
      for (const raw of rawItems) {
        if (raw.action === 'skip') {
          result.skipped++;
          continue;
        }
        const [cleaned] = normalizeProposal([raw]);
        if (!cleaned) {
          result.skipped++;
          continue;
        }

        let card: Card;
        if (raw.action === 'merge') {
          const target = raw.mergeIntoId ? (await tx.select().from(cards).where(eq(cards.id, raw.mergeIntoId)))[0] : undefined;
          if (!target || target.projectId !== projectId) throw new NotFoundError(`Card to merge "${cleaned.name}" into was not found.`);
          card = target;
          const aliases = [...card.aliases];
          for (const a of [cleaned.name, ...cleaned.aliases]) if (key(a) !== key(card.name) && !aliases.some((x) => key(x) === key(a))) aliases.push(a);
          const notes =
            cleaned.privateNotes && !(card.privateNotes ?? '').includes(cleaned.privateNotes)
              ? [card.privateNotes, cleaned.privateNotes].filter(Boolean).join('\n\n')
              : card.privateNotes;
          await updateCard(tx, card.id, { aliases, privateNotes: notes, sections: mergeSections(card.sections, cleaned.sections) });
          result.merged++;
        } else {
          card = await createCard(tx, { projectId, type: cleaned.type, name: cleaned.name });
          await updateCard(tx, card.id, { aliases: cleaned.aliases, privateNotes: cleaned.privateNotes, sections: cleaned.sections, ...(raw.hidden === true ? { hidden: true } : {}) });
          result.created++;
        }

        const have = new Set((await tx.select().from(facts).where(eq(facts.cardId, card.id))).map((f) => key(f.surfaceText)));
        for (const f of cleaned.facts) {
          if (have.has(key(f.surfaceText))) continue;
          await createFact(tx, { cardId: card.id, surfaceText: f.surfaceText, trueText: f.trueText, tag: f.tag });
          have.add(key(f.surfaceText));
          result.factsAdded++;
        }
        await logChange(tx, { projectId, entityType: 'card', entityId: card.id, change: { op: 'import', action: raw.action, source: raw.source ?? null } });
      }
      return result;
    });
}
