# Murder Board Planner — Plan

Nov 19, 2026

## Purpose and workflow

A standalone, local-first tool where you plan a mystery's cast, evidence and reveals, keep that plan accurate while the draft shifts, and generate every downstream artifact from it: the story bible, per-chapter briefings, and the published Murder Board images. Your Obsidian vault stays as the reference for how things work today; this tool becomes the source of truth.

The workflow it has to support:

1. **Plan.** Define victims, suspects, key evidence and locations. Place each at act level: victim in Act 1, red herring in Act 2, red herring disarmed in Act 3.
2. **Narrow.** As you write, refine act-level placements to chapters (and scenes where useful).
3. **Shift.** Move Evidence X from Ch5 to Ch7 and pull Evidence Y forward. The tool shows what that breaks instead of leaving you to hunt for it.
4. **Reveal.** Track new findings on existing things: a victim introduced in Ch2 gets a big reveal in Ch5.
5. **Publish.** When a chapter goes out, freeze the board as the reader saw it, export an image, and (later) an interactive version.

Non-goals for the MVP: auth, deployment, multi-user, or a real database server. One SQLite file on your machine.

## What Volume 1 shows today

I scanned the Rittenhouse Dog Walker Volume 1 folder (119 markdown files). Metadata sits in fenced YAML blocks under a `# Meta` heading, not frontmatter. Relationships are 710 wikilinks across 76 targets.

| Entity | Count | Tracked metadata | Notable prose sections |
| --- | --- | --- | --- |
| Characters | 13 | name, age, role, status | involvement, testimony, voice notes, image prompt |
| Discoverables | 31 | name, type, episode introduced, critical, red herring | found at, discovered by, surface meaning, true meaning, connects to, implicates, revisited in |
| Locations | 3 | name, type, recurring | atmosphere, secret connection |
| Episodes | 8 drafted | project, volume, episode, status, word target | goals, evidence planted, carried forward, reveals to reader vs protagonist, hour-by-hour |
| Murder boards | 1 per episode | none (sections plus `%%id:%%` markers) | copied forward each episode, new items marked [NEW] |
| Volume docs | 5 | working title, length, status | culprit answer key, public-vs-truth timeline, pacing map, resolution arc |

### Where it falls short

- **Reveal timing is stored in five places** (episode introduced, revisited in, planted-evidence table, timeline reveals, board snapshot). They can disagree, and one number can't express planted, reframed and paid off.
- **Boards are hand-edited copies.** "What does the reader know at Ep N" means opening that file and trusting it. Ep3's board says it was reconstructed to match the template.
- **Connections are untyped wikilinks** with no chapter and no split between true and reader-inferred. Board ids (`theo`, `card`) are not tied to note ids (T-05, P-01).
- **Metadata is loose:** unrendered Templater placeholders, free-text roles, blank or "unknown" values.
- **Canon changes live in prose.** The Victor Jr./Sr. correction is a callout, with no current-vs-superseded state.

## Core concepts

The design rests on one rule: **timing lives only in beats.** Everything else (boards, "known at chapter N," the bible, exports) is derived from them.

| Concept | What it is |
| --- | --- |
| Project | One mystery (a volume). Holds the structure, cards and settings. |
| Structure node | A tree of act, then chapter, then optional scene. Custom per project, defaulting to three acts. Chapters are added under acts as you narrow down. |
| Card | Anything on the board: victim, suspect, person of interest, evidence, location, event. Has a type, name, private notes and an optional image. |
| Fact | One atomic piece of information on a card, with a **surface** reading (what the reader thinks it means) and a **true** reading (what it actually means). Tagged true, red herring or misleading. |
| Beat | A placement of a fact or card at a structure node: **introduce, plant, surface, reframe, resolve, retire**. Each has an audience (reader, protagonist or both) and a status (planned, drafted, published). |
| Connection | A typed, labeled link between two cards (implicates, alibi, contradicts, found at), with its own reveal beat and a flag for "reader should infer." |
| Snapshot | A frozen record of the reader's view at a published chapter, including card positions. |

### How a reveal works

The victim card is introduced in Ch2 (an `introduce` beat). In Ch5, a `reframe` beat on one of its facts adds the new finding. At any chapter N, the reader's understanding of a card is the latest beat at or before N. Act-level beats, the ones you haven't refined yet, show on the chapter view as "somewhere in Act 1" rather than posing as precise.

### Why surface and true are separate

Your Victor Reese Jr./Sr. misdirect is exactly this: the reader sees one name and builds a case against the wrong man. Keeping both readings on the fact lets the planner show the truth while every reader-facing export shows only the surface.

## Per-chapter board layouts

The published board at the end of Ch1 might hold two cards; by Ch8 it might hold twelve, with some red herrings already gone. You hand-pin cards, and the positions can differ from chapter to chapter and from the final overview.

