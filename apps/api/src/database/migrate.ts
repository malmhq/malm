import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { InvariantError, parseJson } from '@malm/contracts';
import { sql } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { withDatabaseSession } from './connection.ts';
import { openDatabase } from './client.ts';
import { migrationRowSchema, migrationJournalSchema } from '../config.schema.ts';

const migrations = pgTable('malm_migrations', {
  version: text('version').primaryKey(),
  sha256: text('sha256').notNull(),
});

type Session = Parameters<Parameters<typeof withDatabaseSession>[1]>[0];

const readJournalFiles = async (directory: string) => {
  const journal = migrationJournalSchema.parse(
    parseJson(await readFile(join(directory, 'meta/_journal.json'), 'utf8')),
  );
  const files = journal.entries.map((entry) => `${entry.tag}.sql`);
  const stored = (await readdir(directory)).filter((file) => file.endsWith('.sql'));
  if (
    new Set(files).size !== files.length ||
    stored.length !== files.length ||
    files.some((file) => !stored.includes(file))
  ) {
    throw new InvariantError('Migration SQL inventory differs from the generation journal.');
  }
  return files;
};

const readAppliedMigrations = async (session: Session, files: string[]) => {
  const applied = migrationRowSchema
    .array()
    .parse(await session.select().from(migrations).orderBy(migrations.version));
  for (const row of applied) {
    if (!files.includes(row.version)) {
      throw new InvariantError('Database migration is newer than this artifact.');
    }
  }
  return applied;
};

const applyMigration = async (
  session: Session,
  migration: { file: string; contents: string; hash: string },
) => {
  const { file, contents, hash } = migration;
  await session.transaction(async (tx) => {
    // Only reviewed local migration files are executable SQL; never request input.
    await tx.execute(sql.raw(contents));
    await tx.insert(migrations).values({ version: file, sha256: hash });
  });
};

const applyPending = async (session: Session, directory: string, files: string[]) => {
  const applied = await readAppliedMigrations(session, files);
  for (const file of files) {
    const contents = await readFile(join(directory, file), 'utf8');
    const hash = createHash('sha256').update(contents).digest('hex');
    const previous = applied.find((row) => row.version === file);
    if (previous && previous.sha256 !== hash) {
      throw new InvariantError('Applied migration checksum changed.');
    }
    if (!previous) {
      await applyMigration(session, { file, contents, hash });
    }
  }
};

/** Kit owns generation order; the existing checksum ledger remains the only application authority. */
export const migrate = async (
  databaseUrl: string,
  directory = fileURLToPath(new URL('../../migrations-next/', import.meta.url)),
) => {
  // Migrations run long DDL (index builds, backfills); the pool's 5s/7s timeouts would kill them.
  const db = openDatabase(databaseUrl, { statementTimeout: 0, queryTimeout: 0 });
  try {
    await withDatabaseSession(db, async (session) => {
      await session.execute(sql`SELECT pg_advisory_lock(hashtext('malm-migrations'))`);
      try {
        await session.execute(
          sql`CREATE TABLE IF NOT EXISTS public.malm_migrations(version text PRIMARY KEY, sha256 text NOT NULL)`,
        );
        await applyPending(session, directory, await readJournalFiles(directory));
      } finally {
        await session.execute(sql`SELECT pg_advisory_unlock(hashtext('malm-migrations'))`);
      }
    });
  } finally {
    await db.$client.end();
  }
};

if (import.meta.main) {
  const url = process.env['MIGRATION_DATABASE_URL'];
  if (!url) {
    throw new InvariantError('MIGRATION_DATABASE_URL is required.');
  }
  await migrate(url);
}
