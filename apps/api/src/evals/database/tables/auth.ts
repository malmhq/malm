import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Better Auth identity tables; the library owns these names. Ids are UUID v7
 * (Better Auth's `generateId` is set to it) and every organization-scoped column
 * cascades from `auth.organization`.
 */
export const auth = pgSchema('auth');

export const user = auth.table('user', {
  id: uuid('id')
    .default(sql`uuidv7()`)
    .primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  email_verified: boolean('email_verified').default(false).notNull(),
  image: text('image'),
  domain_choice_pending: boolean('domain_choice_pending').default(false).notNull(),
  created_at: timestamp('created_at', { withTimezone: true, precision: 3 }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true, precision: 3 })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const session = auth.table(
  'session',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    token: text('token').notNull().unique(),
    created_at: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    ip_address: text('ip_address'),
    user_agent: text('user_agent'),
    user_id: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    active_organization_id: uuid('active_organization_id').references(() => organization.id, {
      onDelete: 'set null',
    }),
  },
  (table) => [index('session_user_id_idx').on(table.user_id)],
);

export const account = auth.table(
  'account',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    account_id: text('account_id').notNull(),
    provider_id: text('provider_id').notNull(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    access_token: text('access_token'),
    refresh_token: text('refresh_token'),
    id_token: text('id_token'),
    access_token_expires_at: timestamp('access_token_expires_at', {
      withTimezone: true,
      precision: 3,
    }),
    refresh_token_expires_at: timestamp('refresh_token_expires_at', {
      withTimezone: true,
      precision: 3,
    }),
    scope: text('scope'),
    password: text('password'),
    created_at: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index('account_user_id_idx').on(table.user_id),
    // One row per provider identity, so two first sign-ins cannot both create it.
    uniqueIndex('account_provider_account_unique').on(table.provider_id, table.account_id),
  ],
);

export const verification = auth.table(
  'verification',
  {
    // Better Auth writes non-UUID ids here (single-use locks) unless `generateId` is "uuid".
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    created_at: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

export const organization = auth.table('organization', {
  id: uuid('id')
    .default(sql`uuidv7()`)
    .primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  created_at: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull(),
  metadata: text('metadata'),
  /** Lowercased email domain that sends new sign-ups here; null for organizations without one. */
  domain: text('domain').unique(),
  /** Off: a new sign-up with this domain gets a private organization instead of joining. */
  domain_join: boolean('domain_join').default(true).notNull(),
  /** Set only when a person created the organization themselves; one per person. */
  created_by_user_id: uuid('created_by_user_id')
    .unique()
    .references(() => user.id, { onDelete: 'set null' }),
});

export const member = auth.table(
  'member',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    organization_id: uuid('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    user_id: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').default('member').notNull(),
    created_at: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull(),
  },
  (table) => [
    index('member_organization_id_idx').on(table.organization_id),
    index('member_user_id_idx').on(table.user_id),
  ],
);

export const invitation = auth.table(
  'invitation',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    organization_id: uuid('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role'),
    status: text('status').default('pending').notNull(),
    expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    created_at: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    inviter_id: uuid('inviter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [
    index('invitation_organization_id_idx').on(table.organization_id),
    index('invitation_email_idx').on(table.email),
  ],
);

/**
 * RFC 8628 device authorization codes for CLI login. The device-authorization
 * plugin owns creation, expiry and polling; `organization_id` is our addition,
 * written only by the CLI approval endpoint when the signed-in user picks the
 * one organization the issued tokens are bound to.
 */
export const deviceCode = auth.table(
  'device_code',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    device_code: text('device_code').notNull().unique(),
    user_code: text('user_code').notNull().unique(),
    user_id: uuid('user_id').references(() => user.id, { onDelete: 'cascade' }),
    expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    status: text('status').notNull(),
    last_polled_at: timestamp('last_polled_at', { withTimezone: true }),
    polling_interval: integer('polling_interval'),
    client_id: text('client_id'),
    scope: text('scope'),
    organization_id: uuid('organization_id').references(() => organization.id, {
      onDelete: 'cascade',
    }),
  },
  (table) => [
    index('device_code_user_id_idx').on(table.user_id),
    index('device_code_expires_at_idx').on(table.expires_at),
  ],
);

/**
 * One CLI token family, started by one device grant and shared by every pair
 * rotated from it. Revocation is recorded here first, so a rotation racing a
 * logout cannot issue a pair after the family was revoked.
 */
export const cliTokenFamily = auth.table('cli_token_family', {
  id: uuid('id')
    .default(sql`uuidv7()`)
    .primaryKey(),
  user_id: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  organization_id: uuid('organization_id')
    .notNull()
    .references(() => organization.id, { onDelete: 'cascade' }),
  revoked_at: timestamp('revoked_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true, precision: 3 }).defaultNow().notNull(),
});

/**
 * One CLI credential: an access token (one hour) or a refresh token (30 days).
 * Only the SHA-256 of the raw token is stored. Every token belongs to a family
 * started by one device grant, so a reused refresh token can revoke the whole
 * family.
 */
export const cliToken = auth.table(
  'cli_token',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    family_id: uuid('family_id')
      .notNull()
      .references(() => cliTokenFamily.id, { onDelete: 'cascade' }),
    user_id: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    organization_id: uuid('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'access' | 'refresh'>().notNull(),
    token_sha256: text('token_sha256').notNull().unique(),
    expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    used_at: timestamp('used_at', { withTimezone: true }),
    revoked_at: timestamp('revoked_at', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('cli_token_family_id_idx').on(table.family_id),
    index('cli_token_user_id_idx').on(table.user_id),
    index('cli_token_expires_at_idx').on(table.expires_at),
  ],
);

/**
 * Per-email sign-in failure state. It is keyed by the normalized email rather
 * than a user id, so unknown addresses lock exactly like known ones and the
 * response never reveals which accounts exist.
 */
export const accountLockout = auth.table('account_lockout', {
  normalized_email: text('normalized_email').primaryKey(),
  failed_attempts: integer('failed_attempts').notNull(),
  last_failure_at: timestamp('last_failure_at', { withTimezone: true, precision: 3 }).notNull(),
  locked_until: timestamp('locked_until', { withTimezone: true, precision: 3 }),
});

/**
 * Organization API keys from `@better-auth/api-key`. `reference_id` is the
 * Better Auth organization id and `key` holds only the SHA-256 hash; `prefix`
 * and `start` are the only readable parts of the value.
 */
export const apikey = auth.table(
  'apikey',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    config_id: text('config_id').notNull(),
    name: text('name'),
    start: text('start'),
    reference_id: uuid('reference_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    prefix: text('prefix'),
    key: text('key').notNull(),
    refill_interval: integer('refill_interval'),
    refill_amount: integer('refill_amount'),
    last_refill_at: timestamp('last_refill_at', { withTimezone: true }),
    enabled: boolean('enabled').notNull(),
    rate_limit_enabled: boolean('rate_limit_enabled').notNull(),
    rate_limit_time_window: integer('rate_limit_time_window'),
    rate_limit_max: integer('rate_limit_max'),
    request_count: integer('request_count').notNull(),
    remaining: integer('remaining'),
    last_request: timestamp('last_request', { withTimezone: true }),
    expires_at: timestamp('expires_at', { withTimezone: true, precision: 3 }),
    created_at: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    permissions: text('permissions'),
    metadata: text('metadata'),
  },
  (table) => [
    index('apikey_config_id_idx').on(table.config_id),
    index('apikey_reference_id_idx').on(table.reference_id),
    index('apikey_key_idx').on(table.key),
  ],
);

/** Better Auth's database rate-limit store, shared by every API instance. */
export const rateLimit = auth.table('rate_limit', {
  id: uuid('id')
    .default(sql`uuidv7()`)
    .primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  last_request: bigint('last_request', { mode: 'number' }).notNull(),
});
