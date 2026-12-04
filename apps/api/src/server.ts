import { serve } from '@hono/node-server';
import { buildApp } from './bootstrap';

const { app, dbTarget, store } = await buildApp();
const port = Number(process.env.PORT ?? 8787);

// Local tool: listen on loopback only. (Hosted, the app runs as a Vercel function instead; see index.ts.)
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
  console.log(`API listening on http://127.0.0.1:${info.port}  (db: ${dbTarget}, files: ${store.label})`);
});
