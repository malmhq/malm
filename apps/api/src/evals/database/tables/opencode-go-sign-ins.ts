import { sql } from 'drizzle-orm';
import { foreignKey, integer, pgPolicy, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { api, malm } from './roles.ts';
import { organizations } from './organizations.ts';

/**
 * An OpenCode Go sign-in waiting to be approved: one per person and organization, deleted once it
 * ends. The device code is encrypted like a secret value.
 */
export const opencodeGoSignIns = malm
  .table(
    'opencode_go_sign_ins',
    {
      id: uuid('id').primaryKey(),
      org_id: uuid('org_id').notNull(),
      user_id: text('user_id').notNull(),
      encrypted_token: text('encrypted_token').notNull(),
      key_id: text('key_id').notNull(),
      interval_seconds: integer('interval_seconds').notNull(),
      next_poll_at: timestamp('next_poll_at', { withTimezone: true, precision: 3 }).notNull(),
      expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    },
    (table) => [
      unique('opencode_go_sign_ins_org_id_user_id_key').on(table.org_id, table.user_id),
      foreignKey({
        name: 'opencode_go_sign_ins_org_id_fkey',
        columns: [table.org_id],
        foreignColumns: [organizations.id],
      }).onDelete('cascade'),
      pgPolicy('opencode_go_sign_ins_tenant', {
        as: 'permissive',
        for: 'all',
        to: api,
        using: sql`${table.org_id} = current_setting('malm.org_id')::uuid`,
        withCheck: sql`${table.org_id} = current_setting('malm.org_id')::uuid`,
      }),
    ],
  )
  .enableRLS();
