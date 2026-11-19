# murderboard-planning

A local-first planner for murder mysteries. Plot cards (victims, suspects, evidence, locations), place the reveals chapter by chapter, keep the plan honest as the draft shifts, and generate the story bible and published Murder Board images from it.

The full plan is in [docs/PLAN.md](docs/PLAN.md).

## Status

Milestone 1 (structure view and beat planner): add acts and chapters, add cards and facts, place beats (introduce, plant, surface, reframe, resolve, retire) on acts or chapters, and drag a beat to another chapter (or use "Move to" in the beat editor). A "Needs attention" list flags beats that now look out of order after a move. Moving a drafted beat warns; moving or deleting a published beat asks first.

Milestone 2 (board with per-chapter layouts): a Board tab with a chapter scrubber. The board shows the cards the reader has met by the end of the chosen chapter (from introduce and retire beats; a retired card either leaves or stays marked resolved, your choice per beat). Drag cards to pin them for that chapter; later chapters follow the pin until they have their own, and the overview has its own layout. Drag from a card's right dot to another card to connect them, choose the chapter where the link is revealed, and tag it with a type, label and whether the reader should infer it. New cards are placed next to the cards they connect to until you pin them.

Milestone 3 (known at chapter and card drawer): a "Known at chapter" tab shows what the reader (or the protagonist, via a toggle) has learned by the end of a chapter, grouped by card, with a "changed in this chapter" list. A fact shows its surface text until a reframe or resolve beat reveals more, and the view never includes true readings that no beat has revealed, fact tags or private notes. Click any card name (planner, board or known view) to open the card drawer: edit the card and its private notes, edit each fact's surface and true readings, see the card's beat timeline, connections and warnings.

Not built yet: story bible and chapter briefing export (M4), suspicion levels (set per chapter; arrives with the briefing).

## Setup

Requires Node 22 or newer (`.nvmrc` is set).

```sh
npm install
npm run dev      # API on http://127.0.0.1:8787, web on http://localhost:5173
```

On first run the web page asks you to name a project and creates it with three acts. You can also run `npm run db:seed` to create an "Untitled mystery".

`better-sqlite3` is a native module. `npm install` normally downloads a prebuilt binary for your machine; if it has to compile instead, you need the Xcode command line tools (`xcode-select --install`).

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | API and web together |
| `npm test` | All tests (Vitest) |
| `npm run typecheck` | TypeScript project build check |
| `npm run build` | Production build of the web app |
| `npm run db:generate` | Generate a SQL migration after editing `packages/core/src/schema.ts` |
| `npm run db:seed` | Create an empty project if the database has none |

## Layout

```
packages/core   schema, migrations, database helpers, project logic (shared by everything)
apps/api        small Hono API on loopback only; no auth, it is a local tool
apps/web        Vite and React UI
data/           the SQLite working file (data/murderboard.db) lives here and is not committed
docs/           plan and design notes
```

The database lives at `data/murderboard.db`. Set `MURDERBOARD_DB` to use a different file.

Migrations are applied automatically whenever the database is opened.
