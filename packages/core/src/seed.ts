/**
 * `npm run db:seed` — creates an empty project with the default three acts,
 * but only when the database has no projects yet, so it is safe to re-run.
 */
import { defaultDbPath, openDb } from './db';
import { createProject, listProjects } from './projects';

const path = defaultDbPath();
const { db, close } = openDb(path);

const existing = listProjects(db);
if (existing.length > 0) {
  console.log(`Database at ${path} already has ${existing.length} project(s); nothing to seed.`);
} else {
  const { project, structure } = createProject(db, { title: 'Untitled mystery' });
  console.log(`Created "${project.title}" (${project.id}) in ${path}`);
  console.log(`Acts: ${structure.map((a) => a.node.title).join(', ')}`);
}

close();
