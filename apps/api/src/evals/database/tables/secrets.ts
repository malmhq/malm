import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  integer,
  pgPolicy,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { secretAuthSchema, secretUseSchema, type SecretUse } from '@malm/contracts';

import { api, malm, executionController } from './roles.ts';
import { organizations } from './organizations.ts';
import { enumValues, typedJson } from './typed-json.ts';
import {
  secretCheckStatusSchema,
  secretDestinationsSchema,
  secretKindSchema,
  secretStatusSchema,
  type SecretCheckStatus,
  type SecretKind,
  type SecretStatus,
} from './schemas.schema.ts';

/**
 * One customer secret. A value-only secret uses the `value` auth field.
 */
export const secrets = malm
  .table(
    'secrets',
    {
      id: uuid('id')
        .default(sql`uuidv7()`)
        .primaryKey(),
      org_id: uuid('org_id').notNull(),
      name: text('name').notNull(),
      use: text('use').$type<SecretUse>().notNull(),
      revision: integer('revision').default(1).notNull(),
      kind: text('kind').$type<SecretKind>().notNull(),
      auth: typedJson(secretAuthSchema, 'secrets.auth').notNull(),
      destinations: typedJson(secretDestinationsSchema, 'secrets.destinations').notNull(),
      encrypted_token: text('encrypted_token').notNull(),
      key_id: text('key_id').notNull(),
      status: text('status').$type<SecretStatus>().default('active').notNull(),
      check_status: text('check_status')
        .$type<SecretCheckStatus>()
        .default('not-checked')
        .notNull(),
      checked_at: timestamp('checked_at', { withTimezone: true, precision: 3 }),
      // When the saved login stops working, known only for a sign-in the server made itself.
      expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }),
      /** The subscription that login names, when it names one. */
      plan_type: text('plan_type'),
      created_at: timestamp('created_at', { withTimezone: true, precision: 3 })
        .defaultNow()
        .notNull(),
      updated_at: timestamp('updated_at', { withTimezone: true, precision: 3 })
        .defaultNow()
        .notNull(),
    },
    (table) => [
      uniqueIndex('secrets_org_id_name_active_key')
        .on(table.org_id, table.name)
        .where(sql`${table.status} = 'active'`),
      // A selection points at a secret of its own organization, so the pair is the reference.
      unique('secrets_org_id_id_key').on(table.org_id, table.id),
      check('secrets_revision_check', sql`${table.revision} > 0`),
      check('secrets_kind_auth_check', sql`${table.kind} = ${table.auth}->>'type'`),
      check('secrets_use_check', sql.raw(`"use" IN (${enumValues(secretUseSchema)})`)),
      check('secrets_kind_check', sql.raw(`kind IN (${enumValues(secretKindSchema)})`)),
      check('secrets_status_check', sql.raw(`status IN (${enumValues(secretStatusSchema)})`)),
      check(
        'secrets_check_status_check',
        sql.raw(`check_status IN (${enumValues(secretCheckStatusSchema)})`),
      ),
      foreignKey({
        name: 'secrets_org_id_fkey',
        columns: [table.org_id],
        foreignColumns: [organizations.id],
      }).onDelete('cascade'),
      pgPolicy('secrets_tenant', {
        as: 'permissive',
        for: 'all',
        to: api,
        using: sql`${table.org_id} = current_setting('malm.org_id')::uuid`,
        withCheck: sql`${table.org_id} = current_setting('malm.org_id')::uuid`,
      }),
      // The controller reads the active static and OAuth credentials of its own tenant. A
      // disconnected model or plan secret opens only to the trial named in `malm.trial_claim`
      // (execution/request/trial/attempt), claimed before the disconnect, while it or its
      // automatic review is unfinished. A secret created after that claim stays closed, and so does
      // a queued review of a cancelled execution. `updated_at` of a disabled row is the disconnect time.
      // 50 hours is the ceiling above the largest configurable timeouts; the controller applies
      // the shorter limit of its own configuration.
      pgPolicy('secrets_controller', {
        as: 'permissive',
        for: 'select',
        to: executionController,
        using: sql`${table.org_id} = current_setting('malm.org_id', true)::uuid AND kind IN ('static', 'oauth2') AND (status = 'active' OR (
          status = 'disabled' AND "use" IN ('model', 'plan') AND clock_timestamp() < updated_at + interval '50 hours'
          AND EXISTS (SELECT 1 FROM malm.attempts a
            WHERE a.org_id = ${table.org_id}
              AND concat_ws('/', a.execution_id, a.request_id, a.trial_id, a.attempt) = current_setting('malm.trial_claim', true)
              AND a.claimed_at < ${table.updated_at}
              AND ${table.created_at} < a.claimed_at
              AND (a.released_at IS NULL OR a.capture->>'release_receipt_pending' = 'true'
                OR EXISTS (SELECT 1 FROM malm.trial_actions t
                  JOIN malm.executions e ON e.org_id = t.org_id AND e.id = t.execution_id
                  JOIN malm.execution_requests r ON r.org_id = e.org_id AND r.id = e.current_request_id
                  WHERE t.org_id = a.org_id AND t.execution_id = a.execution_id AND t.trial_id = a.trial_id
                    AND t.attempt = a.attempt AND t.request_id = a.request_id AND r.id = a.request_id
                    AND e.cancel_requested_at IS NULL AND r.kind IN ('submit', 'rerun') AND t.kind = 'review' AND t.state IN ('queued', 'requested'))))))`,
      }),
      // It may only store a refreshed OAuth token (column grant in migration 0007).
      pgPolicy('secrets_controller_refresh', {
        as: 'permissive',
        for: 'update',
        to: executionController,
        using: sql`${table.org_id} = current_setting('malm.org_id', true)::uuid AND kind = 'oauth2' AND status = 'active'`,
        withCheck: sql`${table.org_id} = current_setting('malm.org_id', true)::uuid AND kind = 'oauth2' AND status = 'active'`,
      }),
    ],
  )
  .enableRLS();
