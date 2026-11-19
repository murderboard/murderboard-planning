/**
 * "Needs attention" checks. Pure: give it the project's structure, cards, facts and beats,
 * get back a list of things that look wrong. It never changes anything.
 *
 * Story order is the depth-first order of the structure tree. A beat at an act node means
 * "somewhere in this act", so it spans every chapter and scene beneath it. Two beats are only
 * flagged as out of order when one is *definitely* before the other (its span ends before
 * the other's span starts), so unrefined act-level plans never raise false alarms.
 */
import type { Beat } from './beats';
import type { Card, Fact } from './cards';
import type { StructureNode } from './projects';
import type { BeatKind } from './schema';

export type AttentionRule =
  | 'beat_before_card_introduced'
  | 'surface_before_setup'
  | 'reframe_before_setup'
  | 'payoff_before_setup'
  | 'retire_without_resolve'
  | 'missing_setup'
  | 'card_not_introduced'
  | 'act_level_leftover'
  | 'suspicion_jump';

export type AttentionSeverity = 'warning' | 'info';

export interface AttentionItem {
  /** Stable across recomputation, so the UI can keep a selection. */
  id: string;
  rule: AttentionRule;
  severity: AttentionSeverity;
  message: string;
  beatIds: string[];
  targetType: 'card' | 'fact';
  targetId: string;
  nodeId: string | null;
}

export interface ContinuityInput {
  nodes: StructureNode[];
  cards: Card[];
  facts: Fact[];
  beats: Beat[];
  /** Hand-set suspicion levels; checked for jumps nothing in the story explains. */
  suspicion?: { cardId: string; nodeId: string; level: string }[];
}

const VERB: Record<BeatKind, string> = {
  introduce: 'introduced',
  plant: 'planted',
  surface: 'surfaced',
  reframe: 'reframed',
  resolve: 'resolved',
  retire: 'retired',
};

export interface Span {
  start: number;
  end: number;
}

export function computeSpans(nodes: StructureNode[]): Map<string, Span> {
  const children = new Map<string | null, StructureNode[]>();
  for (const n of nodes) {
    const list = children.get(n.parentId) ?? [];
    list.push(n);
    children.set(n.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));

  const spans = new Map<string, Span>();
  let counter = 0;
  const visit = (n: StructureNode) => {
    const start = counter++;
    for (const c of children.get(n.id) ?? []) visit(c);
    spans.set(n.id, { start, end: counter - 1 });
  };
  for (const root of children.get(null) ?? []) visit(root);
  return spans;
}

