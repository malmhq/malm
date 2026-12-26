import {
  savedCheckpointLimits,
  resultCaptureManifestSchema,
  trialSelectionIncludes,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { accountOptionsSchema } from '../../account.schema.ts';
import type { executionIdSchema } from '../execution/execution.schema.ts';
import { loadAccount } from '../../account.ts';
import { readExecution } from '../execution/access.ts';
import { jsonHash, sealedConfigHash } from '../setup/definition.ts';
import { apiClientError, requestApiJson } from '../../client.ts';

const checkpoint = async (
  account: Awaited<ReturnType<typeof loadAccount>>,
  root: string,
  signal: AbortSignal,
) => {
  const manifest = await requestApiJson(
    { origin: account.origin, key: account.key, path: `${root}/checkpoint` },
    resultCaptureManifestSchema,
    {
      maxBytes: savedCheckpointLimits.metadata,
      signal,
    },
  );
  if ('protocol' in manifest && manifest.protocol === 'controller_execution_checkpoint_v1') {
    throw apiClientError(
      'RESULT_SCOPE_INVALID',
      'An attempt download requires its original native checkpoint.',
    );
  }
  return manifest;
};

type Manifest = Awaited<ReturnType<typeof checkpoint>>;
type Execution = Awaited<ReturnType<typeof readExecution>>;

const identityMismatch = (manifest: Manifest, execution: Execution) =>
  manifest.org_id !== execution.org_id ||
  manifest.evaluation_id !== execution.evaluation_id ||
  manifest.execution_id !== execution.id ||
  manifest.action_revision > execution.work_request.action_revision;

const unselectedAttempt = (manifest: Manifest, execution: Execution) =>
  'attempts' in manifest &&
  manifest.attempts.some(
    (item) =>
      !(execution.selection_manifest
        ? trialSelectionIncludes(
            execution.selection_manifest,
            execution.config_snapshot,
            item.trial_id,
          )
        : execution.selected_trials.some((trial) => trial.trial_id === item.trial_id)),
  );

const outOfScope = (
  manifest: Manifest,
  execution: Execution,
  ids: { trial: string; attempt: number },
) =>
  identityMismatch(manifest, execution) ||
  !('protocol' in manifest) ||
  manifest.config_sha256 !== sealedConfigHash(execution) ||
  manifest.input_sha256 !== execution.input_manifest.sha256 ||
  ('kind' in manifest && manifest.kind === 'grade') ||
  !manifest.attempts.some((item) => item.trial_id === ids.trial && item.attempt === ids.attempt) ||
  unselectedAttempt(manifest, execution);

export const loadAttemptEvidence = async (
  options: z.infer<typeof accountOptionsSchema>,
  ids: z.infer<typeof executionIdSchema> & { evaluation?: string; trial: string; attempt: number },
  signal: AbortSignal,
) => {
  const account = await loadAccount(options, signal);
  const execution = await readExecution(account, ids, signal);
  const root = `/v1/orgs/${account.identity.organization.id}/executions/${ids.execution}/trials/${encodeURIComponent(ids.trial)}/attempts/${String(ids.attempt)}`;
  const manifest = await checkpoint(account, root, signal);
  if (outOfScope(manifest, execution, ids)) {
    throw apiClientError(
      'RESULT_SCOPE_INVALID',
      'Historical evidence differs from the selected execution or trial attempt.',
    );
  }
  return {
    account,
    execution,
    root,
    manifest,
    hash: jsonHash(manifest),
    source: null,
    historical_attempt: {
      trial_id: ids.trial,
      attempt: ids.attempt,
      request_id: manifest.request_id,
    },
  };
};

export const unchangedAttemptEvidence = async (
  context: Awaited<ReturnType<typeof loadAttemptEvidence>>,
  signal: AbortSignal,
) => {
  if (jsonHash(await checkpoint(context.account, context.root, signal)) !== context.hash) {
    throw apiClientError(
      'RESULT_CHANGED',
      'The selected historical checkpoint changed. Retain the partial receipt and use a fresh download directory.',
    );
  }
};
