import { CliError } from '../../../errors.ts';
import { claudePlanProfile } from '../../../claude-plan/connection.ts';
import { claudePlanSecretExists } from '../../../claude-plan/server-secret.ts';
import {
  readClaudeContainerTokenForRun,
  tokenFileExists as claudeTokenFileExists,
} from '../../../claude-plan/container-token.ts';
import {
  chatgptPlanAuthJson,
  chatgptPlanAvailable,
  readChatgptLogin,
} from '../../../chatgpt-plan/login.ts';
import { controllerNamespace, k3dTarget } from '../../../server/lifecycle.ts';
import { readK3dServerState } from '../../../server/state.ts';
import type { runProcess } from '../../../server/process.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { accountArguments } from '../../account.ts';
import { selectedLocalServer } from '../../origin.ts';
import { readServerState } from '../../../server/state.ts';
import { cancelExecution } from '../execution/access.ts';
import type { z } from 'zod';
import type { PlanAuth } from '@malm/eval-contracts';
import type { Submission } from './execute-request.ts';
import {
  createPlanSecret,
  deletePlanSecret,
  removePlanLoginFiles,
  removePlanSecretRecord,
  writePlanLoginFile,
  writePlanSecretRecord,
} from './plan-secret.ts';

type AccountOptions = z.infer<typeof accountOptionsSchema>;
type PlanLoginUpload = {
  accountOptions: AccountOptions;
  submission: Submission;
  executionId: string;
  plan: PlanAuth;
  content: string;
  run: typeof runProcess;
};
type Cluster = { target: ReturnType<typeof k3dTarget>; namespace: string };

/**
 * The plan login this request would use, when this machine runs the local server
 * itself. A k3d server records the plan as an operator Secret; a Compose server
 * keeps it as this machine's saved login file.
 */
export const selectedPlan = async (
  accountOptions: AccountOptions,
  { resume, run }: { resume: string | undefined; run: typeof runProcess },
): Promise<PlanAuth | undefined> => {
  // A resumed request keeps its saved auth and never writes a plan login again.
  if (resume !== undefined || !(await selectedLocalServer(accountOptions))) {
    return undefined;
  }
  const state = await readServerState();
  if (state?.runtime === 'compose') {
    // The saved login on this machine is the plan; nothing server-side records it.
    if (await claudeTokenFileExists(claudePlanProfile)) {
      return 'claude-plan';
    }
    return (await chatgptPlanAvailable()) ? 'chatgpt-plan' : undefined;
  }
  // The server-side Claude plan Secret lives in a k3d cluster. A Compose server
  // has none, and on local Docker the plan login is delivered into the trial
  // container by its own step, so an API-key run must not probe for a cluster.
  if ((await readK3dServerState()) === undefined) {
    return false;
  }
  // The cluster Secret, not the token file, says the plan is added.
  return (await claudePlanSecretExists(run)) ? 'claude-plan' : undefined;
};

/**
 * The login content only for a new request that runs on the plan, so an eval
 * that stays on API keys never reads a saved login.
 */
export const readPlanLogin = async (
  plan: PlanAuth | undefined,
  request: { auth?: { method: string } | undefined },
): Promise<{ plan: PlanAuth; content: string } | undefined> => {
  if (!plan || request.auth?.method !== plan) {
    return undefined;
  }
  return {
    plan,
    content:
      plan === 'claude-plan'
        ? await readClaudeContainerTokenForRun(claudePlanProfile)
        : chatgptPlanAuthJson(await readChatgptLogin()),
  };
};

const planLoginHint = (
  { cancelled, removed }: { cancelled: boolean; removed: boolean },
  cancelCommand: string,
): string => {
  if (!cancelled) {
    return `Cancellation was not confirmed, so the execution may still run. Cancel it with ${cancelCommand}, then submit again with the same account and plan profile.${removed ? '' : ' Its login may also remain; a later malm eval command retries the removal.'}`;
  }
  return removed
    ? 'The execution was cancelled and its plan login removed. Check the saved login on this machine, then submit again with the same account and plan profile.'
    : 'The execution was cancelled but its plan login may remain; a later malm eval command retries the removal. Check the saved login on this machine, then submit again with the same account and plan profile.';
};

// A partial write can leave a login behind; remove it before cancelling so the
// accepted execution cannot run without a verified login. Keep the local record
// if that delete fails, so a later sweep retries it.
const planLoginFailure = async (upload: PlanLoginUpload, remove: () => Promise<boolean>) => {
  const { accountOptions, submission, executionId } = upload;
  const removed = await remove().catch(() => false);
  const cancelled = await cancelExecution(accountOptions, {
    evaluation: submission.id,
    execution: executionId,
  }).then(
    () => true,
    () => false,
  );
  if (removed) {
    await removePlanSecretRecord(executionId);
  }
  const cancelCommand = [
    'malm',
    ...accountArguments(submission.account),
    'execution',
    'cancel',
    '--evaluation',
    submission.id,
    '--execution',
    executionId,
  ].join(' ');
  return new CliError({
    code: 'AI_PROVIDER_SECRET_FAILED',
    message: 'The execution was accepted but its plan login could not be stored.',
    hint: planLoginHint({ cancelled, removed }, cancelCommand),
    details: { execution_id: executionId, request_id: submission.receipt.request.request_id },
  });
};

const recordPlan = (upload: PlanLoginUpload) =>
  writePlanSecretRecord({
    schema_version: 1,
    execution_id: upload.executionId,
    evaluation_id: upload.submission.id,
    org_id: upload.submission.binding.organization_id,
    plan: upload.plan,
  });

/** Copy a k3d execution's plan token into the cluster Secret, as before. */
const storeClusterPlanLogin = async (upload: PlanLoginUpload, cluster: Cluster): Promise<void> => {
  const { submission, executionId, run, content } = upload;
  await recordPlan(upload);
  await createPlanSecret({
    run,
    ...cluster,
    executionId,
    orgId: submission.binding.organization_id,
    token: content,
  }).catch(async () => {
    throw await planLoginFailure(upload, () =>
      deletePlanSecret({ run, ...cluster, executionId }).catch(() => false),
    );
  });
};

/** Store the execution's plan login where the controller will read it. */
export const storePlanLogin = async (upload: PlanLoginUpload): Promise<void> => {
  const { accountOptions, submission, executionId, plan, run } = upload;
  if (submission.receipt.request.auth === undefined) {
    return;
  }
  if (!(await selectedLocalServer(accountOptions))) {
    throw new CliError({
      code: 'AI_PROVIDER_SECRET_FAILED',
      message: 'The local server record disappeared after the execution was accepted.',
      hint: 'Run malm server up again, then cancel the execution or let it fail without a plan login.',
    });
  }
  if ((await readServerState())?.runtime === 'compose') {
    // The controller reads this file under the same MALM_HOME it mounts.
    await recordPlan(upload);
    try {
      await writePlanLoginFile(plan, executionId, upload.content);
    } catch {
      throw await planLoginFailure(upload, async () => {
        await removePlanLoginFiles(executionId);
        return true;
      });
    }
    return;
  }
  const target = k3dTarget();
  const cluster = { target, namespace: await controllerNamespace(run, target) };
  await storeClusterPlanLogin(upload, cluster);
};
