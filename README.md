# murderboard-planning

A local-first planner for murder mysteries. Plot cards (victims, suspects, evidence, locations), place the reveals chapter by chapter, keep the plan honest as the draft shifts, and generate the story bible and published Murder Board images from it.

The full plan is in [docs/PLAN.md](docs/PLAN.md).

## Status

Milestone 0 (scaffold): schema, migrations, a seed script, and a thin API and web shell that opens a project with three acts. No planning features yet.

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
