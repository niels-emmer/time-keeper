/**
 * Apply pending database migrations and exit.
 *
 * `runMigrations()` normally runs at server boot; this entry point lets an
 * operator (or a rehearsal) migrate a copy without starting the API. It uses
 * the same `DATABASE_PATH` resolution as `db/client.ts`.
 *
 *   DATABASE_PATH=/tmp/rehearsal.db yarn workspace @time-keeper/backend db:migrate
 */
import { db, runMigrations } from '../src/db/client.js';

runMigrations();
db.$client.close();
