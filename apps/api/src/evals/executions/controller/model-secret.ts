import { sql, and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { ApiError } from '@malm/contracts';
import { modelKeyVariable, modelRouteForAgent, sandboxRoomWaitSeconds } from '@malm/eval-contracts';
import type { EvalAgent, modelProviderSchema } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import { loadSecretCipher, readCredentialsPayload } from '../../../secrets/encryption.ts';
import { secrets } from '../../database/tables/secrets.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';

type ModelProvider = z.infer<typeof modelProviderSchema>;

/** The public provider origin an agent calls; the key is added by the provider's proxy or Docker. */
export const modelProviderOrigin: Record<ModelProvider, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  deepseek: 'https://api.deepseek.com',
  // One Bearer rule on this host covers every OpenCode Go protocol.
  'opencode-go': 'https://opencode.ai',
};

/** How each provider's API takes its key; the proxy adds it to requests for the provider's host. */
export const modelProxyRule = (provider: ModelProvider) => ({
  host: new URL(modelProviderOrigin[provider]).host,
  header: provider === 'anthropic' ? 'x-api-key' : 'Authorization',
  prefix: provider === 'anthropic' ? '' : 'Bearer ',
});

/** A model secret is named after the provider of the model the agent selects. */
export const modelSecretProvider = (agent: EvalAgent): ModelProvider =>
  modelRouteForAgent(agent).provider;

export const modelSecretMissing = (provider: ModelProvider) =>
  new ApiError({
    status: 409,
    code: 'SANDBOX_MODEL_SECRET_MISSING',
    message: `No active model secret named "${provider}" is available for this evaluation, so no sandbox was started.`,
    hint: `Run malm secrets add ${provider} --use model --from-env ${modelKeyVariable[provider]}, then run the evaluation again.`,
  });

export type ControllerModelSecret = {
  provider: ModelProvider;
  id: string;
  revision: number;
  name: string;
  value: string;
};

/** The secret cipher, or a stable refusal when the key file is unavailable. */
export const requireSecretCipher = async (keysFile: string | undefined) => {
  const cipher = await loadSecretCipher(keysFile);
  if (!cipher) {
    throw new ApiError({
      status: 503,
      code: 'SECRET_KEY_UNAVAILABLE',
      message:
        'Secret encryption is unavailable. Restore the configured key file; do not replace the key or resubmit work.',
    });
  }
  return cipher;
};

/**
 * Read the organization's active `model` secret for the provider of the model
 * the agent selects. The controller decrypts it like any other secret. A missing or disabled secret refuses the run with a
 * stable code instead of starting a sandbox that cannot call a model.
 */
export const controllerModelSecret = async ({
  pool,
  keysFile,
  orgId,
  agent,
}: {
  pool: Database;
  keysFile: string | undefined;
  orgId: string;
  agent: EvalAgent;
}): Promise<ControllerModelSecret> => {
  const provider = modelSecretProvider(agent);
  const row = await pool.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
    const [found] = await client
      .select()
      .from(secrets)
      .where(
        and(
          eq(secrets.org_id, orgId),
          eq(secrets.name, provider),
          eq(secrets.use, 'model'),
          eq(secrets.status, 'active'),
        ),
      );
    return found;
  });
  if (!row) {
    throw modelSecretMissing(provider);
  }
  const cipher = await requireSecretCipher(keysFile);
  const { value } = readCredentialsPayload(cipher, row);
  if (!value) {
    throw new ApiError({
      status: 409,
      code: 'SANDBOX_MODEL_SECRET_MISSING',
      message: `The model secret named "${provider}" has no value, so no sandbox was started.`,
      hint: `Replace it with malm secrets replace ${provider} --use model --from-env ${modelKeyVariable[provider]}, then run the evaluation again.`,
    });
  }
  return { provider, id: row.id, revision: row.revision, name: row.name, value };
};

/** When this process first saw each secret disconnected, by the database clock. */
const disconnectedSince = new Map<string, string>();

/** A reconnected secret keeps its id, so its next disconnect needs a new time. */
export const forgetDisconnect = (secretId: string) => disconnectedSince.delete(secretId);

/**
 * Whether the provider copy of a model secret must stay: the secret is active, or it was
 * disconnected and a trial claimed before that is still unreleased. A trial claimed later is
 * refused the key, and a sandbox cannot outlive its start and lifetime timeouts, so a stuck
 * trial holds the copy no longer than their sum.
 * shortcut: any running trial of the organization counts, not only those of this model
 * provider; narrow it if copies stay too long.
 */
export const modelKeyNeeded = async ({
  config,
  pool,
  orgId,
  secretId,
}: {
  config: Pick<
    ExecutionControllerConfig,
    'CONTROLLER_PROVIDER_START_TIMEOUT_SEC' | 'CONTROLLER_SANDBOX_TIMEOUT_SEC'
  >;
  pool: Database;
  orgId: string;
  secretId: string;
}) => {
  const limit =
    config.CONTROLLER_PROVIDER_START_TIMEOUT_SEC +
    sandboxRoomWaitSeconds +
    config.CONTROLLER_SANDBOX_TIMEOUT_SEC;
  return pool.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
    const [active] = await client
      .select({ id: secrets.id })
      .from(secrets)
      .where(
        and(eq(secrets.org_id, orgId), eq(secrets.id, secretId), eq(secrets.status, 'active')),
      );
    if (active) {
      forgetDisconnect(secretId);
      return true;
    }
    const since =
      disconnectedSince.get(secretId) ??
      String((await client.execute(sql`SELECT clock_timestamp()::text AS now`)).rows[0]?.['now']);
    disconnectedSince.set(secretId, since);
    const found = await client.execute(sql`SELECT 1 FROM malm.attempts
      WHERE org_id=${orgId}::uuid AND released_at IS NULL AND claimed_at<=${since}::timestamptz
        AND clock_timestamp()<${since}::timestamptz+make_interval(secs=>${limit})
      LIMIT 1`);
    return found.rows.length > 0;
  });
};

/** The names of the organization's active `model` secrets. */
export const activeModelSecretNames = (pool: Database, orgId: string) =>
  pool.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
    const rows = await client
      .select({ name: secrets.name })
      .from(secrets)
      .where(
        and(eq(secrets.org_id, orgId), eq(secrets.use, 'model'), eq(secrets.status, 'active')),
      );
    return rows.map((row) => row.name);
  });
