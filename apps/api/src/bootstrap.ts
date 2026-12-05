import { join, resolve } from 'node:path';
import { defaultDbTarget, localStore, openDb, supabaseStore, type FileStore } from '@murderboard/core';
import { createApp } from './app';
import { clerkAllowlist, clerkAuthenticator, clerkConfigFromEnv } from './auth';
import { registerMcpRoutes } from './mcp';
import { createClaudeParser, DEFAULT_IMPORT_MODEL } from './importer';

/** True when the app is reachable from the internet (Vercel, or REQUIRE_AUTH=1). */
export const isHosted = (env: NodeJS.ProcessEnv = process.env) => env.REQUIRE_AUTH === '1' || !!env.VERCEL;

/** Open the database and storage from the environment and build the app. Shared by the local server and Vercel. */
export async function buildApp(env: NodeJS.ProcessEnv = process.env) {
  const hosted = isHosted(env);
  // Hosted must never quietly fall back to an in-process database or a local folder: both would vanish.
  if (hosted && !env.DATABASE_URL) throw new Error('DATABASE_URL is required when hosted.');
  const dbTarget = defaultDbTarget();
  const { db } = await openDb(dbTarget);

  let store: FileStore;
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    store = supabaseStore({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY, bucket: env.SUPABASE_BUCKET ?? 'planner' });
  } else if (hosted) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when hosted.');
  } else {
    // Generated files land in <repo>/output unless MURDERBOARD_OUTPUT says otherwise.
    store = localStore(resolve(env.MURDERBOARD_OUTPUT ?? join(import.meta.dirname, '..', '..', '..', 'output')));
  }

  // Signed-in access via Clerk when CLERK_SECRET_KEY is set (plus ALLOWED_USER_IDS and/or ALLOWED_EMAILS).
  const clerk = clerkConfigFromEnv(env);
  if (clerk && !clerk.allowedUserIds?.length && !clerk.allowedEmails?.length) console.warn('Clerk is configured but ALLOWED_USER_IDS and ALLOWED_EMAILS are both empty, so nobody can sign in.');
  const importModel = env.MURDERBOARD_IMPORT_MODEL ?? DEFAULT_IMPORT_MODEL;
  const apiKey = env.ANTHROPIC_API_KEY;
  const app = createApp(db, { store, ...(clerk ? { authenticate: clerkAuthenticator(clerk) } : {}), requireAuth: hosted, ...(env.CRON_SECRET ? { cronSecret: env.CRON_SECRET } : {}), importModel, ...(apiKey ? { parseNote: createClaudeParser(apiKey, importModel) } : {}) });

  // Claude on the web reaches the plan through /mcp, once MCP_RESOURCE_URL (its public address) is set.
  const publishableKey = env.CLERK_PUBLISHABLE_KEY ?? env.VITE_CLERK_PUBLISHABLE_KEY;
  if (env.MCP_RESOURCE_URL) {
    if (!clerk || !publishableKey) console.warn('MCP_RESOURCE_URL is set but Clerk is not fully configured (CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY), so /mcp is off.');
    else {
      const readOnly = ['1', 'true', 'yes'].includes((env.MURDERBOARD_MCP_READONLY ?? '').toLowerCase());
      registerMcpRoutes(app, db, { resourceUrl: env.MCP_RESOURCE_URL, isAllowed: clerkAllowlist(clerk), readOnly, clerk: { secretKey: clerk.secretKey, publishableKey } });
    }
  }
  return { app, dbTarget, store };
}
