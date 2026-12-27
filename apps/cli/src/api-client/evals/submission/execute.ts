import { accountCommand, loadAccount } from '../../account.ts';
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
import { readPackageFile, uploadPackage } from './package-upload.ts';
import type { Target } from './execute-request.ts';
import type { PlanRole } from './plan-roles.ts';
import { acceptExecution } from './execute-response.ts';
import type { executeOptionsSchema } from './submission.schema.ts';
import { refusedBuild } from './refused-build.ts';
import { CliError } from '../../../errors.ts';
import { blockedError } from './blocked.ts';
import { apiClientError } from '../../client.ts';

type ExecuteOptions = z.infer<typeof executeOptionsSchema>;

/** The same selection, without `--dry-run`. */
const startCommand = ({ account, id }: Target, options: ExecuteOptions) =>
  accountCommand(
    account,
    'eval',
    'execute',
    '--evaluation',
    id,
    ...options.trial.flatMap((trial) => ['--trial', trial]),
    ...(options.package === undefined ? [] : ['--package', options.package]),
    ...(options.mcpUrl === undefined ? [] : ['--mcp-url', options.mcpUrl]),
    ...(options.commit === undefined ? [] : ['--commit', options.commit]),
    ...(options.branch === undefined ? [] : ['--branch', options.branch]),
  );

/** The saved receipt a resume names, if this is a resume at all. */
const savedReceipt = (
  options: z.infer<typeof executeOptionsSchema>,
  target: Parameters<typeof loadSavedReceipt>[1],
) => (options.resume ? loadSavedReceipt(options.resume, target) : Promise.resolve(undefined));

const previewEvaluation = async (
  target: Target,
  selection: Parameters<typeof requestPreview>[1],
  {
    roles,
    analyst,
    options,
  }: { roles: PlanRole[]; analyst: EvalAgent | undefined; options: ExecuteOptions },
) => {
  const preview = await requestPreview(target, selection).catch((error: unknown) => {
    throw refusedBuild(error, selection) ?? error;
  });
  if (preview.blockers.length) {
    throw blockedError(target, preview);
  }
  return {
    ...dryRunOutput(target, preview, {
      planRoles: roles,
      analyst,
      startCommand: startCommand(target, options),
    }),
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
  const build = buildFor(options);
  // Read before any request, so a wrong file is refused without touching the server.
  const packed =
    options.packageFile === undefined ? undefined : await readPackageFile(options.packageFile);
  const account = await loadAccount(accountOptions);
  const target = { account, binding: scopeFor(account), id: options.evaluation };
  const saved = await savedReceipt(options, target);
  const evaluation = await readDefinition(account, options.evaluation);
  const { config } = evaluation;
  const roles = planRoles(config);
  const plans = [...new Set(roles.map(({ plan }) => plan))];
  const modelKey = evalModelAgents(config).some(
    (agent) => evalAgentCredentialEnv(agent) !== undefined,
  );
  await dependencies.onWarnings?.(plans, modelKey);
  const selection = selectionFor(
    options.trial,
    packed ? await uploadPackage(target, packed, evaluation) : build,
  );
  if (options.dryRun) {
    return previewEvaluation(target, selection, {
      roles,
      analyst: config.agents.analyst ?? config.agents.trials[0],
      options,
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
