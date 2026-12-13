import { readFile, readdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { writeFileAtomic } from '../../../files.ts';
import type { PlanAuth } from '@malm/eval-contracts';
import type { z } from 'zod';
import { parseJson } from '@malm/contracts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { loadAccount } from '../../account.ts';
import { planSecretReadFailureSchema, planSecretRecordSchema } from './plan-secret.schema.ts';
import type { PlanSecretRecord } from './plan-secret.schema.ts';
import { readExecution } from '../execution/access.ts';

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
type Account = Awaited<ReturnType<typeof loadAccount>>;

/** A login may go once its execution is finished, or cannot be resolved. */
const removable = new Set(['completed', 'failed', 'cancelled', 'unknown']);

/** The API definitely reported no such execution, rather than failing to answer. */
const executionMissing = (error: unknown): boolean => {
  const parsed = planSecretReadFailureSchema.safeParse(error);
  return parsed.success && parsed.data.details.status === 404;
};

/**
 * The recorded execution's status, `unknown` when the API definitely reports it missing, or
 * undefined when this machine cannot tell (another organization, network, 5xx, auth).
 */
const recordedExecutionStatus = async (
  record: PlanSecretRecord,
  executionId: string,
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
        execution: executionId,
      })
    ).status;
  } catch (error) {
    return executionMissing(error) ? 'unknown' : undefined;
  }
};

/** Remove this execution's local login files and metadata. */
export const deleteRecordedPlanSecret = async (executionId: string): Promise<boolean> => {
  const record = await readPlanSecretRecord(executionId);
  if (!record) {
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
  const status = record && (await recordedExecutionStatus(record, executionId, currentAccount));
  if (!status || !removable.has(status)) {
    return false;
  }
  await removePlanLoginFiles(executionId);
  await removePlanSecretRecord(executionId);
  return true;
};

/** Remove the login files whose executions the API reports terminal or definitely missing. */
export const sweepTerminalPlanSecrets = async (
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
