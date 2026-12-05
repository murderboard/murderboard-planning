# murderboard-planning

A local-first planner for murder mysteries. Plot cards (victims, suspects, evidence, locations), place the reveals chapter by chapter, keep the plan honest as the draft shifts, and generate the story bible and published Murder Board images from it.

The full plan is in [docs/PLAN.md](docs/PLAN.md).

## Status

Milestones 0 to 6 are in place on `feature/mvp`:

- bulk import of existing notes with Claude, reviewed before saving
- a Story tab to add, rename, delete and drag-and-drop acts, chapters and scenes (a chapter can move into another act, a scene into another chapter; there is also a Move form for phones), and edit the details briefings use, plus free-form labelled details such as POV or setting on any of them, plus the beat planner, with a needs-attention list and filters (hide card types, focus on one card, hide fact rows; your choice is remembered per browser). Cards can also be hidden for good (kept for reference, off the planner, board, known view and published boards, and imported already hidden for people related to a story but not in it)
- the board, with hand-pinned layouts per chapter
- "known at chapter" for the reader and the protagonist, and a card drawer
- publishing: **Publish chapter** (Export tab) freezes the reader's view of the board as a snapshot and saves it as `boards/NN-title.png`, `.svg` and `.json` in the output folder
- an interactive board: `board/index.html`, one self-contained file with every published chapter embedded and a chapter slider (new cards and facts highlighted, click a card for details); host it anywhere or open it from disk
- suspicion levels (set by hand per chapter), a timeline of what really happened, and the export:
  `project.json`, a bible page per card, a briefing per chapter, the timeline and an answer key

### Publishing

A snapshot is built only from what the reader has been shown (names, surface text, revealed connections, suspicion level, pinned positions), never true readings or private notes. It is stored as data, so rearranging the board later does not change a board you already published. Publishing again keeps the old snapshot and takes a new one. Publishing marks that chapter's beats published, so later edits to them ask for confirmation. Images are drawn with `@resvg/resvg-js` and use system fonts (Georgia on a Mac).

### Bulk import

The **Import** tab reads existing notes (markdown or text files, a folder, or pasted text) with Claude and proposes cards, with facts (what the reader sees versus what is really true), aliases and private notes. You review and edit everything, choose create, merge into an existing card or skip for each, and only then is anything saved. It matches existing cards by name or alias, and merging never duplicates a fact.

It needs an Anthropic API key, and the notes' contents are sent to Claude, so it is off until you set one:

```sh
cp .env.example .env   # then set ANTHROPIC_API_KEY in .env
npm run dev
```

`.env` is gitignored. You can also pass it inline: `ANTHROPIC_API_KEY=sk-... npm run dev`.

`MURDERBOARD_IMPORT_MODEL` overrides the model (default `claude-sonnet-5-5`). Limits: 40 notes per run, 60,000 characters each. Descriptive material (background, family history, appearance) becomes titled reference notes on the card, and only discrete clues, claims, alibis and secrets become tracked facts. Cards only for now: it does not place beats, chapters or connections.

### Interactive board

Publishing a chapter also rewrites `board/index.html` in the output folder, and the Export tab links to a live copy. It is built only from snapshots, so it cannot show anything the reader has not seen. It makes no network requests. A version that reads new chapters from a URL, so you don't re-host after each publish, is not built yet.

### Export

The **Export** tab previews any chapter briefing and writes the generated files to `output/` (override with `MURDERBOARD_OUTPUT`). A manifest, `.murderboard-export.json`, records what was generated, so regenerating removes only files the tool made earlier. Briefings, card pages and the answer key are for the author and include true readings and private notes; keep `output/` out of anything you share.

There is no "culprit" field yet, so the answer key lists every fact whose true reading differs from what the reader sees, plus private notes.

## Setup

Requires Node 22 or newer (`.nvmrc` is set).

```sh
npm install
npm run dev        # web on your network (phone-friendly), API on loopback http://127.0.0.1:8787
npm run dev:local  # everything on this machine only
```

On first run the web page asks you to name a project and creates it with three acts. You can also run `npm run db:seed` to create an "Untitled mystery".

