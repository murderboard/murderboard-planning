import { serve } from '@hono/node-server';
import { join, resolve } from 'node:path';
import { defaultDbPath, openDb } from '@murderboard/core';
import { createApp } from './app';

const dbPath = defaultDbPath();
const { db } = openDb(dbPath);
// Generated files land in <repo>/output unless MURDERBOARD_OUTPUT says otherwise.
const outputDir = resolve(process.env.MURDERBOARD_OUTPUT ?? join(import.meta.dirname, '..', '..', '..', 'output'));
const app = createApp(db, { outputDir });

const port = Number(process.env.PORT ?? 8787);

// Local tool, no auth: listen on loopback only.
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
  console.log(`API listening on http://127.0.0.1:${info.port}  (db: ${dbPath}, output: ${outputDir})`);
});
