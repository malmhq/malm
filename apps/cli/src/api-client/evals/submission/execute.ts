import { loadAccount } from '../../account.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { readDefinition, scopeFor } from '../setup/definition.ts';
import { runProcess } from '../../../server/process.ts';
import type { z } from 'zod';
import type { EvalAgent, PlanAuth } from '@malm/eval-contracts';
import { evalAgentCredentialEnv, evalModelAgents } from '@malm/eval-contracts';
import { submissionFailure, isReportedAsIs } from './execute-failure.ts';
import { dryRunOutput, submittedOutput } from './execute-output.ts';
import {
  planRoles,
  readPlanLogins,
  requireSavedPlanLogins,
  storePlanLogin,
} from './execute-plan-secret.ts';
import {
  createReceipt,
  loadSavedReceipt,
  parseExecuteOptions,
  requestPreview,
  selectionFor,
} from './execute-request.ts';
import type { Target } from './execute-request.ts';
import type { PlanRole } from './execute-plan-secret.ts';
import { acceptExecution } from './execute-response.ts';
import type { executeOptionsSchema } from './submission.schema.ts';
import { CliError } from '../../../errors.ts';
import { apiClientError } from '../../client.ts';
import { selectedLocalServer } from '../../origin.ts';

/** Accept the submission and store the plan login the controller will read. */
const acceptWithPlanLogin = async ({
  accountOptions,
  submission,
  execution,
  logins,
  run,
}: {
  accountOptions: z.infer<typeof accountOptionsSchema>;
  submission: Parameters<typeof acceptExecution>[0];
  execution: Awaited<ReturnType<typeof acceptExecution>>;
  logins: Awaited<ReturnType<typeof readPlanLogins>>;
  run: typeof runProcess;
}) => {
  if (logins.length === 0) {
    return execution;
  }
  await storePlanLogin({
    accountOptions,
    submission,
    executionId: execution.id,
    logins,
    run,
  });
  return execution;
};

/** The first blocker the server preview reports, as the error the run stops with. */
const failOnBlocker = (preview: Awaited<ReturnType<typeof requestPreview>>) => {
  const [blocker] = preview.blockers;
  if (blocker) {
    throw new CliError(
      {
        code: blocker.code,
        message: blocker.message,
        hint: blocker.hint,
      },
      'external',
    );
  }
};

/** The saved receipt a resume names, if this is a resume at all. */
const savedReceipt = (
  options: z.infer<typeof executeOptionsSchema>,
  target: Parameters<typeof loadSavedReceipt>[1],
) => (options.resume ? loadSavedReceipt(options.resume, target) : Promise.resolve(undefined));

const previewEvaluation = async (
  target: Target,
  selection: Parameters<typeof requestPreview>[1],
  { roles, analyst }: { roles: PlanRole[]; analyst: EvalAgent | undefined },
) => {
  const preview = await requestPreview(target, selection);
  failOnBlocker(preview);
  return dryRunOutput(target, preview, { planRoles: roles, analyst });
};

const submitExecution = async (
  accountOptions: z.infer<typeof accountOptionsSchema>,
  {
    target,
    options,
    selection,
    saved,
    plans,
    run,
  }: {
    target: Target;
    options: z.infer<typeof executeOptionsSchema>;
    selection: Parameters<typeof requestPreview>[1];
    saved: Awaited<ReturnType<typeof savedReceipt>>;
    plans: PlanAuth[];
    run: typeof runProcess;
  },
) => {
  const receipt = saved ?? (await createReceipt(target, options, selection));
  const logins = await readPlanLogins(plans);
  const submission = { ...target, ...receipt };
  try {
    const accepted = await acceptExecution(submission);
    const execution = await acceptWithPlanLogin({
      accountOptions,
      submission,
      execution: accepted,
      logins,
      run,
    });
    return {
      ...submittedOutput(submission, execution, Boolean(options.resume)),
      ...(logins.length ? { plans: logins.map(({ plan }) => plan) } : {}),
    };
  } catch (error) {
    if (isReportedAsIs(error)) {
      throw error;
    }
    throw submissionFailure(error, submission);
  }
};

const submitEvaluation = async (
  accountOptions: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof executeOptionsSchema>,
  dependencies: {
    run?: typeof runProcess;
    /** Called with the plans eval.json names, and whether any agent pays with a model key, before the preview or the submit, so its warnings precede both. */
    onWarnings?: (plans: PlanAuth[], modelKey: boolean) => Promise<void>;
  } = {},
) => {
  const options = parseExecuteOptions(raw);
  const run = dependencies.run ?? runProcess;
  const account = await loadAccount(accountOptions);
  const target = { account, binding: scopeFor(account), id: options.evaluation };
  const selection = selectionFor(options.trial);
  const saved = await savedReceipt(options, target);
  const { config } = await readDefinition(account, options.evaluation);
  // Only a local server runs plans; any other server refuses them with its own blocker.
  const local = await selectedLocalServer(accountOptions);
  if (local) {
    await requireSavedPlanLogins(config);
  }
  const roles = planRoles(config);
  const plans = [...new Set(roles.map(({ plan }) => plan))];
  const modelKey = evalModelAgents(config).some(
    (agent) => evalAgentCredentialEnv(agent) !== undefined,
  );
  await dependencies.onWarnings?.(plans, modelKey);
  if (options.dryRun) {
    return previewEvaluation(target, selection, {
      roles,
      analyst: config.agents.analyst ?? config.agents.trials[0],
    });
  }
  return submitExecution(accountOptions, {
    target,
    options,
    selection,
    saved,
    plans: local ? plans : [],
    run,
  });
};

export const executeEvaluation: typeof submitEvaluation = async (...args) => {
  try {
    return await submitEvaluation(...args);
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw apiClientError(
      'EXECUTION_UNAVAILABLE',
      'Could not validate the request, receipt or current sealed inputs. Check setup and receipt flags before retrying.',
    );
  }
};
