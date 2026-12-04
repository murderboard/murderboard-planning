import type { Executor } from './db';
import { newId } from './ids';
import { changelog } from './schema';

/** Record a change so moves and canon corrections can be traced later. */
export async function logChange(
  db: Executor,
  entry: { projectId: string; entityType: string; entityId: string; change: Record<string, unknown> },
): Promise<void> {
  await db.insert(changelog)
        .values({
          id: newId(),
          projectId: entry.projectId,
          entityType: entry.entityType,
          entityId: entry.entityId,
          change: entry.change,
        });
}
