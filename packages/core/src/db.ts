import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

/** The handle passed to a `db.transaction(...)` callback. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Anything you can run queries on: the database or a transaction. */
export type Executor = Db | Tx;

export interface OpenedDb {
  db: Db;
  sqlite: Database.Database;
  close: () => void;
}

const MIGRATIONS_FOLDER = join(import.meta.dirname, '../drizzle');

/** Where the working database lives unless MURDERBOARD_DB says otherwise: <repo>/data/murderboard.db */
export function defaultDbPath(): string {
  return process.env.MURDERBOARD_DB ?? join(import.meta.dirname, '../../../data/murderboard.db');
}

/**
 * Open (creating if needed) a database, turn on foreign keys, and apply any
 * pending migrations. Pass ':memory:' for tests.
 */
export function openDb(path: string = defaultDbPath()): OpenedDb {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });

  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

  return { db, sqlite, close: () => sqlite.close() };
}
