import { loadAccount } from '../../account.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { readDefinition, scopeFor } from '../setup/definition.ts';
import { serverError } from '../../../server/failures.ts';
import { runProcess } from '../../../server/process.ts';
import { ensureEvalRuntimeImages } from '../../../server/runtime-images.ts';
import { readyLocalServerOrigin } from '../../origin.ts';
import type { z } from 'zod';
import type { PlanAuth } from '@malm/eval-contracts';
import { submissionFailure, isReportedAsIs } from './execute-failure.ts';
import { dryRunOutput, submittedOutput } from './execute-output.ts';
import { readPlanLogin, resumedPlan, selectedPlan, storePlanLogin } from './execute-plan-secret.ts';
import {
  createReceipt,
  loadSavedReceipt,
  parseExecuteOptions,
  previewOnPlan,
  requestPreview,
  selectionFor,
} from './execute-request.ts';
import { acceptExecution } from './execute-response.ts';
import type { executeOptionsSchema } from './submission.schema.ts';
import { CliError } from '../../../errors.ts';
import { apiClientError } from '../../client.ts';

/** A local server downloads runtime images in the background; wait only for this eval's. */
const awaitLocalRuntimeImages = async (
  account: Awaited<ReturnType<typeof loadAccount>>,
  evaluation: string,
  run: typeof runProcess,
) => {
  if (account.origin !== (await readyLocalServerOrigin())) {
    return;
  }
  const { config } = await readDefinition(account, evaluation);
  try {
    await ensureEvalRuntimeImages(
      run,
      config.agents.map((agent) => agent.kind),
      (message) => process.stderr.write(`${message}\n`),
    );
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw serverError(
      'SERVER_IMAGE_PULL_FAILED',
      `The runtime images this eval needs could not be prepared: ${error instanceof Error ? error.message : String(error)}`,
      'Check that Docker is installed and running and that ~/.malm is writable, then run malm eval run again.',
    );
  }
};

/** Accept the submission and store the plan login the controller will read. */
const acceptWithPlanLogin = async ({
  accountOptions,
  submission,
  execution,
  login,
  run,
}: {
  accountOptions: z.infer<typeof accountOptionsSchema>;
  submission: Parameters<typeof acceptExecution>[0];
  execution: Awaited<ReturnType<typeof acceptExecution>>;
  login: Awaited<ReturnType<typeof readPlanLogin>>;
  run: typeof runProcess;
}) => {
  if (login === undefined) {
    return execution;
  }
  await storePlanLogin({
    accountOptions,
    submission,
    executionId: execution.id,
    plan: login.plan,
    content: login.content,
    run,
  });
  return execution;
};

const announceWarnings = async (
  dependencies: { onWarnings?: (plan: PlanAuth | undefined) => Promise<void> },
  plan: PlanAuth | undefined,
) => {
  if (dependencies.onWarnings) {
    await dependencies.onWarnings(plan);
  }
};

/** The plan a request carries: its saved auth on resume, else this machine's login. */
const requestPlan = async (
  accountOptions: z.infer<typeof accountOptionsSchema>,
  run: typeof runProcess,
  {
    account,
    evaluation,
    saved,
  }: {
    account: Awaited<ReturnType<typeof loadAccount>>;
    evaluation: string;
    saved: Awaited<ReturnType<typeof loadSavedReceipt>> | undefined;
  },
): Promise<PlanAuth | undefined> => {
  if (saved) {
    return saved.receipt.request.auth
      ? resumedPlan(accountOptions, saved.receipt.request)
      : undefined;
  }
  const { config } = await readDefinition(account, evaluation);
  return selectedPlan(accountOptions, { run, agents: config.agents });
};

/** The saved receipt a resume names, if this is a resume at all. */
const savedReceipt = (
  options: z.infer<typeof executeOptionsSchema>,
  target: Parameters<typeof loadSavedReceipt>[1],
) => (options.resume ? loadSavedReceipt(options.resume, target) : Promise.resolve(undefined));

const submitEvaluation = async (
  accountOptions: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof executeOptionsSchema>,
  dependencies: {
    run?: typeof runProcess;
    /** Called with the selected plan before the preview or the submit, so its warning precedes both. */
    onWarnings?: (plan: PlanAuth | undefined) => Promise<void>;
  } = {},
) => {
  const options = parseExecuteOptions(raw);
  const run = dependencies.run ?? runProcess;
  const account = await loadAccount(accountOptions);
  const target = { account, binding: scopeFor(account), id: options.evaluation };
  const selection = selectionFor(options.trial);
  const saved = await savedReceipt(options, target);
  // A resumed request reads its own saved auth; a new one reads this machine's login
  // for the agent kinds the evaluation actually runs.
  const plan = await requestPlan(accountOptions, run, {
    account,
    evaluation: options.evaluation,
    saved,
  });
  await announceWarnings(dependencies, plan);
  if (options.dryRun) {
    return dryRunOutput(
      target,
      await requestPreview(target, selection),
      await previewOnPlan(target, plan),
    );
  }
  await awaitLocalRuntimeImages(account, options.evaluation, run);
  const receipt = saved ?? (await createReceipt(target, { ...options, plan }, selection));
  const login = await readPlanLogin(plan, receipt.receipt.request);
  const submission = { ...target, ...receipt };
  try {
    const accepted = await acceptExecution(submission);
    const execution = await acceptWithPlanLogin({
      accountOptions,
      submission,
      execution: accepted,
      login,
      run,
    });
    return {
      ...submittedOutput(submission, execution, Boolean(options.resume)),
      ...(login ? { plan: login.plan } : {}),
    };
  } catch (error) {
    if (isReportedAsIs(error)) {
      throw error;
    }
    throw submissionFailure(error, submission);
  }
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
