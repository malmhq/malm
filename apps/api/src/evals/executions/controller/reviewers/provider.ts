import type { Database } from '../../../../database/connection.ts';
import type { EvalAgent, ProviderReviewSandbox } from '@malm/eval-contracts';
import { providerReviewSandboxSchema } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { controllerModelSecret, modelProviderOrigin } from '../model-secret.ts';
import { readControllerSandboxSelection } from '../sandbox/selection.ts';
import { ensureProviderModelSecret } from '../sandbox/model-secret.ts';
import {
  providerKeyPath,
  readSandboxProviderKey,
  removeProviderKeyFile,
  writeProviderKeyFile,
} from '../sandbox/provider-profile.ts';

/**
 * Prepare the provider sandbox one saved review or analysis runs in. The model key is
 * pushed to the provider's own secret store and named only by the proxy rule, so the
 * sandbox holds a placeholder; the provider key is written root-only for the helper.
 * The caller removes the key file once the review child has exited.
 */
export const prepareProviderReview = async ({
  config,
  pool,
  scope,
  agent,
  provider,
  directory,
  sessionId,
  signal,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  /** The tenant and execution owning the review. */
  scope: { org_id: string; execution_id: string };
  agent: EvalAgent;
  /** The provider captured when the action started; a change is a different run. */
  provider: string;
  /** The attempt's private directory; the key file lives inside it. */
  directory: string;
  sessionId: string;
  signal: AbortSignal;
}): Promise<{ sandbox: ProviderReviewSandbox; cleanup: () => Promise<void> }> => {
  const selection = await readControllerSandboxSelection(pool, scope.org_id);
  if (selection.provider !== provider) {
    throw new Error(
      'The organization sandbox changed during the review; retain its original intent.',
    );
  }
  const providerKey = await readSandboxProviderKey({
    config,
    pool,
    orgId: scope.org_id,
    selection,
  });
  const secret = await controllerModelSecret({
    pool,
    keysFile: config.CONNECTION_KEYS_FILE,
    orgId: scope.org_id,
    agent,
  });
  if (secret.provider !== 'anthropic') {
    throw new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      `The ${secret.provider} model proxy is not wired for provider reviews yet; use a Claude reviewer or a Docker sandbox.`,
    );
  }
  const name = await ensureProviderModelSecret({
    config,
    orgId: scope.org_id,
    provider: selection.provider,
    secret,
    providerKey,
    signal,
  });
  const keyFile = providerKeyPath(directory);
  const sandbox = providerReviewSandboxSchema.parse({
    protocol: 'controller_provider_review_v1',
    provider: selection.provider,
    sandbox_timeout_sec: config.CONTROLLER_SANDBOX_TIMEOUT_SEC,
    labels: {
      'malm.io/org': scope.org_id,
      'malm.io/execution': scope.execution_id,
      'malm.io/purpose': 'review',
    },
    model_secret: { name, host: new URL(modelProviderOrigin.anthropic).host, header: 'x-api-key' },
    key_file: keyFile,
    session_id: sessionId,
  });
  // The record names the path before the value exists, so a crash never leaves an unreferenced key.
  await writeProviderKeyFile(directory, providerKey);
  return {
    sandbox,
    cleanup: () => removeProviderKeyFile(config, keyFile),
  };
};
