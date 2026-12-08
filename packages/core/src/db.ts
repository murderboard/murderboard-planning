import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { applyMigrations, migrationCount } from './migrations';
import * as schema from './schema';

/** Works the same on PGlite (local files and tests) and on Postgres (Supabase). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The handle passed to a `db.transaction(...)` callback. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Anything you can run queries on: the database or a transaction. */
export type Executor = Db | Tx;

export interface OpenedDb {
  db: Db;
  /** Run a raw SQL statement with $1, $2... placeholders and get the rows back. For tests and scripts. */
  query: <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;
  close: () => Promise<void>;
}

/**
 * Where the database is, unless told otherwise: DATABASE_URL (a Postgres connection string, e.g. Supabase),
 * else MURDERBOARD_DB (a folder for a local PGlite database), else <repo>/data/pglite.
 */
export function defaultDbTarget(): string {
  return process.env.DATABASE_URL ?? process.env.MURDERBOARD_DB ?? join(import.meta.dirname, '../../../data/pglite');
}

const isPostgresUrl = (target: string) => /^postgres(ql)?:\/\//i.test(target);

/**
 * Open a database and apply any pending migrations.
 * - a `postgres://` URL connects to a Postgres server (Supabase);
 * - `:memory:` (or `memory://`) is a throwaway in-process Postgres, for tests;
 * - anything else is a folder holding a local in-process Postgres (PGlite), created if needed.
 */
export async function openDb(target: string = defaultDbTarget()): Promise<OpenedDb> {
  if (isPostgresUrl(target)) {
    // `prepare: false` keeps this working through Supabase's transaction pooler.
    const client = postgres(target, {
      prepare: false,
      // One connection per serverless instance: the pooler does the sharing.
      max: Number(process.env.DATABASE_POOL_MAX ?? (process.env.VERCEL ? 1 : 5)),
      // Send one query at a time on a connection. Supavisor before 2.10 (Supabase's port 6543) never answers pipelined queries, and
      // saving a fact reloads the planner and the card at once, so two requests shared the connection and both hung until Vercel's 300s limit.
      max_pipeline: 1,
      // Backstop: if the pooler ever stops answering, fail the query in seconds (and reconnect) instead of hanging the request.
      query_timeout: Number(process.env.DATABASE_QUERY_TIMEOUT ?? 30),
    });
    const db = drizzlePostgres(client, { schema });
    if (process.env.SKIP_MIGRATIONS !== '1' && !(await migrationsCurrent(client))) await applyMigrations(db);
    return { db, query: async (text, params = []) => (await client.unsafe(text, params as never[])) as never, close: () => client.end() };
  }

  // The in-process database is only for local use and tests, so it is loaded on demand: it is large and slows a cold start.
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle: drizzlePglite } = await import('drizzle-orm/pglite');
  const inMemory = target === ':memory:' || target.startsWith('memory://');
  if (inMemory) {
    // Migrate once per process, then start every throwaway database from that snapshot.
    const client = await PGlite.create({ loadDataDir: await migratedTemplate(PGlite, drizzlePglite) });
    return { db: drizzlePglite(client, { schema }), query: async (text, params = []) => (await client.query(text, params)).rows as never, close: () => client.close() };
  }
  mkdirSync(target, { recursive: true });
  const client = new PGlite(target);
  const db = drizzlePglite(client, { schema });
  await applyMigrations(db);
  return { db, query: async (text, params = []) => (await client.query(text, params)).rows as never, close: () => client.close() };
}

let template: Promise<Blob | File> | undefined;
function migratedTemplate(PGliteClass: typeof PGlite, drizzlePglite: (c: PGlite, o: { schema: typeof schema }) => unknown): Promise<Blob | File> {
  template ??= (async () => {
    const client = new PGliteClass();
    await applyMigrations(drizzlePglite(client, { schema }));
    const dump = await client.dumpDataDir('none');
    await client.close();
    return dump;
  })();
  return template;
}

/** One quick question instead of re-running every migration on every cold start. False when unsure, so migrations then run. */
async function migrationsCurrent(client: ReturnType<typeof postgres>): Promise<boolean> {
  try {
    const rows = await client`select count(*)::int as n from drizzle.__drizzle_migrations`;
    return (rows[0]?.n as number | undefined) === migrationCount();
  } catch {
    return false;
  }
}
