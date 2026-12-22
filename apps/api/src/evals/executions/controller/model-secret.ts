import { sql, and, desc, eq, or } from 'drizzle-orm';
import { ApiError } from '@malm/contracts';
import type { z } from 'zod';
import { modelKeyVariable, modelRouteForAgent } from '@malm/eval-contracts';
import type { EvalAgent, modelProviderSchema } from '@malm/eval-contracts';
import type { Database, Transaction } from '../../../database/connection.ts';
import { loadSecretCipher, readCredentialsPayload } from '../../../secrets/encryption.ts';
import { secrets } from '../../database/tables/secrets.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { trialClaimSchema } from './ownership.schema.ts';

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

/** The trial asking for a credential. */
export type TrialClaim = z.infer<typeof trialClaimSchema>;

type Timeouts = Pick<
  ExecutionControllerConfig,
  'CONTROLLER_PROVIDER_START_TIMEOUT_SEC' | 'CONTROLLER_SANDBOX_TIMEOUT_SEC'
>;

/** A read for one trial, which may still open a secret disconnected after the trial was claimed. */
export type RunningTrial = { trial: TrialClaim; config: Timeouts };

/**
 * The secrets a read may return: active ones, and for a running trial those disconnected no
 * longer ago than one sandbox lifetime for the trial and one for its review. The database policy
 * decides which trial and review still count; this names the trial to it.
 */
export const readableSecrets = async (client: Transaction, running: RunningTrial | undefined) => {
  if (!running) {
    return eq(secrets.status, 'active');
  }
  const { execution_id, request_id, trial_id, attempt } = running.trial;
  await client.execute(
    sql`SELECT set_config('malm.trial_claim', ${[execution_id, request_id, trial_id, attempt].join('/')}, true)`,
  );
  const limit =
    2 *
    (running.config.CONTROLLER_PROVIDER_START_TIMEOUT_SEC +
      running.config.CONTROLLER_SANDBOX_TIMEOUT_SEC);
  return or(
    eq(secrets.status, 'active'),
    and(
      eq(secrets.status, 'disabled'),
      sql`clock_timestamp() < ${secrets.updated_at} + make_interval(secs => ${limit})`,
    ),
  );
};

/** Where an active secret and disconnected ones share a name, the active one wins, then the newest. */
export const preferredSecretFirst = [
  desc(sql`${secrets.status} = 'active'`),
  desc(secrets.updated_at),
];

/**
 * Read the organization's `model` secret for the provider of the model
 * the agent selects. The controller decrypts it like any other secret. A missing or disabled secret refuses the run (except
 * for a running trial, see `readableSecrets`) with a
 * stable code instead of starting a sandbox that cannot call a model.
 */
export const controllerModelSecret = async ({
  pool,
  keysFile,
  orgId,
  agent,
  running,
}: {
  pool: Database;
  keysFile: string | undefined;
  orgId: string;
  agent: EvalAgent;
  running?: RunningTrial | undefined;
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
          await readableSecrets(client, running),
        ),
      )
      .orderBy(...preferredSecretFirst)
      .limit(1);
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

/**
 * Whether the provider copy of a model secret must stay: the secret is active, or a trial claimed
 * before the disconnect can still read it (`readableSecrets`), for itself or its automatic review.
 * shortcut: any such trial of the organization counts, not only those of this model provider;
 * narrow it if copies stay too long.
 */
export const modelKeyNeeded = async ({
  config,
  pool,
  orgId,
  secretId,
}: {
  config: Timeouts;
  pool: Database;
  orgId: string;
  secretId: string;
}) =>
  pool.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
    const readable = async (running?: RunningTrial) => {
      const condition = await readableSecrets(client, running);
      const rows = await client
        .select({ id: secrets.id })
        .from(secrets)
        .where(and(eq(secrets.org_id, orgId), eq(secrets.id, secretId), condition));
      return rows.length > 0;
    };
    if (await readable()) {
      return true;
    }
    // Every trial that could still count; the policy decides which of them does.
    const unfinished = await client.execute(sql`
      SELECT a.execution_id,a.request_id,a.trial_id,a.attempt FROM malm.attempts a
      WHERE a.org_id=${orgId}::uuid
        AND (a.released_at IS NULL OR a.capture->>'release_receipt_pending'='true'
          OR EXISTS(SELECT 1 FROM malm.trial_actions t WHERE t.org_id=a.org_id
            AND t.execution_id=a.execution_id AND t.trial_id=a.trial_id AND t.attempt=a.attempt
            AND t.kind='review' AND t.state IN ('queued','requested')))`);
    for (const trial of trialClaimSchema.array().parse(unfinished.rows)) {
      if (await readable({ config, trial })) {
        return true;
      }
    }
    return false;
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