- **Membership is derived, not stored.** A card is on the board from its first `introduce` beat until a `retire` beat. What happens at a `retire` beat is your choice per card and per chapter: the card leaves the board entirely (a throwaway suspect), or it stays in a resolved look (cleared, crossed out or dimmed) so the reader sees it was dealt with.
- **Layouts are scoped.** There is one *overview* layout for the full board, and optional per-chapter layouts.
- **Positions carry forward.** If Ch4 has no layout of its own, it inherits Ch3's. Move a card at Ch4 and only Ch4 and later chapters that inherit from it change, until a later chapter has its own override.
- **New cards land near their connections** at the current chapter, so you only fix what looks off.
- **Snapshots freeze the layout.** Publishing Ch4 stores the exact positions used, so later rearranging never alters an image you already published.

The planning canvas edits the layout of whichever chapter the scrubber is on.

## Handling shifts and continuity

Moving a beat is one edit. The tool never rewrites other beats on its own. It recomputes a **needs attention** list and shows it right after the move.

| Check | Example it catches |
| --- | --- |
| Connection before its endpoints | Evidence X moves to Ch7, but a connection to it is revealed in Ch5 |
| Reframe before plant | A reveal beat now sits earlier than the beat it reframes |
| Payoff before setup | A red herring is disarmed before it was ever introduced |
| Retire before resolve | A card leaves the board with no beat that explains why |
| Moved published beat | Any change to a beat the reader has already seen |
| Act-level leftovers | Beats still unrefined once their act has chapters |
| Suspicion jumps | A suspect's suspicion level changes with no beat to justify it |

### Lifecycle

Every beat is **planned**, **drafted** or **published**. Moving a planned beat is free. Moving a drafted one is flagged, since the prose may need to change. Moving a published one raises a loud warning, because readers have already seen the old placement.

### Change log

Every edit is logged (what moved, from where, when). Canon corrections like the Jr./Sr. fix become a marked change on the card instead of a callout in a note.

## Data model (SQLite)

Every row has a stable text id (slug or ULID), so exports and snapshots can reference it across edits.

| Table | Key columns |
| --- | --- |
| `projects` | id, title, settings (JSON) |
| `nodes` | id, project, parent, kind (act / chapter / scene), position, title, summary, status, track, story_day |
| `cards` | id, project, type, name, aliases, private_notes, image, canon_status |
| `facts` | id, card, surface_text, true_text, tag (true / red herring / misleading), position |
| `beats` | id, target (fact or card), node, kind, audience, status, note, position |
| `connections` | id, from_card, to_card, type, label, reader_should_infer |
| `connection_beats` | connection, node, kind, status |
| `layouts` | id, scope (overview or a chapter node), card, x, y, pin_style |
| `suspicion` | card, node, level, note |
| `timeline_events` | id, project, when_label, public_version, true_version, linked cards |
| `snapshots` | id, node, taken_at, reader_view (JSON), layout (JSON), image path |
| `changelog` | id, at, entity, change (JSON) |

Notes:

- `nodes.status` and `nodes.track` carry what your Episode Content and Pacing Map hold today (draft status, theft or murder track). Turn, hook, warm beat and antagonist-felt become four optional fields on chapter nodes.
- `position` columns are fractional so reordering never renumbers a whole list.
- Derived views (board membership, known-at-chapter, warnings) are computed in code, not stored.

## UI

Five views, one chapter scrubber shared across all of them.

1. **Structure view.** The act, chapter and scene tree. Add, rename, reorder and split acts into chapters. Each node shows its status and a count of beats placed there.
2. **Beat planner.** A grid of cards and facts down the side against structure nodes across the top. Drag a beat between columns to move it. This is where "Evidence X to Ch7" happens, and where the needs-attention list appears.
3. **Board.** Drag-and-drop canvas with typed cards, drag-from-pin connections, and hand-pinned positions for the chapter selected on the scrubber. Future items show ghosted in overview mode; retired items show crossed out or hidden.
4. **Known at chapter N.** A plain list of what the reader has, grouped by card, with a "changed this chapter" section. A toggle switches between what the reader knows and what the protagonist knows; both ship in the MVP.
5. **Card drawer.** Opens from any card: facts with surface and true readings, the card's beat timeline, connections, and private notes.

A global **needs attention** panel and a **spoiler toggle** sit in the header. The toggle hides every true reading, so you can screenshot the planner without exposing the answer key.

## Outputs for the writing process

The tool writes to an output folder that your writing process reads. Files are regenerated on demand and never hand-edited, so they can't drift from the source.

