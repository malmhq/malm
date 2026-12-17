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

/**
 * Managed PostgreSQL has no superuser, so a CREATEROLE migrator cannot hand a function to a role it
 * cannot SET ROLE to, nor to a role without CREATE on the function's schema. Migrations such as 0002
 * do exactly that for malm_discovery, and they cannot be edited (checksums), so the runner grants
 * the needs inside each migration's transaction and takes CREATE back before it commits; a failure
 * rolls the grant back with everything else. Superuser migrators skip all of this.
 */
const needsManagedGrants = async (session: Session) => {
  const result = await session.execute(
    sql`SELECT NOT rolsuper AS managed FROM pg_roles WHERE rolname = current_user`,
  );
  return result.rows[0]?.['managed'] === true;
};

const selfGrantRoles = (session: Session) =>
  // PostgreSQL 16+: without this a CREATEROLE role is only ADMIN of roles it creates, not able to SET ROLE to them.
  session.execute(
    sql`SELECT set_config('createrole_self_grant', 'set, inherit', false) FROM pg_settings WHERE name = 'createrole_self_grant'`,
  );

// Attributes must equal those in 0002_controller_discovery.sql, whose guarded CREATE ROLE then skips.
const grantDiscoveryCreate = sql`DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'malm_discovery') THEN
    CREATE ROLE malm_discovery NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'malm') THEN
    GRANT CREATE ON SCHEMA malm TO malm_discovery;
  END IF;
END
$$`;

const revokeDiscoveryCreate = sql`DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'malm') THEN
    REVOKE CREATE ON SCHEMA malm FROM malm_discovery;
  END IF;
END
$$`;

const applyMigration = async (
  session: Session,
  migration: { file: string; contents: string; hash: string },
  managed: boolean,
) => {
  const { file, contents, hash } = migration;
  await session.transaction(async (tx) => {
    if (managed) {
      await tx.execute(grantDiscoveryCreate);
    }
    // Only reviewed local migration files are executable SQL; never request input.
    await tx.execute(sql.raw(contents));
    if (managed) {
      await tx.execute(revokeDiscoveryCreate);
    }
    await tx.insert(migrations).values({ version: file, sha256: hash });
  });
};

const applyPending = async (session: Session, directory: string, files: string[]) => {
  const managed = await needsManagedGrants(session);
  if (managed) {
    await selfGrantRoles(session);
  }
  const applied = await readAppliedMigrations(session, files);
  for (const file of files) {
    const contents = await readFile(join(directory, file), 'utf8');
    const hash = createHash('sha256').update(contents).digest('hex');
    const previous = applied.find((row) => row.version === file);
    if (previous && previous.sha256 !== hash) {
      throw new InvariantError('Applied migration checksum changed.');
    }
    if (!previous) {
      await applyMigration(session, { file, contents, hash }, managed);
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
