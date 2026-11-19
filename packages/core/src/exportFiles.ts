import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import type { ExportFile } from './bible';
import { ValidationError } from './errors';

const MANIFEST = '.murderboard-export.json';

export interface WriteResult {
  written: string[];
  unchanged: string[];
  removed: string[];
}

function safePath(root: string, relative: string): string {
  const full = normalize(join(root, relative));
  if (relative.startsWith('/') || relative.includes('..') || !full.startsWith(normalize(root) + sep)) {
    throw new ValidationError(`Refusing to write outside the output folder: ${relative}`);
  }
  return full;
}

/**
 * Write generated files into a folder. A manifest records what was generated, so the next run can remove
 * files that no longer exist in the plan (a deleted card, a renamed chapter) without ever touching
 * anything else in the folder.
 */
export function writeExport(files: ExportFile[], dir: string): WriteResult {
  mkdirSync(dir, { recursive: true });
  const manifestPath = join(dir, MANIFEST);
  let previous: string[] = [];
  if (existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as { files?: unknown };
      if (Array.isArray(parsed.files)) previous = parsed.files.filter((f): f is string => typeof f === 'string');
    } catch {
      previous = [];
    }
  }

  const result: WriteResult = { written: [], unchanged: [], removed: [] };
  const wanted = new Set(files.map((f) => f.path));
  for (const file of files) {
    const target = safePath(dir, file.path);
    if (existsSync(target) && readFileSync(target, 'utf8') === file.content) {
      result.unchanged.push(file.path);
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
    result.written.push(file.path);
  }
  for (const old of previous) {
    if (wanted.has(old)) continue;
    const target = safePath(dir, old);
    if (existsSync(target)) {
      rmSync(target);
      result.removed.push(old);
      // Tidy up folders we emptied.
      for (let d = dirname(target); d !== normalize(dir) && existsSync(d) && readdirSync(d).length === 0; d = dirname(d)) rmdirSync(d);
    }
  }
  writeFileSync(manifestPath, JSON.stringify({ files: [...wanted].sort() }, null, 2) + '\n');
  return result;
}
