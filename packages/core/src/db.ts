import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

export interface OpenedDb {
  db: Db;
  sqlite: Database.Database;
  close: () => void;
}

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Where the working database lives unless MURDERBOARD_DB says otherwise: <repo>/data/murderboard.db */
export function defaultDbPath(): string {
  return process.env.MURDERBOARD_DB ?? fileURLToPath(new URL('../../../data/murderboard.db', import.meta.url));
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
