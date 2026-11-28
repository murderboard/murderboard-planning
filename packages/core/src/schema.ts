/**
 * Murder Board Planner schema.
 *
 * One rule shapes it: timing lives only in `beats` (and `connection_beats`).
 * Board membership, "known at chapter N", warnings and exports are derived.
 *
 * Conventions
 * - Every row has a stable text id (ULID) so exports and snapshots can refer to it.
 * - `position` columns are REAL so an item can be inserted between two others
 *   without renumbering a whole list (see positions.ts).
 * - Timestamps are epoch milliseconds.
 * - Fields meant for the reader and fields that are private are kept apart
 *   (facts.surface_text vs facts.true_text, cards.private_notes, beats.note vs
 *   beats.reader_text) so reader-facing exports can never leak the answer key.
 */
import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// ---------------------------------------------------------------------------
// Enumerations (stored as TEXT; validated in code)
// ---------------------------------------------------------------------------

export const NODE_KINDS = ['act', 'chapter', 'scene'] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

/** Writing progress of a chapter or scene. */
export const NODE_STATUSES = ['planned', 'drafting', 'drafted', 'published'] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];

export const CARD_TYPES = [
  'victim',
  'suspect',
  'poi',
  'witness',
  'evidence',
  'location',
  'event',
  /** A discovery big enough to sit on the board: a secret, a revelation, a turning point. */
  'finding',
  'other',
] as const;
export type CardType = (typeof CARD_TYPES)[number];

/** Whether a card's current description is canon or has been replaced. */
export const CANON_STATUSES = ['current', 'superseded'] as const;
export type CanonStatus = (typeof CANON_STATUSES)[number];

/** What a fact really is, regardless of how the reader first reads it. */
export const FACT_TAGS = ['true', 'red_herring', 'misleading'] as const;
export type FactTag = (typeof FACT_TAGS)[number];

export const BEAT_TARGET_TYPES = ['card', 'fact'] as const;
export type BeatTargetType = (typeof BEAT_TARGET_TYPES)[number];

export const BEAT_KINDS = ['introduce', 'plant', 'surface', 'reframe', 'resolve', 'retire'] as const;
export type BeatKind = (typeof BEAT_KINDS)[number];

export const BEAT_AUDIENCES = ['reader', 'protagonist', 'both'] as const;
export type BeatAudience = (typeof BEAT_AUDIENCES)[number];

/** planned -> drafted (written) -> published (readers have seen it). */
export const BEAT_STATUSES = ['planned', 'drafted', 'published'] as const;
export type BeatStatus = (typeof BEAT_STATUSES)[number];

/** What a `retire` beat does to a card on the board. */
export const RETIRE_DISPLAYS = ['remove', 'resolved'] as const;
export type RetireDisplay = (typeof RETIRE_DISPLAYS)[number];

export const CONNECTION_TYPES = [
  'implicates',
  'alibi',
  'contradicts',
  'found_at',
  'related',
  'other',
] as const;
export type ConnectionType = (typeof CONNECTION_TYPES)[number];

/** Hand-set per chapter. Named states; easy to change in a later migration. */
export const SUSPICION_LEVELS = ['unsuspected', 'suspected', 'prime_suspect', 'cleared'] as const;
export type SuspicionLevel = (typeof SUSPICION_LEVELS)[number];

export interface ProjectSettings {
  /** Named story tracks used to tag chapters (e.g. "theft", "murder"). */
  tracks?: string[];
}

// ---------------------------------------------------------------------------
// Shared column helpers
// ---------------------------------------------------------------------------

const nowMs = sql`(unixepoch() * 1000)`;

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' }).notNull().default(nowMs);

const updatedAt = () =>
  integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(nowMs)
    .$onUpdate(() => new Date());

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  settings: text('settings', { mode: 'json' }).$type<ProjectSettings>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** The structure tree: act -> chapter -> optional scene. */
/** A labelled detail on an act, chapter or scene, e.g. POV: Della. Author-only. */
export interface NodeMetaField {
  label: string;
  value: string;
}

export const nodes = sqliteTable(
  'nodes',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => nodes.id, {
      onDelete: 'cascade',
    }),
    kind: text('kind', { enum: NODE_KINDS }).notNull(),
    position: real('position').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    status: text('status', { enum: NODE_STATUSES }).notNull().default('planned'),
    /** Free-text story track, e.g. "theft" or "murder". */
    track: text('track'),
    /** In-story day label, e.g. "Saturday". */
    storyDay: text('story_day'),
    wordTarget: integer('word_target'),
    // The four-point pacing check from the vault's Pacing Map.
    turn: text('turn'),
    hook: text('hook'),
    warmBeat: text('warm_beat'),
    antagonistFelt: text('antagonist_felt'),
    /** Free-form labelled details (POV, setting, time of day...). */
    meta: text('meta', { mode: 'json' }).$type<NodeMetaField[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('nodes_tree_idx').on(t.projectId, t.parentId, t.position)],
);

/** Anything that can sit on the board. */
/** A titled block of author-only reference text on a card, e.g. "Family history" or "Background". */
export interface CardSection {
  title: string;
  body: string;
}

