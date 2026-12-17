import { CliError } from '../../../errors.ts';
import { claudePlanProfile } from '../../../claude-plan/connection.ts';
import {
  readClaudeContainerTokenForExecution,
  tokenFileExists as claudeTokenFileExists,
} from '../../../claude-plan/container-token.ts';
import {
  chatgptPlanAuthJson,
  chatgptPlanAvailable,
  readChatgptLogin,
} from '../../../chatgpt-plan/login.ts';
import { readOpencodeGoLogin } from '../../../opencode-go-plan/saved-login.ts';
import type { runProcess } from '../../../server/process.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { accountArguments } from '../../account.ts';
import { selectedLocalServer } from '../../origin.ts';
import { cancelExecution } from '../execution/access.ts';
import type { z } from 'zod';
import { evalAgentPlans, planDisplayName } from '@malm/eval-contracts';
import type { evalModelAgents, PlanAuth } from '@malm/eval-contracts';
import type { Submission } from './execute-request.ts';
import {
  removePlanLoginFiles,
  removePlanSecretRecord,
  writePlanLoginFile,
  writePlanSecretRecord,
} from './plan-secret.ts';

type AccountOptions = z.infer<typeof accountOptionsSchema>;
export type PlanLogin = { plan: PlanAuth; content: string };
type PlanLoginUpload = {
  accountOptions: AccountOptions;
  submission: Submission;
  executionId: string;
  logins: PlanLogin[];
  run: typeof runProcess;
};

export type PlanRole = { role: 'trials' | 'reviewer' | 'analyst'; plan: PlanAuth };
type PlanConfig = Parameters<typeof evalModelAgents>[0];

/** Which role runs on which plan, as eval.json names them. */
export const planRoles = (config: PlanConfig): PlanRole[] =>
  (
    [
      ['trials', config.agents.trials],
      ['reviewer', config.agents.reviewer ? [config.agents.reviewer] : []],
      ['analyst', config.agents.analyst ? [config.agents.analyst] : []],
    ] as const
  ).flatMap(([role, agents]) => evalAgentPlans(agents).map((plan) => ({ role, plan })));

/** Fail before any request when a plan eval.json names has no login saved on this machine. */
export const requireSavedPlanLogins = async (config: PlanConfig): Promise<void> => {
  for (const { role, plan } of planRoles(config)) {
    if (plan === 'opencode-go-plan') {
      // The reader's own coded error says what is missing or stale.
      await readOpencodeGoLogin();
      continue;
    }
    const saved =
      plan === 'claude-plan'
        ? await claudeTokenFileExists(claudePlanProfile)
        : await chatgptPlanAvailable();
    if (!saved) {
      throw new CliError({
        code: 'AI_PROVIDER_PLAN_MISSING',
        message: `eval.json runs the ${role} on the ${planDisplayName(plan)} plan, but no ${planDisplayName(plan)} plan login is saved on this machine.`,
        hint:
          plan === 'claude-plan'
            ? 'Run malm ai-providers add claude-plan, or change the agent auth in eval.json.'
            : 'Run codex login, or change the agent auth in eval.json.',
        details: { role, plan },
      });
    }
  }
};

const readPlanLogin = async (plan: PlanAuth): Promise<string> => {
  switch (plan) {
    case 'claude-plan':
      return readClaudeContainerTokenForExecution(claudePlanProfile);
    case 'chatgpt-plan':
      return chatgptPlanAuthJson(await readChatgptLogin());
    case 'opencode-go-plan':
      return readOpencodeGoLogin();
  }
};

/** The login content of every plan eval.json names, so an API-key eval never reads a saved login. */
export const readPlanLogins = (plans: readonly PlanAuth[]): Promise<PlanLogin[]> =>
  Promise.all(plans.map(async (plan) => ({ plan, content: await readPlanLogin(plan) })));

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
  const cancelled = await cancelExecution(accountOptions, { execution: executionId }).then(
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
    plans: upload.logins.map(({ plan }) => plan),
  });

/** Store the execution's plan login where the controller will read it. */
export const storePlanLogin = async (upload: PlanLoginUpload): Promise<void> => {
  const { accountOptions, executionId, logins } = upload;
  if (!(await selectedLocalServer(accountOptions))) {
    throw new CliError({
      code: 'AI_PROVIDER_SECRET_FAILED',
      message: 'The local server record disappeared after the execution was accepted.',
      hint: 'Run malm server up again, then cancel the execution or let it fail without a plan login.',
    });
  }
  // The controller reads this file under the same MALM_HOME it mounts.
  try {
    await recordPlan(upload);
    for (const { plan, content } of logins) {
      await writePlanLoginFile(plan, executionId, content);
    }
  } catch {
    throw await planLoginFailure(upload, async () => {
      await removePlanLoginFiles(executionId);
      return true;
    });
  }
};
