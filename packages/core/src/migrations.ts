import { createHash } from 'node:crypto';
import { MIGRATIONS } from './migrations.generated';

/** Drizzle's own migration records, built from the bundled migrations instead of reading a folder. */
export function bundledMigrations() {
  return MIGRATIONS.map((m) => ({
    sql: m.query.split('--> statement-breakpoint'),
    bps: m.breakpoints,
    folderMillis: m.when,
    hash: createHash('sha256').update(m.query).digest('hex'),
  }));
}

/** Apply pending migrations. Same as drizzle's `migrate()`, minus the filesystem. */
export async function applyMigrations(db: unknown): Promise<void> {
  const d = db as { dialect: { migrate: (m: unknown, session: unknown, config: unknown) => Promise<void> }; session: unknown };
  await d.dialect.migrate(bundledMigrations(), d.session, {});
}

/** How many migrations ship with this code. */
export const migrationCount = () => MIGRATIONS.length;
