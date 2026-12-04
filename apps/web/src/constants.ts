import type { NodeStatus, SuspicionLevel, BeatAudience, CanonStatus, ConnectionType, BeatKind, BeatStatus, CardType, FactTag, RetireDisplay } from '@murderboard/core';

// The web bundle must not import core's runtime (it pulls in SQLite), so the allowed values are
// repeated here. `satisfies` makes the compiler complain if a type gains a value this list lacks.
export const BEAT_KINDS = ['introduce', 'plant', 'surface', 'reframe', 'resolve', 'retire'] as const satisfies readonly BeatKind[];
export const BEAT_AUDIENCES = ['reader', 'protagonist', 'both'] as const satisfies readonly BeatAudience[];
export const BEAT_STATUSES = ['planned', 'drafted', 'published'] as const satisfies readonly BeatStatus[];
export const RETIRE_DISPLAYS = ['remove', 'resolved'] as const satisfies readonly RetireDisplay[];
export const CARD_TYPES = ['victim', 'suspect', 'poi', 'witness', 'evidence', 'location', 'event', 'finding', 'other'] as const satisfies readonly CardType[];
export const FACT_TAGS = ['true', 'red_herring', 'misleading'] as const satisfies readonly FactTag[];

export const CONNECTION_TYPES = ['implicates', 'alibi', 'contradicts', 'found_at', 'related', 'other'] as const satisfies readonly ConnectionType[];

export const KIND_LABEL: Record<BeatKind, string> = {
  introduce: 'Introduce',
  plant: 'Plant',
  surface: 'Surface',
  reframe: 'Reframe',
  resolve: 'Resolve',
  retire: 'Retire',
};

export const RETIRE_LABEL: Record<RetireDisplay, string> = { remove: 'Leaves the board', resolved: 'Stays, marked resolved' };
export const CANON_STATUSES = ['current', 'superseded'] as const satisfies readonly CanonStatus[];

export const PHASE_LABEL = { planted: 'planted', known: 'known', reframed: 'reframed', resolved: 'resolved' } as const;

export const SUSPICION_LEVELS = ['unsuspected', 'suspected', 'prime_suspect', 'cleared'] as const satisfies readonly SuspicionLevel[];
export const SUSPICION_LABEL: Record<SuspicionLevel, string> = { unsuspected: 'Unsuspected', suspected: 'Suspected', prime_suspect: 'Prime suspect', cleared: 'Cleared' };

export const NODE_STATUSES = ['planned', 'drafting', 'drafted', 'published'] as const satisfies readonly NodeStatus[];

/**
 * The kinds a beat on a card or a fact can take. For a fact, "introduce" and "surface" mean the same thing to the reader, so only
 * "surface" is offered (labelled Introduce), unless the beat already is an "introduce" one.
 */
export const kindsFor = (isCard: boolean, current?: BeatKind): readonly BeatKind[] =>
  isCard ? BEAT_KINDS : BEAT_KINDS.filter((k) => k !== 'retire' && (k !== 'introduce' || current === 'introduce'));

/** Short name for a chip or list entry. For a fact, "surface" is the moment the reader learns it. */
export const kindChipLabel = (kind: BeatKind, forFact: boolean): string => (forFact && kind === 'surface' ? 'Introduce' : KIND_LABEL[kind]);

/** What a kind is called in a dropdown. For a fact, "surface" is the moment the reader learns it, which is what "introduce" means for a card. */
export const kindOptionLabel = (kind: BeatKind, forFact: boolean): string =>
  forFact && kind === 'surface' ? 'Introduce (reader learns it)' : forFact && kind === 'plant' ? 'Plant (in the prose, unnoticed)' : KIND_LABEL[kind];

/** Suggested section titles; any title works. */
export const SECTION_TITLES = ['Background', 'Family history', 'Occupation', 'Appearance', 'Personality', 'Relationships', 'Motive', 'Alibi', 'Secrets', 'Location details', 'Provenance'] as const;

/** Suggested labels for the free-form details on an act, chapter or scene; any label works. */
export const NODE_META_LABELS = ['POV', 'Setting', 'Time of day', 'Weather', 'Characters present', 'Notes'] as const;
