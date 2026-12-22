import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import { defaultKeyHasher } from '@better-auth/api-key';
import { APIError } from 'better-auth/api';
import {
  ApiError,
  InvariantError,
  apiKeyCreatedSchema,
  apiKeyListSchema,
  type ActorPrincipal,
} from '@malm/contracts';
import { apikey, type AuthDatabase, organization as organizationTable } from './database/schema.ts';
import { orgAdminRequired } from '../auth-errors.ts';

/** `last_request` is rewritten at most this often per key, so a busy key never contends on its row. */
const API_KEY_LAST_USED_INTERVAL_MS = 60_000;

/** The api-key plugin's server-side create endpoint, which its base plugin type hides. */
export type CreateApiKey = (input: {
  body: { name?: string; organizationId?: string; userId?: string };
}) => Promise<{
  id: string;
  key: string;
  name: string | null;
  start: string | null;
  referenceId: string;
  expiresAt: Date | null;
  createdAt: Date;
}>;

/**
 * Read-only lookup of the key hash: the plugin's `verifyApiKey` writes the row per
 * request, and timed-out queued writes became spurious 401s. Never log secrets.
 */
export const apiKeyVerifier = (
  database: AuthDatabase,
  ensureProductOrganization: (organization: { id: string }) => Promise<void>,
) => {
  /**
   * Record usage off the request path, once a minute per key with one write in flight,
   * so a blocked write cannot drain the pool. Failures never fail a request.
   */
  const recordingKeys = new Set<string>();
  const recordApiKeyUse = (keyId: string) => {
    if (recordingKeys.has(keyId)) {
      return;
    }
    recordingKeys.add(keyId);
    void database
      .update(apikey)
      .set({ last_request: new Date() })
      .where(
        and(
          eq(apikey.id, keyId),
          or(
            isNull(apikey.last_request),
            lt(apikey.last_request, new Date(Date.now() - API_KEY_LAST_USED_INTERVAL_MS)),
          ),
        ),
      )
      .catch((error: unknown) => {
        console.warn('Could not record API key usage.', { key_id: keyId, error });
      })
      .finally(() => recordingKeys.delete(keyId));
  };

  return async (secret: string): Promise<ActorPrincipal> => {
    const [key] = await database
      .select({
        id: apikey.id,
        referenceId: apikey.reference_id,
        enabled: apikey.enabled,
        expiresAt: apikey.expires_at,
      })
      .from(apikey)
      .where(eq(apikey.key, await defaultKeyHasher(secret)))
      .limit(1);
    if (!key || !key.enabled || (key.expiresAt !== null && key.expiresAt.getTime() <= Date.now())) {
      throw new ApiError({
        status: 401,
        code: 'ORG_API_KEY_INVALID',
        message: 'Invalid organization API key.',
      });
    }
    const [linked] = await database
      .select({ name: organizationTable.name })
      .from(organizationTable)
      .where(eq(organizationTable.id, key.referenceId))
      .limit(1);
    if (!linked) {
      throw new ApiError({
        status: 401,
        code: 'ORG_API_KEY_INVALID',
        message: 'Invalid organization API key.',
      });
    }
    // The same idempotent repair `resolvePrincipal` runs for a lost product row.
    await ensureProductOrganization({ id: key.referenceId });
    recordApiKeyUse(key.id);
    return {
      actor: { kind: 'api-key', id: key.id },
      org_id: key.referenceId,
      organization_name: linked.name,
    };
  };
};

/**
 * Created through the plugin so generation and hashing match what `verifyApiKey` reads; it
 * re-checks membership. The secret is returned once, never logged.
 */
export const apiKeyCreator =
  (api: { createApiKey?: CreateApiKey }) =>
  async (organizationId: string, userId: string, name: string) => {
    const create = api.createApiKey;
    if (!create) {
      throw new InvariantError('The organization API key plugin is not mounted.');
    }
    let created: Awaited<ReturnType<typeof create>>;
    try {
      created = await create({ body: { name, organizationId, userId } });
    } catch (error) {
      // A role change after the route guard surfaces as the plugin's FORBIDDEN, which would
      // report 503; map it to the guard's refusal.
      if (error instanceof APIError && error.status === 'FORBIDDEN') {
        throw orgAdminRequired();
      }
      throw error;
    }
    if (created.expiresAt === null) {
      throw new InvariantError('The API key plugin returned a key without an expiry.');
    }
    return apiKeyCreatedSchema.parse({
      id: created.id,
      name: created.name ?? '',
      start: created.start ?? '',
      key: created.key,
      created_at: created.createdAt.toISOString(),
      expires_at: created.expiresAt.toISOString(),
    });
  };

/**
 * The plugin's list endpoint is disabled and needs a browser session, so read
 * `auth.apikey` directly. No secret or hash reaches the response.
 */
export const listOrganizationApiKeys = async (database: AuthDatabase, organizationId: string) => {
  const rows = await database
    .select({
      id: apikey.id,
      name: apikey.name,
      start: apikey.start,
      created_at: apikey.created_at,
      expires_at: apikey.expires_at,
      last_request: apikey.last_request,
    })
    .from(apikey)
    .where(eq(apikey.reference_id, organizationId))
    .orderBy(desc(apikey.created_at));
  return apiKeyListSchema.parse({
    items: rows.map((row) => ({
      id: row.id,
      name: row.name ?? '(unnamed)',
      start: row.start ?? '',
      created_at: row.created_at.toISOString(),
      expires_at: row.expires_at === null ? '' : row.expires_at.toISOString(),
      last_used_at: row.last_request === null ? null : row.last_request.toISOString(),
    })),
    next_cursor: null,
  });
};

/**
 * Scoped to the caller's organization, so another organization's key id matches nothing
 * and is refused 404 without deleting.
 */
export const revokeOrganizationApiKey = async (
  database: AuthDatabase,
  organizationId: string,
  keyId: string,
) => {
  const deleted = await database
    .delete(apikey)
    .where(and(eq(apikey.id, keyId), eq(apikey.reference_id, organizationId)))
    .returning({ id: apikey.id });
  if (deleted.length === 0) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Resource not found.' });
  }
};
