import { mkdir, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { ValidationError } from './errors';

/** Where generated files (exports, board images, the interactive page) go: a folder, memory, or Supabase Storage. */
export interface FileStore {
  /** Human-readable location, shown in the app. */
  readonly label: string;
  put(path: string, data: string | Uint8Array): Promise<void>;
  /** The file's bytes, or null when it doesn't exist. */
  get(path: string): Promise<Uint8Array | null>;
  remove(path: string): Promise<void>;
}

const TYPES: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
};

export function contentTypeFor(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

/** Reject anything that could escape the store: absolute paths, `..`, backslashes, empty segments. */
export function checkStorePath(path: string): string {
  if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').some((s) => s === '' || s === '.' || s === '..')) {
    throw new ValidationError(`Refusing to write outside the output folder: ${path}`);
  }
  return path;
}

const toBytes = (data: string | Uint8Array) => (typeof data === 'string' ? new TextEncoder().encode(data) : data);

export function memoryStore(label = 'memory'): FileStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    label,
    files,
    async put(path, data) { files.set(checkStorePath(path), toBytes(data)); },
    async get(path) { return files.get(checkStorePath(path)) ?? null; },
    async remove(path) { files.delete(checkStorePath(path)); },
  };
}

export function localStore(dir: string): FileStore {
  const root = normalize(dir);
  const full = (path: string) => join(root, ...checkStorePath(path).split('/'));
  return {
    label: dir,
    async put(path, data) {
      const target = full(path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, data);
    },
    async get(path) {
      try {
        return new Uint8Array(await readFile(full(path)));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    async remove(path) {
      const target = full(path);
      try {
        await rm(target);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }
      // Tidy up folders we emptied.
      for (let d = dirname(target); d !== root && d.startsWith(root + sep); d = dirname(d)) {
        if ((await readdir(d)).length > 0) break;
        await rmdir(d);
      }
    },
  };
}

export interface SupabaseStoreOptions {
  /** Project URL, e.g. https://abcd.supabase.co */
  url: string;
  /** The service-role key. Server-side only: it bypasses row security. */
  serviceKey: string;
  bucket: string;
  /** For tests. */
  fetch?: typeof fetch;
}

/** Supabase Storage over its REST API, using a private bucket and the service key. */
export function supabaseStore(opts: SupabaseStoreOptions): FileStore {
  const f = opts.fetch ?? fetch;
  const base = `${opts.url.replace(/\/+$/, '')}/storage/v1/object/${encodeURIComponent(opts.bucket)}`;
  const urlFor = (path: string) => `${base}/${checkStorePath(path).split('/').map(encodeURIComponent).join('/')}`;
  const auth = { Authorization: `Bearer ${opts.serviceKey}`, apikey: opts.serviceKey };
  const fail = async (what: string, res: Response) => new Error(`Storage ${what} failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return {
    label: `Supabase Storage (${opts.bucket})`,
    async put(path, data) {
      const res = await f(urlFor(path), { method: 'POST', headers: { ...auth, 'content-type': contentTypeFor(path), 'x-upsert': 'true' }, body: toBytes(data) as BodyInit });
      if (!res.ok) throw await fail(`upload of ${path}`, res);
    },
    async get(path) {
      const res = await f(urlFor(path), { headers: auth });
      if (res.status === 404 || res.status === 400) {
        // Supabase answers a missing object with 400 or 404 depending on version.
        const body = await res.text();
        if (res.status === 404 || /not.?found/i.test(body)) return null;
        throw new Error(`Storage download of ${path} failed (${res.status}): ${body.slice(0, 200)}`);
      }
      if (!res.ok) throw await fail(`download of ${path}`, res);
      return new Uint8Array(await res.arrayBuffer());
    },
    async remove(path) {
      const res = await f(urlFor(path), { method: 'DELETE', headers: auth });
      if (!res.ok && res.status !== 404) throw await fail(`delete of ${path}`, res);
    },
  };
}

/** A folder path or a store, whichever the caller has. */
export function asStore(target: string | FileStore): FileStore {
  return typeof target === 'string' ? localStore(target) : target;
}
