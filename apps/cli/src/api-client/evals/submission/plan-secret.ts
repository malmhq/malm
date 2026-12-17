import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CliError, cliErrors } from '../../../errors.ts';
import { writeFileAtomic } from '../../../files.ts';
import { malmHome } from '../../../home.ts';
import { planAuthSchema, planCredentials } from '@malm/eval-contracts';
import type { PlanAuth } from '@malm/eval-contracts';
import type { z } from 'zod';
import { tryParseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { loadAccount } from '../../account.ts';
import { planSecretReadFailureSchema, planSecretRecordSchema } from './plan-secret.schema.ts';
import type { PlanSecretRecord } from './plan-secret.schema.ts';
import { readExecution } from '../execution/access.ts';

const planSecretDirectory = (): string => join(malmHome(), 'server', 'plan-secrets');
const planSecretRecordPath = (executionId: string): string =>
  join(planSecretDirectory(), `${executionId}.json`);

/** The per-execution login file a sandbox Docker run uploads from this machine. */
export const planLoginFilePath = (plan: PlanAuth, executionId: string): string =>
  join(planSecretDirectory(), `${executionId}.${planCredentials[plan].stagedFile}`);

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
  planAuthSchema.options.map((plan) => planLoginFilePath(plan, executionId));

export const removePlanLoginFiles = async (executionId: string): Promise<void> => {
  await Promise.all(executionLoginFiles(executionId).map((path) => rm(path, { force: true })));
};

/** The execution ids with a local metadata record, as the sweep lists them. */
const recordedPlanExecutionIds = async (): Promise<string[]> => {
  const directory = planSecretDirectory();
  try {
    return (
      (await readdir(directory))
        // A login file shares this directory; only `<execution>.json` is a record.
        .filter((name) => name.endsWith('.json') && !name.endsWith('.chatgpt-auth.json'))
        .map((name) => name.slice(0, -'.json'.length))
    );
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return [];
    }
    throw cliErrors.planLoginUnreadable(directory, errorCode(error));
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
  const path = planSecretRecordPath(executionId);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return undefined;
    }
    throw cliErrors.planLoginUnreadable(path, errorCode(error));
  }
  const record = planSecretRecordSchema.safeParse(tryParseJson(text));
  return record.success ? record.data : undefined;
};

export const removePlanSecretRecord = async (executionId: string): Promise<void> => {
  await rm(planSecretRecordPath(executionId), { force: true });
};

type AccountOptions = z.infer<typeof accountOptionsSchema>;
type Account = Awaited<ReturnType<typeof loadAccount>>;

/** The API definitely reported no such execution, rather than failing to answer. */
const executionMissing = (error: unknown): boolean => {
  const parsed = planSecretReadFailureSchema.safeParse(error);
  return parsed.success && parsed.data.details.status === 404;
};

/**
 * The recorded execution's status, or `missing` when the API definitely reports no such
 * execution. Undefined when this machine cannot tell (another organization, network, 5xx,
 * auth). A finished execution keeps its login: rerun, review and analysis still read it.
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
    return executionMissing(error) ? 'missing' : undefined;
  }
};

/** Remove one local login the API reports definitely missing; false leaves it for a later sweep. */
const sweepLocalPlanLogin = async (
  executionId: string,
  currentAccount: () => Promise<Account>,
): Promise<boolean> => {
  const record = await readPlanSecretRecord(executionId);
  const status = record && (await recordedExecutionStatus(record, executionId, currentAccount));
  if (status !== 'missing') {
    return false;
  }
  await removePlanLoginFiles(executionId);
  await removePlanSecretRecord(executionId);
  return true;
};

const skipUnreadableRecord = (error: unknown): false => {
  if (error instanceof CliError && error.code === 'AI_PROVIDER_SECRET_FAILED') {
    return false;
  }
  throw error;
};

/** Remove the login files whose executions the API reports missing. */
export const sweepTerminalPlanSecrets = async (
  accountOptions: AccountOptions,
): Promise<{ deleted: number }> => {
  let account: Account | undefined;
  const currentAccount = async () => (account ??= await loadAccount(accountOptions));
  let deleted = 0;
  for (const executionId of await recordedPlanExecutionIds()) {
    // Best-effort cleanup: one unreadable record must not keep the others from being swept.
    if (await sweepLocalPlanLogin(executionId, currentAccount).catch(skipUnreadableRecord)) {
      deleted += 1;
    }
  }
  return { deleted };
};