const clip = (text: string, max = 48) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function checkContinuity(input: ContinuityInput): AttentionItem[] {
  const spans = computeSpans(input.nodes);
  const nodeById = new Map(input.nodes.map((n) => [n.id, n]));
  const nodeTitle = (id: string) => nodeById.get(id)?.title ?? 'an unknown place';

  /** True when `a` is certainly earlier in the story than `b`. */
  const definitelyBefore = (a: Beat, b: Beat): boolean => {
    const sa = spans.get(a.nodeId);
    const sb = spans.get(b.nodeId);
    return !!sa && !!sb && sa.end < sb.start;
  };

  const items: AttentionItem[] = [];
  const beatsByTarget = new Map<string, Beat[]>();
  for (const b of input.beats) {
    const key = `${b.targetType}:${b.targetId}`;
    const list = beatsByTarget.get(key) ?? [];
    list.push(b);
    beatsByTarget.set(key, list);
  }
  const beatsOf = (type: 'card' | 'fact', id: string) => beatsByTarget.get(`${type}:${id}`) ?? [];

  const factsByCard = new Map<string, Fact[]>();
  for (const f of input.facts) {
    const list = factsByCard.get(f.cardId) ?? [];
    list.push(f);
    factsByCard.set(f.cardId, list);
  }

  for (const card of input.cards) {
    const cardBeats = beatsOf('card', card.id);
    const cardFacts = factsByCard.get(card.id) ?? [];
    const factBeats = cardFacts.flatMap((f) => beatsOf('fact', f.id));
    const introduces = cardBeats.filter((b) => b.kind === 'introduce');

    // The card must be on the board before anything about it happens.
    if (introduces.length === 0 && cardBeats.length + factBeats.length > 0) {
      items.push({
        id: `card_not_introduced:${card.id}`,
        rule: 'card_not_introduced',
        severity: 'info',
        message: `"${card.name}" has beats but is never introduced.`,
        beatIds: [...cardBeats, ...factBeats].map((b) => b.id),
        targetType: 'card',
        targetId: card.id,
        nodeId: null,
      });
    }

    const beforeIntroduction = (b: Beat) => introduces.length > 0 && introduces.every((i) => definitelyBefore(b, i));

    for (const b of cardBeats) {
      if (b.kind === 'introduce') continue;
      if (beforeIntroduction(b)) {
        items.push({
          id: `beat_before_card_introduced:${b.id}`,
          rule: 'beat_before_card_introduced',
          severity: 'warning',
          message: `"${card.name}" is ${VERB[b.kind]} in ${nodeTitle(b.nodeId)} before it is introduced.`,
          beatIds: [b.id],
          targetType: 'card',
          targetId: card.id,
          nodeId: b.nodeId,
        });
      }
    }

    // A card that leaves the board needs something that explains why.
    for (const r of cardBeats.filter((b) => b.kind === 'retire')) {
      const resolves = [...cardBeats, ...factBeats].filter((b) => b.kind === 'resolve');
      if (!resolves.some((x) => !definitelyBefore(r, x))) {
        items.push({
          id: `retire_without_resolve:${r.id}`,
          rule: 'retire_without_resolve',
          severity: 'warning',
          message: `"${card.name}" leaves the board in ${nodeTitle(r.nodeId)} with no beat that resolves it.`,
          beatIds: [r.id],
          targetType: 'card',
          targetId: card.id,
          nodeId: r.nodeId,
        });
      }
    }

    for (const fact of cardFacts) {
      const beatsOfFact = beatsOf('fact', fact.id);
      const label = `${card.name}: "${clip(fact.surfaceText)}"`;
      // A fact's own first appearance counts as its setup: surfacing it on an introduced card is normal.
      const planted = beatsOfFact.filter((b) => b.kind === 'introduce' || b.kind === 'plant');
      const appearances = beatsOfFact.filter((b) => b.kind === 'introduce' || b.kind === 'plant' || b.kind === 'surface');
      const later = beatsOfFact.filter((b) => b.kind === 'surface' || b.kind === 'reframe' || b.kind === 'resolve');

      const flaggedBeforeCard = new Set<string>();
      for (const b of beatsOfFact) {
        if (beforeIntroduction(b)) {
          flaggedBeforeCard.add(b.id);
          items.push({
            id: `beat_before_card_introduced:${b.id}`,
            rule: 'beat_before_card_introduced',
            severity: 'warning',
            message: `${label} is ${VERB[b.kind]} in ${nodeTitle(b.nodeId)} before "${card.name}" is introduced.`,
            beatIds: [b.id],
            targetType: 'fact',
            targetId: fact.id,
            nodeId: b.nodeId,
          });
        }
      }

      const pending = later.filter((b) => !flaggedBeforeCard.has(b.id));
      const orphans = pending.filter((b) => b.kind !== 'surface' && appearances.length === 0);
      if (orphans.length > 0) {
        items.push({
          id: `missing_setup:${fact.id}`,
          rule: 'missing_setup',
          severity: 'info',
          message: `${label} is ${orphans.map((b) => VERB[b.kind]).join(' and ')} but never introduced, planted or surfaced.`,
          beatIds: orphans.map((b) => b.id),
          targetType: 'fact',
          targetId: fact.id,
          nodeId: null,
        });
      }
      for (const b of pending) {
        // Surfacing needs only an earlier plant; reframing or paying off needs any earlier appearance.
        const needs = (b.kind === 'surface' ? planted : appearances).filter((s) => s.id !== b.id);
        if (needs.length > 0 && needs.every((s) => definitelyBefore(b, s))) {
          const rule: AttentionRule =
            b.kind === 'reframe' ? 'reframe_before_setup' : b.kind === 'resolve' ? 'payoff_before_setup' : 'surface_before_setup';
          items.push({
            id: `${rule}:${b.id}`,
            rule,
            severity: 'warning',
            message: `${label} is ${VERB[b.kind]} in ${nodeTitle(b.nodeId)} before it is ${b.kind === 'surface' && planted.some((s) => s.kind === 'plant') ? 'planted' : 'set up'}.`,
            beatIds: [b.id],
            targetType: 'fact',
            targetId: fact.id,
            nodeId: b.nodeId,
          });
        }
      }
    }
  }

  // Beats still placed at "somewhere in this act" after the act has been broken into chapters.
  const hasChildren = new Set(input.nodes.map((n) => n.parentId).filter((p): p is string => p !== null));
  const cardById = new Map(input.cards.map((c) => [c.id, c]));
  const factById = new Map(input.facts.map((f) => [f.id, f]));
  for (const b of input.beats) {
    const node = nodeById.get(b.nodeId);
    if (!node || node.kind !== 'act' || !hasChildren.has(node.id)) continue;
    const name =
      b.targetType === 'card'
        ? (cardById.get(b.targetId)?.name ?? 'A card')
        : (() => {
            const f = factById.get(b.targetId);
            return f ? `${cardById.get(f.cardId)?.name ?? 'A card'}: "${clip(f.surfaceText)}"` : 'A fact';
          })();
    items.push({
      id: `act_level_leftover:${b.id}`,
      rule: 'act_level_leftover',
      severity: 'info',
      message: `${name} (${b.kind}) is still placed only at ${node.title}, which now has chapters.`,
      beatIds: [b.id],
      targetType: b.targetType,
      targetId: b.targetId,
      nodeId: b.nodeId,
    });
  }

  // A suspect's level changes at a chapter where nothing about them happens on the page.
  const LEVEL_LABEL: Record<string, string> = { unsuspected: 'unsuspected', suspected: 'suspected', prime_suspect: 'a prime suspect', cleared: 'cleared' };
  const startOf = (id: string) => spans.get(id)?.start ?? 0;
  const touched = (cardId: string, nodeId: string) => {
    const span = spans.get(nodeId);
    if (!span) return false;
    const ids = new Set([cardId, ...(factsByCard.get(cardId) ?? []).map((f) => f.id)]);
    return input.beats.some((b) => ids.has(b.targetId) && (spans.get(b.nodeId)?.start ?? -1) >= span.start && (spans.get(b.nodeId)?.end ?? -1) <= span.end);
  };
  const byCard = new Map<string, { nodeId: string; level: string }[]>();
  for (const s of input.suspicion ?? []) byCard.set(s.cardId, [...(byCard.get(s.cardId) ?? []), s]);
  for (const [cardId, rows] of byCard) {
    const sorted = [...rows].sort((a, b) => startOf(a.nodeId) - startOf(b.nodeId));
    let previous = 'unsuspected';
    for (const row of sorted) {
      if (row.level !== previous && !touched(cardId, row.nodeId)) {
        const name = input.cards.find((c) => c.id === cardId)?.name ?? 'A card';
        items.push({
          id: `suspicion_jump:${cardId}:${row.nodeId}`,
          rule: 'suspicion_jump',
          severity: 'info',
          message: `"${name}" goes from ${LEVEL_LABEL[previous] ?? previous} to ${LEVEL_LABEL[row.level] ?? row.level} in ${nodeTitle(row.nodeId)}, but no beat about them happens there.`,
          beatIds: [],
          targetType: 'card',
          targetId: cardId,
          nodeId: row.nodeId,
        });
      }
      previous = row.level;
    }
  }

  return items.sort((a, b) => Number(a.severity === 'info') - Number(b.severity === 'info') || a.id.localeCompare(b.id));
}
