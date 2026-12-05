import { randomBytes } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db } from './db';
import { NotFoundError, ValidationError } from './errors';
import { newId } from './ids';
import { projects, shares } from './schema';

export type Share = typeof shares.$inferSelect;

const MAX_LABEL = 80;

/** 32 random bytes, URL-safe: 256 bits, so a link can't be guessed. */
export const newShareToken = () => randomBytes(32).toString('base64url');

export async function createShare(db: Db, projectId: string, label?: string | null): Promise<Share> {
  if (!(await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)))[0]) throw new NotFoundError('Project not found.');
  const clean = label?.trim() || null;
  if (clean && clean.length > MAX_LABEL) throw new ValidationError(`"label" must be ${MAX_LABEL} characters or fewer.`);
  const row = { id: newId(), projectId, token: newShareToken(), label: clean };
  return (await db.insert(shares).values(row).returning())[0]!;
}

/** Active (not revoked) links for a project, oldest first. */
export async function listShares(db: Db, projectId: string): Promise<Share[]> {
  return db.select().from(shares).where(and(eq(shares.projectId, projectId), isNull(shares.revokedAt))).orderBy(asc(shares.createdAt), asc(shares.id));
}

/** Stop a link working. Revoking twice is fine. */
export async function revokeShare(db: Db, shareId: string): Promise<void> {
  const [row] = await db.update(shares).set({ revokedAt: new Date() }).where(and(eq(shares.id, shareId), isNull(shares.revokedAt))).returning({ id: shares.id });
  if (!row && !(await db.select({ id: shares.id }).from(shares).where(eq(shares.id, shareId)))[0]) throw new NotFoundError('Link not found.');
}

/** The project a live link points at, or null for an unknown or revoked token. */
export async function findShare(db: Db, token: string): Promise<{ share: Share; projectTitle: string } | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await db
    .select({ share: shares, projectTitle: projects.title })
    .from(shares)
    .innerJoin(projects, eq(shares.projectId, projects.id))
    .where(and(eq(shares.token, token), isNull(shares.revokedAt)));
  return row ?? null;
}
