import { serve } from '@hono/node-server';
import { defaultDbPath, openDb } from '@murderboard/core';
import { createApp } from './app';

const dbPath = defaultDbPath();
const { db } = openDb(dbPath);
const app = createApp(db);

const port = Number(process.env.PORT ?? 8787);

// Local tool, no auth: listen on loopback only.
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
  console.log(`API listening on http://127.0.0.1:${info.port}  (db: ${dbPath})`);
});
