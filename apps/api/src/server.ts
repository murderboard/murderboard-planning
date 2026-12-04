import { serve } from '@hono/node-server';
import { join, resolve } from 'node:path';
import { defaultDbTarget, localStore, openDb, supabaseStore } from '@murderboard/core';
import { createApp } from './app';
import { clerkAuthenticator, clerkConfigFromEnv } from './auth';
import { createClaudeParser, DEFAULT_IMPORT_MODEL } from './importer';

const dbPath = defaultDbTarget();
const { db } = await openDb(dbPath);
// Generated files land in <repo>/output unless MURDERBOARD_OUTPUT says otherwise.
const outputDir = resolve(process.env.MURDERBOARD_OUTPUT ?? join(import.meta.dirname, '..', '..', '..', 'output'));
// With SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set, generated files live in a private Storage bucket.
const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const store = supabaseUrl && serviceKey ? supabaseStore({ url: supabaseUrl, serviceKey, bucket: process.env.SUPABASE_BUCKET ?? 'planner' }) : localStore(outputDir);
const importModel = process.env.MURDERBOARD_IMPORT_MODEL ?? DEFAULT_IMPORT_MODEL;
const apiKey = process.env.ANTHROPIC_API_KEY;
// Signed-in access via Clerk when CLERK_SECRET_KEY is set (plus ALLOWED_USER_IDS and/or ALLOWED_EMAILS).
// Without it this is the local tool, which only listens on loopback.
const clerk = clerkConfigFromEnv();
const hosted = process.env.REQUIRE_AUTH === '1' || !!process.env.VERCEL;
if (clerk && !clerk.allowedUserIds?.length && !clerk.allowedEmails?.length) console.warn('Clerk is configured but ALLOWED_USER_IDS and ALLOWED_EMAILS are both empty, so nobody can sign in.');
const app = createApp(db, { store, ...(clerk ? { authenticate: clerkAuthenticator(clerk) } : {}), requireAuth: hosted, importModel, ...(apiKey ? { parseNote: createClaudeParser(apiKey, importModel) } : {}) });

const port = Number(process.env.PORT ?? 8787);

// Local tool, no auth: listen on loopback only.
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
  console.log(`API listening on http://127.0.0.1:${info.port}  (db: ${dbPath}, files: ${store.label})`);
});
