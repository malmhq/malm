import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ApiError } from '@malm/contracts';
import type { ControllerScope, ProviderControlRequest, SandboxIntent } from '@malm/eval-contracts';
import type { Database } from '../../../../database/connection.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { saveControllerFact } from '../state.ts';
import { grantTrialStart, pinTrialLaunch, recordTrialSandbox } from '../ownership.ts';
import { observeBeforeLaunch } from '../observation-lifecycle.ts';
import { sandbox } from '../sandbox/adapter.ts';
import { providerSandboxRecord } from '../sandbox/provider-record.ts';
import type { RuntimeMember } from './members.ts';

/**
 * The labels every sandbox of this attempt carries. One provider run holds one attempt,
 * so the job's sandbox labels and its recorded intent are the same set.
 */
export const providerAttemptLabels = (scope: ControllerScope): Record<string, string> => ({
  'malm.io/org': scope.org_id,
  'malm.io/execution': scope.execution_id,
  'malm.io/trial': scope.trial_id,
  'malm.io/attempt': String(scope.attempt),
});

export const providerOperation = ({
  config,
  scope,
  root,
  intentId,
  provider,
  keyFile,
}: {
  config: ExecutionControllerConfig;
  scope: ControllerScope;
  root: string;
  intentId: string;
  provider: string;
  keyFile: string | undefined;
}): ProviderControlRequest => ({
  protocol: 'controller_provider_v1',
  operation: 'plan',
  directory: join(root, 'control', intentId),
  scope,
  intent_id: intentId,
  provider,
  labels: providerAttemptLabels(scope),
  sandbox_timeout_sec: config.CONTROLLER_SANDBOX_TIMEOUT_SEC,
  ...(keyFile ? { key_file: keyFile } : {}),
});

/**
 * Intent first: the attempt's sandbox name and labels are recorded before Harbor is
 * asked to start any sandbox, so a crash can find and adopt or remove what it created.
 */
export const prepareProviderLaunch = async ({
  config,
  pool,
  scope,
  root,
  signal,
  provider,
  keyFile,
  work,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: ControllerScope;
  root: string;
  signal: AbortSignal;
  provider: string;
  keyFile: string | undefined;
  work?: RuntimeMember['work'] | undefined;
}): Promise<{ operation: ProviderControlRequest; intent: SandboxIntent }> => {
  const operation = providerOperation({
    config,
    scope,
    root,
    intentId: randomUUID(),
    provider,
    keyFile,
  });
  const intent = await sandbox.plan(config, operation);
  await saveControllerFact(join(root, 'launch-intent.json'), { scope, intent, operation });
  await pinTrialLaunch(pool, scope, intent);
  // A declaring scenario is read, fail-closed, after ownership is pinned and strictly
  // before the Harbor run may ask the provider for a sandbox.
  await observeBeforeLaunch(config, pool, { scope, directory: root, signal, work });
  signal.throwIfAborted();
  await saveControllerFact(join(root, 'placement-requested.json'), { scope, intent });
  signal.throwIfAborted();
  return { operation, intent };
};

/**
 * Harbor created the sandbox and reported it. Record that exact identity and grant the
 * attempt; the controller never creates, so there is no uncertain create to repeat.
 */
export const grantProviderTrial = async ({
  pool,
  scope,
  launch,
  report,
  assertLive,
}: {
  pool: Database;
  scope: ControllerScope;
  launch: { operation: ProviderControlRequest; intent: SandboxIntent };
  report: { kind: string; id: string; labels: Record<string, string> };
  assertLive: () => void;
}) => {
  if (report.kind !== launch.operation.provider) {
    throw new ApiError({
      status: 409,
      code: 'ATTEMPT_RUNTIME_CONFLICT',
      message: 'The reported sandbox comes from a different provider than the recorded intent.',
    });
  }
  const identity = providerSandboxRecord(report);
  await recordTrialSandbox(pool, scope, identity);
  assertLive();
  await grantTrialStart(pool, scope, { identity, assertLive });
  return { operation: launch.operation, intent: launch.intent, sandbox: identity };
};
