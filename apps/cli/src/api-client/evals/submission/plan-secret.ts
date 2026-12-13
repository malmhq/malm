import { readFile, readdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { writeFileAtomic } from '../../../files.ts';
import type { PlanAuth } from '@malm/eval-contracts';
import { CliError } from '../../../errors.ts';
import type { z } from 'zod';
import { parseJson } from '@malm/contracts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { loadAccount } from '../../account.ts';
import { planSecretReadFailureSchema, planSecretRecordSchema } from './plan-secret.schema.ts';
import type { PlanSecretRecord } from './plan-secret.schema.ts';
import {
  controllerNamespace,
  kubectlContainer,
  k3dTarget,
  type ToolTarget,
} from '../../../server/lifecycle.ts';
import { runProcess } from '../../../server/process.ts';
import { selectedLocalServer } from '../../origin.ts';
import { readServerState } from '../../../server/state.ts';
import { readExecution } from '../execution/access.ts';

/** The controller derives this name; the submission never sends it. */
export const planSecretName = (executionId: string): string => `malm-plan-${executionId}`;

const managedByLabel = 'app.kubernetes.io/managed-by=malm-cli';
const planSecretLabelSelector = managedByLabel + ',malm.dev/execution-id';

export const planSecretManifest = (input: {
  executionId: string;
  orgId: string;
  token: string;
}) => ({
  apiVersion: 'v1',
  kind: 'Secret',
  metadata: {
    name: planSecretName(input.executionId),
    labels: {
      'app.kubernetes.io/managed-by': 'malm-cli',
      'malm.dev/execution-id': input.executionId,
      'malm.dev/org-id': input.orgId,
    },
  },
  type: 'Opaque',
  data: { 'oauth-token': Buffer.from(input.token, 'utf8').toString('base64') },
});

type PlanSecretTarget = {
  run?: typeof runProcess;
  target: ToolTarget;
  namespace: string;
};

/**
 * Create the Secret over stdin, so the token never appears in argv or on disk.
 * `create` (never `apply`) keeps the token out of the last-applied annotation,
 * and an existing Secret is a failure: a later submission never overwrites one.
 */
export const createPlanSecret = async (
  input: PlanSecretTarget & { executionId: string; orgId: string; token: string },
) => {
  const run = input.run ?? runProcess;
  const manifest = planSecretManifest(input);
  const result = await run(
    [
      ...kubectlContainer(input.namespace, { stdin: true, target: input.target }),
      'create',
      '--filename',
      '-',
    ],
    { input: `${JSON.stringify(manifest)}\n` },
  );
  if (result.code !== 0) {
    throw new CliError({
      code: 'AI_PROVIDER_SECRET_FAILED',
      message: 'The Claude plan Secret could not be created.',
      hint: 'Check the cluster connection, then run the evaluation again.',
    });
  }
};

export const deletePlanSecret = async (
  input: PlanSecretTarget & { executionId: string },
): Promise<boolean> => {
  const run = input.run ?? runProcess;
  const result = await run([
    ...kubectlContainer(input.namespace, { target: input.target }),
    'delete',
    'secret',
    planSecretName(input.executionId),
    '--ignore-not-found',
  ]);
  return result.code === 0;
};

/**
 * Plan Secrets the CLI owns in one trial namespace, by name only. A jsonpath
 * request keeps every Secret's data (the token) out of this process's memory.
 */
const listPlanSecrets = async (input: {
  run?: typeof runProcess;
  target: ToolTarget;
  namespace: string;
}): Promise<string[]> => {
  const run = input.run ?? runProcess;
  const result = await run([
    ...kubectlContainer(input.namespace, { target: input.target }),
    'get',
    'secret',
    '--selector',
    planSecretLabelSelector,
    '--output',
    'jsonpath={range .items[*]}{.metadata.name}{"\\n"}{end}',
  ]);
  if (result.code !== 0) {
    return [];
  }
  return result.stdout
    .split('\n')
    .map((name) => name.trim())
    .filter((name) => name.startsWith('malm-plan-'));
};

const malmHome = (): string => resolve(process.env['MALM_HOME'] ?? join(homedir(), '.malm'));
const planSecretDirectory = (): string => join(malmHome(), 'server', 'plan-secrets');
const planSecretRecordPath = (executionId: string): string =>
  join(planSecretDirectory(), `${executionId}.json`);

/** The per-execution login file a sandbox Docker run uploads from this machine. */
export const planLoginFilePath = (plan: PlanAuth, executionId: string): string =>
  join(
    planSecretDirectory(),
    `${executionId}.${plan === 'claude-plan' ? 'claude-token' : 'chatgpt-auth.json'}`,
  );

/** Write one execution's plan login 0600, beside the metadata record the sweep reads. */
export const writePlanLoginFile = async (
  plan: PlanAuth,
  executionId: string,
  content: string,
): Promise<void> => {
  const path = planLoginFilePath(plan, executionId);
  await writeFileAtomic(path, content);
};

/** Every login file this execution may have, whether or not it was written. */
const executionLoginFiles = (executionId: string) =>
  (['claude-plan', 'chatgpt-plan'] as const).map((plan) => planLoginFilePath(plan, executionId));

export const removePlanLoginFiles = async (executionId: string): Promise<void> => {
  await Promise.all(executionLoginFiles(executionId).map((path) => rm(path, { force: true })));
};

/** The execution ids with a local metadata record, as the sweep lists them. */
const recordedPlanExecutionIds = async (): Promise<string[]> => {
  try {
    return (
      (await readdir(planSecretDirectory()))
        // A login file shares this directory; only `<execution>.json` is a record.
        .filter((name) => name.endsWith('.json') && !name.endsWith('.chatgpt-auth.json'))
        .map((name) => name.slice(0, -'.json'.length))
    );
  } catch {
    return [];
  }
};

/** Metadata only: the token is never written here or anywhere else on disk. */
export const writePlanSecretRecord = async (record: PlanSecretRecord): Promise<void> => {
  const path = planSecretRecordPath(record.execution_id);
  await writeFileAtomic(path, `${JSON.stringify(record, null, 2)}\n`);
};

export const readPlanSecretRecord = async (
  executionId: string,
): Promise<PlanSecretRecord | undefined> => {
  try {
    return planSecretRecordSchema.parse(
      parseJson(await readFile(planSecretRecordPath(executionId), 'utf8')),
    );
  } catch {
    return undefined;
  }
};

export const removePlanSecretRecord = async (executionId: string): Promise<void> => {
  await rm(planSecretRecordPath(executionId), { force: true });
};

type AccountOptions = z.infer<typeof accountOptionsSchema>;

const localTarget = async (accountOptions: AccountOptions) => {
  if (!(await selectedLocalServer(accountOptions))) {
    return undefined;
  }
  return k3dTarget();
};

const planTarget = async (
  accountOptions: AccountOptions,
  run: typeof runProcess,
): Promise<(PlanSecretTarget & { target: ToolTarget }) | undefined> => {
  const target = await localTarget(accountOptions);
  if (!target) {
    return undefined;
  }
  const namespace = await controllerNamespace(run, target);
  return { target, namespace, run };
};

/**
 * A Secret may go once its execution is finished, or cannot be resolved.
 * `unknown` stays here for a definitely-missing execution (an API 404).
 */
const removable = new Set(['completed', 'failed', 'cancelled', 'unknown']);

/** The API definitely reported no such execution, rather than failing to answer. */
const executionMissing = (error: unknown): boolean => {
  const parsed = planSecretReadFailureSchema.safeParse(error);
  return parsed.success && parsed.data.details.status === 404;
};

/**
 * Remove this execution's Secret or local login files and metadata. A no-op when
 * no plan was recorded, so ordinary watch/cancel commands never touch plan state.
 * The local record is dropped only after the delete succeeds.
 */
export const deleteRecordedPlanSecret = async (
  accountOptions: AccountOptions,
  executionId: string,
  dependencies: { run?: typeof runProcess } = {},
): Promise<boolean> => {
  const record = await readPlanSecretRecord(executionId);
  if (!record) {
    return false;
  }
  // A Compose server has no cluster: this machine's login files are the plan state.
  if ((await readServerState())?.runtime === 'compose') {
    await removePlanLoginFiles(executionId);
    await removePlanSecretRecord(executionId);
    return true;
  }
  const run = dependencies.run ?? runProcess;
  const scope = await planTarget(accountOptions, run);
  if (!scope) {
    return false;
  }
  const deleted = await deletePlanSecret({ ...scope, executionId });
  if (deleted) {
    await removePlanLoginFiles(executionId);
    await removePlanSecretRecord(executionId);
  }
  return deleted;
};

type Account = Awaited<ReturnType<typeof loadAccount>>;

/**
 * The recorded execution's status, `unknown` when the API definitely reports it missing, or
 * undefined when this machine cannot tell (another organization, network, 5xx, auth).
 */
const recordedExecutionStatus = async (
  record: PlanSecretRecord,
  currentAccount: () => Promise<Account>,
): Promise<string | undefined> => {
  try {
    const account = await currentAccount();
    if (record.org_id !== account.identity.organization.id) {
      // The read below uses the current account's organization, so another
      // organization's execution would look definitely missing. Skip it: no
      // read and no delete without evidence that it is terminal.
      return undefined;
    }
    return (
      await readExecution(account, {
        evaluation: record.evaluation_id,
        execution: record.execution_id,
      })
    ).status;
  } catch (error) {
    return executionMissing(error) ? 'unknown' : undefined;
  }
};

/** Delete one listed Secret when its local record shows a removable execution. */
const sweepPlanSecret = async (
  scope: PlanSecretTarget,
  executionId: string,
  currentAccount: () => Promise<Account>,
): Promise<boolean> => {
  // No local record: the Secret may belong to another machine's install.
  const record = await readPlanSecretRecord(executionId);
  const status = record && (await recordedExecutionStatus(record, currentAccount));
  if (!status || !removable.has(status) || !(await deletePlanSecret({ ...scope, executionId }))) {
    return false;
  }
  await removePlanLoginFiles(executionId);
  await removePlanSecretRecord(executionId);
  return true;
};

/** Remove one local login the API reports terminal; false leaves it for a later sweep. */
const sweepLocalPlanLogin = async (
  executionId: string,
  currentAccount: () => Promise<Account>,
): Promise<boolean> => {
  const record = await readPlanSecretRecord(executionId);
  const status = record && (await recordedExecutionStatus(record, currentAccount));
  if (!status || !removable.has(status)) {
    return false;
  }
  await removePlanLoginFiles(executionId);
  await removePlanSecretRecord(executionId);
  return true;
};

/** Remove the login files whose executions the API reports terminal or definitely missing. */
const sweepLocalPlanLogins = async (
  accountOptions: AccountOptions,
): Promise<{ deleted: number }> => {
  let account: Account | undefined;
  const currentAccount = async () => (account ??= await loadAccount(accountOptions));
  let deleted = 0;
  for (const executionId of await recordedPlanExecutionIds()) {
    if (await sweepLocalPlanLogin(executionId, currentAccount)) {
      deleted += 1;
    }
  }
  return { deleted };
};

/**
 * The sweep that runs after `malm eval execute`, `malm execution watch` and `malm execution cancel`. Secrets are found by label
 * with names only. It deletes only Secrets this machine recorded for the current
 * organization, and only when the API definitely reports the execution terminal
 * or definitely missing.
 * Anything else (network, 5xx, auth, an expired session) is left for a later
 * sweep; a Secret without a local record is not this machine's to delete.
 */
const sweepClusterPlanSecrets = async (
  accountOptions: AccountOptions,
  run: typeof runProcess,
): Promise<{ deleted: number }> => {
  const scope = await planTarget(accountOptions, run);
  if (!scope) {
    return { deleted: 0 };
  }
  const names = await listPlanSecrets(scope);
  if (!names.length) {
    return { deleted: 0 };
  }
  let account: Account | undefined;
  const currentAccount = async () => (account ??= await loadAccount(accountOptions));
  let deleted = 0;
  for (const name of names) {
    if (await sweepPlanSecret(scope, name.slice('malm-plan-'.length), currentAccount)) {
      deleted += 1;
    }
  }
  return { deleted };
};

export const sweepTerminalPlanSecrets = async (
  accountOptions: AccountOptions,
  dependencies: { run?: typeof runProcess } = {},
): Promise<{ deleted: number }> => {
  // A Compose server keeps this machine's login files instead of cluster Secrets.
  if ((await readServerState())?.runtime === 'compose') {
    return sweepLocalPlanLogins(accountOptions);
  }
  return sweepClusterPlanSecrets(accountOptions, dependencies.run ?? runProcess);
};
