/**
 * `npm run db:migrate`: apply pending migrations to the database in DATABASE_URL (or the local one) and exit.
 * Run it on purpose before a deploy that changes the schema, instead of leaving it to the first request.
 */
import { defaultDbTarget, openDb } from './db';

const target = defaultDbTarget();
const { close } = await openDb(target);
console.log(`Database is up to date (${target.replace(/:\/\/[^@]*@/, '://***@')}).`);
await close();
