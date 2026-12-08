import { Hono } from 'hono';
import { buildApp } from './bootstrap';

/**
 * The entry Vercel runs: a Hono app that builds the real one on the first request (opening the database
 * takes a moment) and reuses it while the function instance stays warm. Locally, server.ts is used instead.
 */
let ready: ReturnType<typeof buildApp> | undefined;
const app = new Hono();
app.all('*', async (c) => {
  const started = Date.now();
  const cold = !ready;
  ready ??= buildApp();
  try {
    const built = await ready;
    const startedHandling = Date.now();
    const res = await built.app.fetch(c.req.raw);
    // One line per request, so a slow one shows where the time went: starting up, or the request itself.
    console.log(`[timing] ${c.req.method} ${new URL(c.req.url).pathname} ${res.status} total=${Date.now() - started}ms startup=${startedHandling - started}ms${cold ? ' (cold start)' : ''}`);
    return res;
  } catch (err) {
    ready = undefined; // try again on the next request rather than staying broken
    console.error('Could not start the API:', err);
    return c.json({ error: 'The server could not start. Check its environment settings.' }, 500);
  }
});

export default app;
