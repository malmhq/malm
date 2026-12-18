import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  pgPolicy,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { api, malm, operator } from './roles.ts';
import { organizations } from './organizations.ts';
import { executions } from './executions.ts';
import { enumValues } from './typed-json.ts';
import {
  publicationCopyStateSchema,
  publicationVisibilitySchema,
  type PublicationCopyState,
  type PublicationVisibility,
} from './schemas.schema.ts';

/** One row per run: its visibility and the state and location of its public copy. */
export const publications = malm
  .table(
    'publications',
    {
      org_id: uuid('org_id').notNull(),
      execution_id: uuid('execution_id').notNull(),
      visibility: text('visibility').$type<PublicationVisibility>().default('private').notNull(),
      // The latest switch request. A copy or an unpublish that finishes under an older
      // request must not overwrite the state the newer one set.
      request_id: uuid('request_id').notNull(),
      copy_state: text('copy_state').$type<PublicationCopyState>().notNull(),
      requested_at: timestamp('requested_at', { withTimezone: true, precision: 3 }).notNull(),
      copy_finished_at: timestamp('copy_finished_at', { withTimezone: true, precision: 3 }),
      // Where the copy is: its object prefix and the run revision it holds.
      copy_prefix: text('copy_prefix'),
      copy_revision: text('copy_revision'),
    },
    (table) => [
      primaryKey({ name: 'publications_pkey', columns: [table.org_id, table.execution_id] }),
      check(
        'publications_visibility_check',
        sql.raw(`visibility IN (${enumValues(publicationVisibilitySchema)})`),
      ),
      check(
        'publications_copy_state_check',
        sql.raw(`copy_state IN (${enumValues(publicationCopyStateSchema)})`),
      ),
      foreignKey({
        name: 'publications_org_id_fkey',
        columns: [table.org_id],
        foreignColumns: [organizations.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'publications_org_id_execution_id_fkey',
        columns: [table.org_id, table.execution_id],
        foreignColumns: [executions.org_id, executions.id],
      }).onDelete('cascade'),
      pgPolicy('publications_tenant', {
        as: 'permissive',
        for: 'all',
        to: api,
        using: sql`${table.org_id} = current_setting('malm.org_id')::uuid`,
        withCheck: sql`${table.org_id} = current_setting('malm.org_id')::uuid`,
      }),
      // The background copy reads pending rows across tenancies.
      pgPolicy('publications_operator', {
        as: 'permissive',
        for: 'select',
        to: operator,
        using: sql`true`,
      }),
    ],
  )
  .enableRLS();
