import { sql } from 'drizzle-orm';
import { foreignKey, integer, pgPolicy, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { api, malm } from './roles.ts';
import { organizations } from './organizations.ts';

/**
 * A plan sign-in waiting to be approved: one per person and organization, deleted once it
 * ends. What the provider needs to be asked with is encrypted like a secret value.
 */
export const planSignIns = malm
  .table(
    'plan_sign_ins',
    {
      id: uuid('id').primaryKey(),
      org_id: uuid('org_id').notNull(),
      // The user's id, or the API key's id for a sign-in a key started.
      user_id: text('user_id').notNull(),
      plan: text('plan').notNull(),
      encrypted_token: text('encrypted_token').notNull(),
      key_id: text('key_id').notNull(),
      interval_seconds: integer('interval_seconds').notNull(),
      next_poll_at: timestamp('next_poll_at', { withTimezone: true, precision: 3 }).notNull(),
      expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    },
    (table) => [
      unique('plan_sign_ins_org_id_user_id_key').on(table.org_id, table.user_id),
      foreignKey({
        name: 'plan_sign_ins_org_id_fkey',
        columns: [table.org_id],
        foreignColumns: [organizations.id],
      }).onDelete('cascade'),
      pgPolicy('plan_sign_ins_tenant', {
        as: 'permissive',
        for: 'all',
        to: api,
        using: sql`${table.org_id} = current_setting('malm.org_id')::uuid`,
        withCheck: sql`${table.org_id} = current_setting('malm.org_id')::uuid`,
      }),
    ],
  )
  .enableRLS();
