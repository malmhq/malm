import { loadAccount } from '../../account.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { readDefinition, scopeFor } from '../setup/definition.ts';
import type { z } from 'zod';
import type { EvalAgent, PlanAuth } from '@malm/eval-contracts';
import { evalAgentCredentialEnv, evalModelAgents } from '@malm/eval-contracts';
import { submissionFailure, isReportedAsIs } from './execute-failure.ts';
import { dryRunOutput, submittedOutput } from './execute-output.ts';
import { planRoles } from './plan-roles.ts';
import {
  buildFor,
  createReceipt,
  loadSavedReceipt,
  parseExecuteOptions,
  requestPreview,
  selectionFor,
} from './execute-request.ts';
import type { Target } from './execute-request.ts';
import type { PlanRole } from './plan-roles.ts';
import { acceptExecution } from './execute-response.ts';
import { unknownBuildFieldSchema, type executeOptionsSchema } from './submission.schema.ts';
import { CliError } from '../../../errors.ts';
import { ApiHttpError, apiClientError } from '../../client.ts';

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

const lacksBuildField = (error: ApiHttpError) =>
  unknownBuildFieldSchema
    .safeParse(error.response?.details)
    .data?.fields.some((field) => field.keys?.includes('build')) ?? false;

/** A server without run builds refuses the unknown field; it never runs the saved build instead. */
export const refusedBuild = (error: unknown, { build }: { build?: unknown }) =>
  build && error instanceof ApiHttpError && lacksBuildField(error)
    ? new CliError({
        code: 'SERVER_TOO_OLD',
        message: 'The server is too old to take a build at run time. No execution was submitted.',
        hint: 'Upgrade the server, or run without --package and --mcp-url.',
      })
    : undefined;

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
  const preview = await requestPreview(target, selection).catch((error: unknown) => {
    throw refusedBuild(error, selection) ?? error;
  });
  failOnBlocker(preview);
  return {
    ...dryRunOutput(target, preview, { planRoles: roles, analyst }),
    ...(selection.build ? { build: selection.build } : {}),
  };
};

const submitExecution = async ({
  target,
  options,
  selection,
  saved,
  plans,
}: {
  target: Target;
  options: z.infer<typeof executeOptionsSchema>;
  selection: Parameters<typeof requestPreview>[1];
  saved: Awaited<ReturnType<typeof savedReceipt>>;
  plans: PlanAuth[];
}) => {
  const receipt = saved ?? (await createReceipt(target, options, selection));
  const submission = { ...target, ...receipt };
  try {
    const execution = await acceptExecution(submission);
    return {
      ...submittedOutput(submission, execution, Boolean(options.resume)),
      ...(plans.length ? { plans } : {}),
      ...(receipt.receipt.request.build ? { build: receipt.receipt.request.build } : {}),
    };
  } catch (error) {
    if (isReportedAsIs(error)) {
      throw error;
    }
    throw refusedBuild(error, receipt.receipt.request) ?? submissionFailure(error, submission);
  }
};

const submitEvaluation = async (
  accountOptions: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof executeOptionsSchema>,
  dependencies: {
    /** Called with the plans eval.json names, and whether any agent pays with a model key, before the preview or the submit, so its warnings precede both. */
    onWarnings?: (plans: PlanAuth[], modelKey: boolean) => Promise<void>;
  } = {},
) => {
  const options = parseExecuteOptions(raw);
  const account = await loadAccount(accountOptions);
  const target = { account, binding: scopeFor(account), id: options.evaluation };
  const selection = selectionFor(options.trial, buildFor(options));
  const saved = await savedReceipt(options, target);
  const { config } = await readDefinition(account, options.evaluation);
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
  return submitExecution({
    target,
    options,
    selection,
    saved,
    plans,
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