| Output | Contents |
| --- | --- |
| `project.json` | The full project, with stable ids. The portable canonical export. |
| `bible/characters/`, `bible/evidence/`, `bible/locations/` | One markdown file per card: facts (surface and true), beat timeline, connections, canon notes. |
| `bible/chapters/NN.md` | **Chapter briefing:** what the reader knows going in, what this chapter must plant, surface or reframe, suspicion levels, open warnings, canon guardrails. |
| `bible/timeline.md` | Public-vs-truth master timeline with linked cards. |
| `bible/answer-key.md` | Culprits and true readings. Kept in its own file so it is easy to exclude from anything shared. |

The chapter briefing is the main hand-off to drafting. It replaces opening the Outline, Timeline, Murder Board and Discoverables notes and reconciling them by hand.

A **vault export mode** can also write the same data in your current Obsidian layout (Meta blocks, wikilinks), during the transition only, so existing tooling keeps working until this tool fully takes over. It gets removed after that.

## Publishing and the reader view (post-MVP)

Not in the first build, but the MVP is shaped so it drops in without rework.

- **One function feeds every output:** `readerView(project, chapter)` returns only what the reader has been shown by that chapter: visible cards, surface text, revealed connections, and the hand-pinned layout. It never emits true readings or private notes, so a published image can't leak the answer key.
- **Publish chapter N** = run `readerView`, store the result in `snapshots`, mark that chapter's drafted beats as published.
- **Static image:** a renderer turns the snapshot into SVG, then PNG, in the Murder Board look (corkboard, pins, string).
- **Interactive board:** a single static HTML page with the snapshots embedded as JSON and a chapter slider. It can be hosted anywhere, with no server and no database.
- **Dynamic variant later:** the same page reading `project.json` plus snapshots from a URL, so new chapters appear as you publish.

What the MVP must get right now: stable ids, a strict split between reader-facing and private fields, layouts stored per chapter, and snapshots stored as data (not only as images).

## Volume 1 importer

A one-way, read-only importer seeds a project from your vault. It gives the tool real data from day one and checks the model against something that already exists. The vault is never modified.

| Source | Becomes |
| --- | --- |
| `characters/*.md` Meta block | Cards (victim, suspect, witness, supporting) with role and status |
| `discoverables/*.md` Meta block | Evidence cards; "surface meaning" and "true meaning" become a fact's two readings; red herring and critical become tags |
| `locations/*.md` | Location cards |
| `episodes/NNNN Episode N/` | Chapter nodes with status and word target; "episode introduced" becomes an `introduce` beat |
| Episode Content "Evidence Planted" tables | `plant` beats |
| Episode Timeline "reveals to reader" lists | Reveal beats with audience set to reader |
| "Connects To" and "Who It Implicates" wikilinks | Untyped connections, flagged for you to type |
| Per-episode Murder Board snapshots | Per-chapter layout and membership, where recoverable |
| Volume Dashboard master timeline | Timeline events |

The importer reports what it could not map instead of guessing, for example the free-text role "culprit (murder, by proxy)" or a blank year of birth. A first pass will be rough; the useful result is a list of gaps in the vault data.

## Stack, milestones and open questions

### Stack

Standalone repo, already scaffolded at ~/src/murderboard-planning with an origin set. TypeScript throughout. React with Vite for the UI and React Flow for the board canvas. A small local Node API (Hono or Fastify) over `better-sqlite3`, with Drizzle for schema and migrations. One `npm run dev`. Shared `core` package holding the model, `readerView` and the continuity checks, so the UI, exporters and renderers all use the same logic. Commits use your real git identity, set repo-locally.

### Milestones

| # | Milestone | Done when |
| --- | --- | --- |
| 0 | Repo, schema, migrations, seed script | Empty project opens with default three acts |
| 1 | Importer for Volume 1 | Vault data loads and the gap report reads sensibly |
| 2 | Structure view and beat planner | You can move a beat between chapters and see the needs-attention list |
| 3 | Board with per-chapter layouts | Pin cards at Ch1 and Ch4 differently; positions carry forward |
| 4 | Known-at-chapter view and card drawer | Reveals and reframes show correctly at any chapter, for both reader and protagonist |
| 5 | Bible and chapter briefing export | Briefing for Ch5 reads correctly against the finished prose |
| 6 | Post-MVP: publish, snapshots, static PNG | Publishing a chapter saves an image of what the reader saw |
| 7 | Post-MVP: interactive board | Hosted page with chapter slider |

### Open questions

Settled:

- Retired cards: you choose per card whether they leave the board or stay in a resolved look.
- Suspicion levels are set by hand per chapter, not computed from beats.
- Both reader and protagonist knowledge views are in the MVP.
- Vault export is transition-only and will be removed once this tool takes over.
- Repo: ~/src/murderboard-planning, already scaffolded.

Still open:

- Suspicion levels: a simple 0–5 scale, or named states (unsuspected, suspected, prime suspect, cleared)?
- Package manager and Node version to standardize on.
