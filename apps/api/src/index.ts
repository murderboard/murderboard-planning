import { Hono } from 'hono';
import { buildApp } from './bootstrap';

/**
 * The entry Vercel runs: a Hono app that builds the real one on the first request (opening the database
 * takes a moment) and reuses it while the function instance stays warm. Locally, server.ts is used instead.
 */
let ready: ReturnType<typeof buildApp> | undefined;
const app = new Hono();
app.all('*', async (c) => {
  ready ??= buildApp();
  try {
    return (await ready).app.fetch(c.req.raw);
  } catch (err) {
    ready = undefined; // try again on the next request rather than staying broken
    console.error('Could not start the API:', err);
    return c.json({ error: 'The server could not start. Check its environment settings.' }, 500);
  }
});

export default app;
