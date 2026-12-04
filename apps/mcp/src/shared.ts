import { z } from 'zod';
import { ConfirmationRequiredError, NotFoundError, ValidationError, listProjects, type Db } from '@murderboard/core';

export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });
const fail = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }], isError: true });

/** Run a handler, turning the core's expected errors into a tool error the agent can read. */
export async function safely(fn: () => string | Promise<string>): Promise<ToolResult> {
  try {
    return text(await fn());
  } catch (err) {
    if (err instanceof NotFoundError || err instanceof ValidationError) return fail(err.message);
    // Agents never confirm changes to published content; that stays a decision for the writer, in the app.
    if (err instanceof ConfirmationRequiredError) return fail(`${err.message} Agents can't change what readers have already seen; ask the writer to make this change in the app.`);
    throw err;
  }
}

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export const projectIdArg = z.string().optional().describe('Project id from list_projects. May be left out when there is only one project.');

/** Use the given project, or the only one there is. */
export async function resolveProjectId(db: Db, projectId: string | undefined): Promise<string> {
  if (projectId) return projectId;
  const all = await listProjects(db);
  if (all.length === 1) return all[0]!.id;
  if (all.length === 0) throw new NotFoundError('There are no projects yet.');
  throw new ValidationError(`There are ${all.length} projects; pass projectId. Use list_projects to see them.`);
}
