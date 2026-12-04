import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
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

const MIGRATIONS_FOLDER = join(import.meta.dirname, '../drizzle');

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
    const client = postgres(target, { prepare: false, // One connection per serverless instance: the pooler does the sharing.
      max: Number(process.env.DATABASE_POOL_MAX ?? (process.env.VERCEL ? 1 : 5)) });
    const db = drizzlePostgres(client, { schema });
    if (process.env.SKIP_MIGRATIONS !== '1') await migratePostgres(db, { migrationsFolder: MIGRATIONS_FOLDER });
    return { db, query: async (text, params = []) => (await client.unsafe(text, params as never[])) as never, close: () => client.end() };
  }

  const inMemory = target === ':memory:' || target.startsWith('memory://');
  if (inMemory) {
    // Migrate once per process, then start every throwaway database from that snapshot.
    const client = await PGlite.create({ loadDataDir: await migratedTemplate() });
    return { db: drizzlePglite(client, { schema }), query: async (text, params = []) => (await client.query(text, params)).rows as never, close: () => client.close() };
  }
  mkdirSync(target, { recursive: true });
  const client = new PGlite(target);
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return { db, query: async (text, params = []) => (await client.query(text, params)).rows as never, close: () => client.close() };
}

let template: Promise<Blob | File> | undefined;
function migratedTemplate(): Promise<Blob | File> {
  template ??= (async () => {
    const client = new PGlite();
    await migratePglite(drizzlePglite(client, { schema }), { migrationsFolder: MIGRATIONS_FOLDER });
    const dump = await client.dumpDataDir('none');
    await client.close();
    return dump;
  })();
  return template;
}
