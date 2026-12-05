import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { requireAuth, type Authenticator } from './auth';
import { registerPlannerRoutes, type RouteOptions } from './routes';
import { createProject, getProjectTree, listProjects, runBackup, type Db } from '@murderboard/core';

/** Build the HTTP app around a database. Kept separate from the server so tests can call it directly. */
export interface AppOptions extends RouteOptions {
  /** Checks who is signed in. Leave out for the local tool on loopback, which has no sign-in. */
  authenticate?: Authenticator;
  /** Refuse everything unless `authenticate` is set. True whenever the app is reachable from the internet. */
  requireAuth?: boolean;
  /** Lets the scheduled job at /cron/backup in. Without it that route is off. */
  cronSecret?: string;
}

export function createApp(db: Db, options: AppOptions = {}) {
  const app = new Hono();
  if (options.authenticate || options.requireAuth) app.use('/api/*', requireAuth(options.authenticate ?? null));

  // The nightly backup, called by Vercel's scheduler with `Authorization: Bearer <CRON_SECRET>`. Outside /api, so it has
  // its own check instead of sign-in, and it is closed unless the secret is set.
  app.get('/cron/backup', async (c) => {
    const secret = options.cronSecret;
    if (!secret || !options.store) return c.json({ error: 'Backups are not configured on this server.' }, 503);
    const given = Buffer.from(/^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1] ?? '');
    const want = Buffer.from(secret);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return c.json({ error: 'Not allowed.' }, 401);
    const result = await runBackup(db, options.store);
    return c.json({ date: result.date, saved: result.saved.length });
  });

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.get('/api/projects', async (c) => c.json({ projects: await listProjects(db) }));

  app.post('/api/projects', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    if (typeof body !== 'object' || body === null) {
      return c.json({ error: 'Send a JSON body like {"title": "My mystery"}.' }, 400);
    }
    const { title, acts } = body as { title?: unknown; acts?: unknown };
    if (typeof title !== 'string') return c.json({ error: '"title" must be a string.' }, 400);
    if (acts !== undefined && !(Array.isArray(acts) && acts.every((a) => typeof a === 'string'))) {
      return c.json({ error: '"acts" must be an array of strings.' }, 400);
    }
    try {
      const tree = await createProject(db, { title, ...(acts ? { acts: acts as string[] } : {}) });
      return c.json(tree, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Could not create the project.' }, 400);
    }
  });

  app.get('/api/projects/:id', async (c) => {
    const tree = await getProjectTree(db, c.req.param('id'));
    return tree ? c.json(tree) : c.json({ error: 'Project not found.' }, 404);
  });

  registerPlannerRoutes(app, db, options);

  return app;
}
