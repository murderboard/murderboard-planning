import { buildProjectJson } from './bible';
import type { Db } from './db';
import type { FileStore } from './files';
import { listProjects } from './projects';

/** How many days of nightly backups are kept. */
export const BACKUP_DAYS = 30;

const day = (d: Date) => d.toISOString().slice(0, 10);

export const backupPath = (projectId: string, date: string) => `backups/${projectId}/${date}.json`;

export interface BackupResult {
  date: string;
  saved: string[];
  /** Paths of backups that were old enough to be pruned. */
  pruned: string[];
}

/**
 * Save each project's project.json as backups/<project>/<date>.json, and drop the one that just fell out of the
 * retention window. Running twice in a day just overwrites that day's copy. Needs no listing of the store: the
 * old file's name is known from the date.
 */
export async function runBackup(db: Db, store: FileStore, now: Date = new Date()): Promise<BackupResult> {
  const date = day(now);
  const expired = day(new Date(now.getTime() - BACKUP_DAYS * 86_400_000));
  const saved: string[] = [];
  const pruned: string[] = [];
  for (const project of await listProjects(db)) {
    const path = backupPath(project.id, date);
    await store.put(path, await buildProjectJson(db, project.id));
    saved.push(path);
    const old = backupPath(project.id, expired);
    await store.remove(old);
    pruned.push(old);
  }
  return { date, saved, pruned };
}