The database is Postgres. Locally it runs in-process through [PGlite](https://pglite.dev) (no server to install); set `DATABASE_URL` to a `postgres://` connection string (for example Supabase) to use a real server instead.

## Signing in (hosted use)

Locally there is no sign-in; the API only listens on your own machine. When it is hosted, set `CLERK_SECRET_KEY`, `VITE_CLERK_PUBLISHABLE_KEY` and an allowlist (`ALLOWED_USER_IDS` or `ALLOWED_EMAILS`); see `.env.example`. Everything under `/api` then needs a signed-in, allowed person (the Clerk session cookie or a Bearer token). The allowlist matters because anyone can create a Clerk account; being signed in to Clerk is not enough. On Vercel, or with `REQUIRE_AUTH=1`, the server refuses all requests if sign-in isn't configured rather than serving the plan open. Also turn on Clerk's sign-up restrictions in its dashboard so strangers can't create accounts at all.

## Deploying on Vercel

`vercel.json` defines two services in one project: the web app (`apps/web`, static) and the API (`apps/api/src/index.ts`, a Hono function), with `/api/*` routed to the API. Import the repo in Vercel with the Services preset and set the environment from `.env.example` (`DATABASE_URL` with Supabase's pooler URL, the Supabase storage keys, and the Clerk keys and allowlist). Hosted, the API refuses to start without a real database and file storage instead of falling back to throwaway ones. Run `npm run db:migrate` against `DATABASE_URL` before a deploy that changes the schema (set `SKIP_MIGRATIONS=1` to stop the function doing it on startup).

## Backups

- **Nightly:** once a day a scheduled job (Vercel cron, `/cron/backup`) saves each project's `project.json` to your storage bucket as `backups/<project id>/<date>.json` and drops the copy from 30 days ago. It needs `CRON_SECRET` set in Vercel (any long random string); without it the route is off.
- **By hand:** the Export tab has **Download backup**, a single JSON file of the whole plan. Keep a copy somewhere that isn't your Supabase account.
- **Not covered:** published board images and other generated files live in storage but aren't copied; they can be regenerated from the plan. There is no in-app restore yet, so a backup is for rebuilding by hand or with a script.

## Share links

On the Export tab, once a chapter is published, **Share links** makes a link like `https://<your site>/s/<long random token>` that opens the interactive board for anyone, with no sign-in. It shows only the published reader view (never private notes, true readings or unpublished beats), is marked `noindex`, and can be revoked at any time. Unknown and revoked links look identical. Everything else under `/api` still needs sign-in.

## Using it on your phone

`npm run dev` listens on your network. On the same Wi-Fi, open the `Network:` address Vite prints (for example `http://192.168.1.23:5173`), or find your laptop's address with `ipconfig getifaddr en0`. Allow incoming connections if macOS asks. Only the web server is exposed: it forwards `/api` to the API, which stays on loopback. There is no login, so anyone on the same network can open and edit it. On a network you don't trust, use `npm run dev:local`, which serves only this machine.

## Agents (MCP)

`apps/mcp` is an [MCP](https://modelcontextprotocol.io) server, so Claude Code and other agents can query the plan directly instead of reading exports, and save a brainstorm into it as you talk. It opens the same database as the app through `packages/core`, so it always sees the current plan. Agents can add and edit but not delete, and can't change what readers have already seen. Set `MURDERBOARD_MCP_READONLY=1` to allow reading only.

In this repo, Claude Code picks it up from `.mcp.json` (approve it the first time). To connect Claude Code from other folders, the Claude desktop app or other MCP clients, see [docs/MCP.md](docs/MCP.md). claude.ai on the web and mobile can't connect yet.

| Tool | What it returns |
| --- | --- |
| `list_projects` | Projects and ids |
| `get_outline` | Acts, chapters and scenes with ids, plus every card by type. Start here |
| `list_cards` | Cards filtered by type or name/alias |
| `get_card` | One card in full: notes, facts (surface and true), placements, connections, suspicion |
| `what_audience_knows` | What the reader or protagonist knows by a given act, chapter or scene. Never includes the answer key |
| `get_chapter_briefing` | The writing briefing for a chapter |
| `get_beat_plan` | Every beat in story order, with the answer key |
| `get_timeline` | In-world chronology, public and true versions |
| `get_continuity_issues` | The app's continuity warnings |

| Write tool | What it does |
| --- | --- |
| `create_card` | New card, with aliases, private notes, facts and note sections in one call. Refuses a name already in use |
| `add_facts` | Add facts (surface text, true meaning, tag) to a card |
| `update_fact` | Rewrite a fact's text, true meaning or tag |
| `update_card` | Change a card's name, type, aliases, private notes or culprit flag |
| `add_card_note` | Append to a card's reference notes, e.g. a brainstorm summary |
| `promote_fact` | Make a fact its own finding card, linked back to where it came from |
| `connect_cards` | Link two cards, optionally revealed at a chapter or scene |
| `place_beat` | Introduce, plant, surface, reframe, resolve or retire something in the story |
| `add_structure_node` | Add an act, chapter or scene |
| `add_timeline_event` | Add an in-world event, public and true versions |

`projectId` can be left out when there is only one project. `MURDERBOARD_DB` works here too.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | API and web together, web reachable from your network |
| `npm run dev:local` | API and web together, this machine only |
| `npm test` | All tests (Vitest) |
| `npm run typecheck` | TypeScript project build check |
| `npm run build` | Production build of the web app |
| `npm run db:generate` | Generate a SQL migration after editing `packages/core/src/schema.ts` |
| `npm run mcp` | Start the MCP server on stdio (normally your agent starts it) |
| `npm run db:seed` | Create an empty project if the database has none |

## Layout

```
packages/core   schema, migrations, database helpers, project logic (shared by everything)
apps/api        small Hono API on loopback only; no auth, it is a local tool
apps/web        Vite and React UI
apps/mcp        MCP server for agents, over stdio
data/           the local PGlite database (data/pglite/) lives here and is not committed
docs/           plan, design notes and how to connect agents (MCP.md)
```

Generated files (the bible export, board images, the interactive page) go to `output/` by default (`MURDERBOARD_OUTPUT` changes it). Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (and optionally `SUPABASE_BUCKET`, default `planner`) to put them in a private Supabase Storage bucket instead. The Export tab can also download the bible or the published boards as a zip, which needs no folder at all.

The local database lives in the folder `data/pglite`. Set `MURDERBOARD_DB` to use a different folder, or `DATABASE_URL` to use a Postgres server. The old SQLite file (`data/murderboard.db`) is no longer read; it gets imported into the new database by the migration script.

Migrations are applied automatically whenever the database is opened.
