import { sql, and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { ApiError } from '@malm/contracts';
import { modelRouteForAgent } from '@malm/eval-contracts';
import type { EvalAgent, modelProviderSchema } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import { loadSecretCipher, readCredentialsPayload } from '../../../secrets/encryption.ts';
import { secrets } from '../../database/tables/secrets.ts';

type ModelProvider = z.infer<typeof modelProviderSchema>;

/** The environment variable a person exports when adding each provider's key. */
export const modelKeyVariable: Record<ModelProvider, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
};

/** The public provider origin an agent calls; the key is added by the provider's proxy or Docker. */
export const modelProviderOrigin: Record<ModelProvider, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  deepseek: 'https://api.deepseek.com',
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

/** Whether the model secret a provider copy was made from is still active in its organization. */
export const modelSecretActive = (pool: Database, orgId: string, secretId: string) =>
  pool.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
    const [found] = await client
      .select({ id: secrets.id })
      .from(secrets)
      .where(
        and(eq(secrets.org_id, orgId), eq(secrets.id, secretId), eq(secrets.status, 'active')),
      );
    return found !== undefined;
  });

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
