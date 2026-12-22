import { and, eq, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { requirePlanShape, requirePlanValue } from './plan-secret.ts';
import type { Transaction } from '../database/connection.ts';
import {
  ApiError,
  secretMetadataSchema,
  canonicalJson,
  newId,
  readSandboxSecretText,
  toJsonValue,
  type secretCreateSchema,
  type secretReplaceSchema,
  type secretChangeSchema,
} from '@malm/contracts';
import { secrets } from '../evals/database/tables/secrets.ts';
import { readCredentialsPayload } from './encryption.ts';
import type { SecretCipher } from './encryption.ts';
import { secretNotFound } from './oauth-errors.ts';

/** The public API names check statuses with underscores; the table stores them kebab-cased. */
const publicCheckStatus: Record<
  string,
  'not_checked' | 'authorized' | 'reconnect_required' | 'unavailable'
> = {
  'not-checked': 'not_checked',
  authorized: 'authorized',
  'reconnect-required': 'reconnect_required',
  unavailable: 'unavailable',
};

export const secretMetadata = (row: typeof secrets.$inferSelect) =>
  secretMetadataSchema.parse({
    id: row.id,
    org_id: row.org_id,
    name: row.name,
    use: row.use,
    auth: row.auth,
    destinations: row.destinations,
    revision: row.revision,
    status: row.status === 'active' ? 'active' : 'disabled',
    check_status: publicCheckStatus[row.check_status] ?? 'not_checked',
    checked_at: row.checked_at?.toISOString() ?? null,
    updated_at: row.updated_at.toISOString(),
    ...(row.expires_at && { expires_at: row.expires_at.toISOString() }),
  });
const conflict = () =>
  new ApiError({
    status: 409,
    code: 'SECRET_CONFLICT',
    message:
      'The secret already exists with different data. Read its metadata and resolve the revision before retrying; no credential was overwritten.',
  });
export const readSecret = async (db: Transaction, orgId: string, id: string) => {
  const [row] = await db
    .select()
    .from(secrets)
    .where(and(eq(secrets.org_id, orgId), eq(secrets.id, id)));
  if (!row) {
    throw secretNotFound();
  }
  return row;
};
export const listSecrets = async (db: Transaction, orgId: string) => ({
  items: (
    await db
      .select()
      .from(secrets)
      .where(eq(secrets.org_id, orgId))
      // Active secrets fill the page first, so a disabled row can never hide one.
      .orderBy(sql`(case when ${secrets.status} = 'active' then 0 else 1 end)`, secrets.name)
      .limit(64)
  ).map(secretMetadata),
  // The organization is capped at 64 active secrets, so every active secret
  // is on the page; disabled rows follow and may be cut off by the limit.
  next_cursor: null,
});
const requireSpace = async (db: Transaction, orgId: string) => {
  const [count] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(secrets)
    .where(and(eq(secrets.org_id, orgId), eq(secrets.status, 'active')));
  if (!count || count.total >= 64) {
    throw new ApiError({
      status: 429,
      code: 'SECRET_LIMIT',
      message:
        'Secrets share 64 slots. Review the list and delete an unused secret to free a slot.',
    });
  }
};
const sameValue = (cipher: SecretCipher, row: typeof secrets.$inferSelect, value?: string) =>
  readCredentialsPayload(cipher, row).value === value;

type SecretCreate = {
  orgId: string;
  input: z.infer<typeof secretCreateSchema>;
  cipher: SecretCipher;
};
type SecretChange = {
  orgId: string;
  id: string;
  input: z.infer<typeof secretChangeSchema> | z.infer<typeof secretReplaceSchema>;
  /** `PUT` replaces the value, which an OAuth secret without client secret omits; `DELETE` disables. */
  replacing: boolean;
  cipher: SecretCipher;
};
/** Only a trial secret is sent to destinations, and it needs at least one. */
const requireDestinations = (input: SecretCreate['input']) => {
  if ((input.use === 'trial') !== input.destinations.length > 0) {
    throw new ApiError({
      status: 400,
      code: 'SECRET_DESTINATION_INVALID',
      message:
        input.use === 'trial'
          ? 'A trial secret needs at least one approved destination origin.'
          : `A ${input.use} secret takes no destinations; only trial secrets are sent to destination origins.`,
      hint:
        input.use === 'trial'
          ? 'Add the secret again with --destination <https-origin> for each origin the value may be sent to.'
          : 'Add the secret again without --destination.',
    });
  }
};
const requireResourceInScope = (input: SecretCreate['input']) => {
  if (
    input.auth.type === 'oauth2' &&
    input.auth.resource &&
    !input.destinations.includes(new URL(input.auth.resource).origin)
  ) {
    throw new ApiError({
      status: 400,
      code: 'SECRET_SCOPE_MISMATCH',
      message: 'The OAuth resource must belong to an explicitly approved destination origin.',
    });
  }
};
/** A retried create carries the same id, name, use, scope and credentials. */
const sameCreate = (existing: typeof secrets.$inferSelect, create: SecretCreate) =>
  existing.name === create.input.name &&
  existing.use === create.input.use &&
  canonicalJson(toJsonValue(existing.auth)).hash ===
    canonicalJson(toJsonValue(create.input.auth)).hash &&
  canonicalJson(toJsonValue(existing.destinations)).hash ===
    canonicalJson(toJsonValue(create.input.destinations)).hash &&
  sameValue(create.cipher, existing, create.input.value);

export const createSecret = async (db: Transaction, create: SecretCreate) => {
  const { orgId, input, cipher } = create;
  validateValue(input.auth, input.value);
  validateSandboxValue(input.use, input.value);
  requireDestinations(input);
  requirePlanShape(input);
  requirePlanValue(input.name, input.value);
  requireResourceInScope(input);
  const id = input.id ?? newId();
  const [existing] = await db
    .select()
    .from(secrets)
    .where(and(eq(secrets.org_id, orgId), eq(secrets.id, id)))
    .limit(1);
  if (existing) {
    if (sameCreate(existing, create)) {
      return secretMetadata(existing);
    }
    throw conflict();
  }
  await requireSpace(db, orgId);
  const [duplicate] = await db
    .select({ id: secrets.id })
    .from(secrets)
    .where(
      and(eq(secrets.org_id, orgId), eq(secrets.name, input.name), eq(secrets.status, 'active')),
    );
  if (duplicate) {
    throw conflict();
  }
  const [row] = await db
    .insert(secrets)
    .values({
      id,
      name: input.name,
      use: input.use,
      kind: input.auth.type,
      auth: input.auth,
      destinations: input.destinations,
      org_id: orgId,
      revision: 1,
      ...cipher.encrypt(JSON.stringify({ value: input.value, history: [] }), {
        org_id: orgId,
        id,
        revision: 1,
      }),
    })
    .returning();
  if (!row) {
    throw conflict();
  }
  return secretMetadata(row);
};

/**
 * Replace a secret's value or disable it at exactly the revision the
 * caller read. The value is replaced in place: the single row keeps its id
 * and name, so every pinned reference must be synchronized again.
 */
/** A replace's checked value, encrypted for the next revision; a delete re-encrypts the same payload. */
const replacedValue = (
  { orgId, id, input, replacing, cipher }: SecretChange,
  current: typeof secrets.$inferSelect,
  revision: number,
) => {
  if (!replacing) {
    // The ciphertext is bound to the revision, so a disabled row keeps a readable payload.
    return cipher.encrypt(JSON.stringify(readCredentialsPayload(cipher, current)), {
      org_id: orgId,
      id,
      revision,
    });
  }
  const value = 'value' in input ? input.value : undefined;
  validateValue(current.auth, value);
  validateSandboxValue(current.use, value);
  if (current.use === 'plan') {
    requirePlanValue(current.name, value);
  }
  const previous = readCredentialsPayload(cipher, current);
  // A publication redacts the evidence of every run that used this secret by
  // reading the current row, so a replacement keeps the values earlier runs
  // may have sent instead of dropping them.
  const history = [
    ...new Set([
      ...previous.history,
      ...(previous.value === undefined ? [] : [previous.value]),
      ...(previous.oauth?.access_token === undefined ? [] : [previous.oauth.access_token]),
    ]),
  ].slice(-128);
  return cipher.encrypt(JSON.stringify({ value, history }), { org_id: orgId, id, revision });
};

/** Reviving a disabled row must not duplicate a live secret that inherited its name. */
const requireNameFree = async (
  db: Transaction,
  orgId: string,
  current: typeof secrets.$inferSelect,
) => {
  const [taken] = await db
    .select({ id: secrets.id })
    .from(secrets)
    .where(
      and(
        eq(secrets.org_id, orgId),
        eq(secrets.name, current.name),
        eq(secrets.status, 'active'),
        ne(secrets.id, current.id),
      ),
    )
    .limit(1);
  if (taken) {
    throw new ApiError({
      status: 409,
      code: 'SECRET_EXISTS',
      message: 'An active secret already uses this name.',
      hint: 'Replace the active secret, or add the replacement under another name.',
    });
  }
};

export const changeSecret = async (db: Transaction, change: SecretChange) => {
  const { orgId, id, input, replacing } = change;
  const current = await readSecret(db, orgId, id);
  if (!replacing && current.status === 'disabled') {
    // Deleting an already disabled secret is a no-op retry.
    return secretMetadata(current);
  }
  if (current.revision !== input.expected_revision) {
    throw conflict();
  }
  if (replacing && current.status === 'disabled') {
    await requireNameFree(db, orgId, current);
  }
  const revision = current.revision + 1;
  const [row] = await db
    .update(secrets)
    .set({
      revision,
      status: replacing ? 'active' : 'disabled',
      ...replacedValue(change, current, revision),
      check_status: 'not-checked',
      checked_at: null,
      // A new value's expiry is unknown; a sign-in records its own after this.
      expires_at: null,
      // A disabled row's time is the disconnect, compared with trial claims on the database clock.
      updated_at: sql`clock_timestamp()`,
    })
    .where(
      and(eq(secrets.org_id, orgId), eq(secrets.id, id), eq(secrets.revision, current.revision)),
    )
    .returning();
  if (!row) {
    throw conflict();
  }
  return secretMetadata(row);
};

/** A sandbox secret written as JSON must be a non-empty object of variable names to values. */
const validateSandboxValue = (use: string, value: string | undefined) => {
  if (use === 'sandbox' && value !== undefined && readSandboxSecretText(value) === null) {
    throw new ApiError({
      status: 400,
      code: 'SECRET_VALUE_INVALID',
      message:
        'A sandbox secret written as JSON must be an object of variable names to non-empty values.',
      hint: 'Send one plain value, or {"VARIABLE":"value",...} for a provider with several variables.',
    });
  }
};

/** A static secret holds one value; an OAuth secret holds only its client secret, when it has one. */
const validateValue = (auth: (typeof secrets.$inferSelect)['auth'], value: string | undefined) => {
  const required = auth.type === 'static' || auth.client_auth !== 'none';
  if (required !== (value !== undefined)) {
    throw new ApiError({
      status: 400,
      code: 'SECRET_VALUE_INVALID',
      message: required
        ? 'Supply the secret value.'
        : 'This OAuth secret takes no value. OAuth client secrets remain on the product server.',
    });
  }
};