export const cards = sqliteTable(
  'cards',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    type: text('type', { enum: CARD_TYPES }).notNull(),
    name: text('name').notNull(),
    /** Other names the card goes by, e.g. the reader's name for a misdirected identity. */
    aliases: text('aliases', { mode: 'json' }).$type<string[]>().notNull().default([]),
    /** Private: never included in reader-facing output. */
    privateNotes: text('private_notes'),
    /** Private: longer reference write-ups (background, family, appearance). Never part of reader-facing output. */
    sections: text('sections', { mode: 'json' }).$type<CardSection[]>().notNull().default([]),
    image: text('image'),
    /** Private: this is who did it (an accomplice counts too). Only the answer key and bible pages say so. */
    /** Kept for reference but left out of this story: not in the planner, board, reader views or briefings. */
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    culprit: integer('culprit', { mode: 'boolean' }).notNull().default(false),
    canonStatus: text('canon_status', { enum: CANON_STATUSES }).notNull().default('current'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('cards_project_type_idx').on(t.projectId, t.type)],
);

/**
 * One atomic piece of information on a card.
 * `surface_text` is what the reader reads it as; `true_text` is what it actually
 * means (null = the surface reading is accurate).
 */
export const facts = sqliteTable(
  'facts',
  {
    id: text('id').primaryKey(),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    surfaceText: text('surface_text').notNull(),
    trueText: text('true_text'),
    tag: text('tag', { enum: FACT_TAGS }).notNull().default('true'),
    position: real('position').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('facts_card_idx').on(t.cardId, t.position)],
);

/**
 * A placement of a card or fact at a structure node. This is the only place
 * timing is stored. A beat at an act node means "somewhere in this act".
 */
export const beats = sqliteTable(
  'beats',
  {
    id: text('id').primaryKey(),
    /** Polymorphic target; integrity is enforced in code. */
    targetType: text('target_type', { enum: BEAT_TARGET_TYPES }).notNull(),
    targetId: text('target_id').notNull(),
    nodeId: text('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: BEAT_KINDS }).notNull(),
    audience: text('audience', { enum: BEAT_AUDIENCES }).notNull().default('reader'),
    status: text('status', { enum: BEAT_STATUSES }).notNull().default('planned'),
    /** What the reader now understands after this beat. Reader-facing. */
    readerText: text('reader_text'),
    /** Private planning note. Never included in reader-facing output. */
    note: text('note'),
    /** Only meaningful for `retire` beats. */
    retireDisplay: text('retire_display', { enum: RETIRE_DISPLAYS }),
    position: real('position').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('beats_node_idx').on(t.nodeId, t.position),
    index('beats_target_idx').on(t.targetType, t.targetId),
  ],
);

export const connections = sqliteTable(
  'connections',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    fromCardId: text('from_card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    toCardId: text('to_card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    type: text('type', { enum: CONNECTION_TYPES }).notNull().default('related'),
    label: text('label'),
    /** True when the reader is meant to draw this link themselves. */
    readerShouldInfer: integer('reader_should_infer', { mode: 'boolean' })
      .notNull()
      .default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('connections_cards_idx').on(t.fromCardId, t.toCardId)],
);

/** When a connection is revealed (or retired) in the story. */
export const connectionBeats = sqliteTable(
  'connection_beats',
  {
    id: text('id').primaryKey(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    nodeId: text('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: BEAT_KINDS }).notNull(),
    status: text('status', { enum: BEAT_STATUSES }).notNull().default('planned'),
    createdAt: createdAt(),
  },
  (t) => [index('connection_beats_idx').on(t.connectionId, t.nodeId)],
);

/**
 * Hand-pinned card positions. `scope_node_id` NULL is the overview layout;
 * otherwise it is a chapter. A chapter with no row for a card inherits the
 * previous chapter's position (resolved in code).
 */
export const layouts = sqliteTable(
  'layouts',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    scopeNodeId: text('scope_node_id').references(() => nodes.id, { onDelete: 'cascade' }),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    x: real('x').notNull(),
    y: real('y').notNull(),
    pinStyle: text('pin_style'),
  },
  (t) => [
    // SQLite treats NULLs as distinct, so overview and chapter scopes need separate indexes.
    uniqueIndex('layouts_overview_uq').on(t.cardId).where(sql`${t.scopeNodeId} IS NULL`),
    uniqueIndex('layouts_chapter_uq').on(t.scopeNodeId, t.cardId).where(sql`${t.scopeNodeId} IS NOT NULL`),
  ],
);

/** Hand-set suspicion of a card as of a chapter. */
export const suspicion = sqliteTable(
  'suspicion',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    nodeId: text('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    level: text('level', { enum: SUSPICION_LEVELS }).notNull(),
    note: text('note'),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.nodeId] })],
);

/** Public-vs-truth master timeline. */
export const timelineEvents = sqliteTable('timeline_events', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  position: real('position').notNull(),
  whenLabel: text('when_label').notNull(),
  publicVersion: text('public_version'),
  trueVersion: text('true_version'),
});

export const timelineEventCards = sqliteTable(
  'timeline_event_cards',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => timelineEvents.id, { onDelete: 'cascade' }),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.cardId] })],
);

/** A frozen record of what the reader saw when a chapter was published. */
export const snapshots = sqliteTable('snapshots', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  nodeId: text('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  takenAt: integer('taken_at', { mode: 'timestamp_ms' }).notNull().default(nowMs),
  readerView: text('reader_view', { mode: 'json' }).notNull(),
  layout: text('layout', { mode: 'json' }).notNull(),
  imagePath: text('image_path'),
});

export const changelog = sqliteTable(
  'changelog',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    at: integer('at', { mode: 'timestamp_ms' }).notNull().default(nowMs),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    change: text('change', { mode: 'json' }).notNull(),
  },
  (t) => [index('changelog_entity_idx').on(t.entityType, t.entityId)],
);
