import { asc, eq } from 'drizzle-orm';
import type { Db } from './db';
import { newId } from './ids';
import { POSITION_STEP } from './positions';
import { nodes, projects } from './schema';

export type Project = typeof projects.$inferSelect;
export type StructureNode = typeof nodes.$inferSelect;

export interface NodeTree {
  node: StructureNode;
  children: NodeTree[];
}

export interface ProjectTree {
  project: Project;
  /** Top-level nodes (acts), in order, each with its chapters and scenes beneath. */
  structure: NodeTree[];
}

export const DEFAULT_ACTS: readonly string[] = ['Act 1', 'Act 2', 'Act 3'];

export interface CreateProjectInput {
  title: string;
  /** Act titles. Defaults to three acts; a project can use any number >= 1. */
  acts?: readonly string[];
}

/** Create a project with its acts, all in one transaction. */
export async function createProject(db: Db, input: CreateProjectInput): Promise<ProjectTree> {
  const title = input.title.trim();
  if (!title) throw new Error('A project needs a title.');

  const acts = (input.acts ?? DEFAULT_ACTS).map((a) => a.trim());
  if (acts.length === 0) throw new Error('A project needs at least one act.');
  if (acts.some((a) => !a)) throw new Error('Act titles cannot be empty.');

  const projectId = newId();

  await db.transaction(async (tx) => {
        await tx.insert(projects).values({ id: projectId, title });
        await tx.insert(nodes)
                .values(
                  acts.map((actTitle, i) => ({
                    id: newId(),
                    projectId,
                    parentId: null,
                    kind: 'act' as const,
                    position: (i + 1) * POSITION_STEP,
                    title: actTitle,
                  })),
                );
      });

  const tree = await getProjectTree(db, projectId);
  if (!tree) throw new Error('Project was not found after creation.');
  return tree;
}

export async function listProjects(db: Db): Promise<Project[]> {
  return await db.select().from(projects).orderBy(asc(projects.createdAt), asc(projects.id));
}

export async function getProjectTree(db: Db, projectId: string): Promise<ProjectTree | undefined> {
  const project = (await db.select().from(projects).where(eq(projects.id, projectId)))[0];
  if (!project) return undefined;

  const all = await db
      .select()
      .from(nodes)
      .where(eq(nodes.projectId, projectId))
      .orderBy(asc(nodes.position), asc(nodes.id));

  const byId = new Map<string, NodeTree>(all.map((node) => [node.id, { node, children: [] }]));
  const structure: NodeTree[] = [];
  for (const entry of byId.values()) {
    const parent = entry.node.parentId ? byId.get(entry.node.parentId) : undefined;
    (parent ? parent.children : structure).push(entry);
  }
  return { project, structure };
}
