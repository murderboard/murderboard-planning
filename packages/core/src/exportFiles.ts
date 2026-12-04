import type { ExportFile } from './bible';
import { asStore, type FileStore } from './files';

const MANIFEST = '.murderboard-export.json';

export interface WriteResult {
  written: string[];
  unchanged: string[];
  removed: string[];
}

const decode = (b: Uint8Array) => new TextDecoder().decode(b);

/**
 * Write generated files into a folder or store. A manifest records what was generated, so the next run can
 * remove files that no longer exist in the plan (a deleted card, a renamed chapter) without ever touching
 * anything else there.
 */
export async function writeExport(files: ExportFile[], target: string | FileStore): Promise<WriteResult> {
  const store = asStore(target);
  let previous: string[] = [];
  const manifest = await store.get(MANIFEST);
  if (manifest) {
    try {
      const parsed = JSON.parse(decode(manifest)) as { files?: unknown };
      if (Array.isArray(parsed.files)) previous = parsed.files.filter((f): f is string => typeof f === 'string');
    } catch {
      previous = [];
    }
  }

  const result: WriteResult = { written: [], unchanged: [], removed: [] };
  const wanted = new Set(files.map((f) => f.path));
  for (const file of files) {
    const existing = await store.get(file.path);
    if (existing && decode(existing) === file.content) {
      result.unchanged.push(file.path);
      continue;
    }
    await store.put(file.path, file.content);
    result.written.push(file.path);
  }
  for (const old of previous) {
    if (wanted.has(old)) continue;
    if (await store.get(old)) {
      await store.remove(old);
      result.removed.push(old);
    }
  }
  await store.put(MANIFEST, JSON.stringify({ files: [...wanted].sort() }, null, 2) + '\n');
  return result;
}
