import type { Command } from 'commander';
import type { z } from 'zod';
import { CliError } from '../../errors.ts';
import { printResult, shellArgument } from '../../presentation.ts';
import { loadAccount } from '../account.ts';
import { listSandboxes } from '../sandboxes/client.ts';
import { modelKeyInSandboxWarning } from '../sandboxes/model-key-warning.ts';
import { planLoginInSandboxWarning } from '../sandboxes/plan-login-warning.ts';
import type { PlanAuth } from '@malm/eval-contracts';
import { credentialDelivery, planDisplayName } from '@malm/eval-contracts';
import { sandboxHeaderProxy } from '@malm/contracts';
import { executionSummary } from './execution/access.ts';
import { executeEvaluation } from './submission/execute.ts';
import type { executeOptionsSchema } from './submission/submission.schema.ts';
import type { EvaluationCommandContext } from './command-context.ts';

type Preview = Exclude<Awaited<ReturnType<typeof executeEvaluation>>, { execution: unknown }>;

/**
 * The warnings this run needs when a credential is delivered into its sandbox: a plan
 * login always, the model key where the sandbox has no header proxy. They are printed before the submit and repeated in the result's
 * next step, so an agent reading `--json` sees them too. A settings read that
 * fails stops the submit: a quiet fallback to local Docker would run the trials
 * somewhere the user did not choose.
 */
export const sandboxWarnings = async (
  accountOptions: Parameters<typeof loadAccount>[0],
  plans: PlanAuth[],
  modelKey: boolean,
): Promise<string[]> => {
  try {
    const settings = await listSandboxes(await loadAccount(accountOptions));
    return [
      modelKey &&
      credentialDelivery('api-key', {
        headerProxy: sandboxHeaderProxy[settings.selection.provider],
      }) === 'delivered'
        ? modelKeyInSandboxWarning(settings.selection.provider)
        : null,
      planLoginInSandboxWarning(settings.selection.provider, plans),
    ].filter((value): value is string => value !== null);
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw new CliError({
      code: 'SANDBOX_SELECTION_UNREADABLE',
      message: 'The organization sandbox could not be read, so no execution was submitted.',
      hint: 'Run malm sandboxes list to check the selection and the server, then retry.',
    });
  }
};

const previewLimitFields = (result: Preview) =>
  [
    ['Trials', String(result.trial_count ?? result.trials.length)],
    [
      result.selection_manifest ? 'Policy concurrency ceiling' : 'Concurrency',
      String(
        result.effective_concurrency ??
          result.task_enforcement?.effective_concurrency ??
          'unavailable',
      ),
    ],
    [
      result.selection_manifest ? 'Trial runtime allowance' : 'Execution limits',
      `${String(result.resources.cpu_millis)}m CPU · ${String(result.resources.memory_mib)} MiB RAM · ${String(result.resources.disk_mib)} MiB disk · ${String(result.resources.pids)} processes`,
    ],
    [
      'Per-trial limits',
      result.task_enforcement
        ? `${String(result.task_enforcement.main.cpu_millis)}m CPU · ${String(result.task_enforcement.main.memory_mib)} MiB RAM · ${String(result.task_enforcement.main.pids)} processes`
        : 'Unavailable; resolve the profile blocker before submitting.',
    ],
  ] as const;

const previewModelFields = (result: Preview) =>
  [
    [
      'Timeouts',
      `Preparation ${result.preparation_timeout_seconds === 0 ? 'no fixed deadline' : `${String(result.preparation_timeout_seconds)}s`} · task execution ${result.resources.timeout_seconds === 0 ? 'no fixed deadline' : `${String(result.resources.timeout_seconds)}s`}`,
    ],
  ] as const;

const credentialState = (item: Preview['credentials'][number]) =>
  `${item.reference}: ${!item.configured ? 'missing' : !item.enabled ? 'disabled' : 'configured, delivery unchecked'}`;

const previewAccessFields = (result: Preview) =>
  [
    [
      'References',
      result.credentials.length
        ? result.credentials.slice(0, 8).map(credentialState).join('; ') +
          (result.credentials.length > 8 ? '; see --json for all references' : '')
        : 'None',
    ],
    ['Live access', 'Credentials, provider balance and destination authorization not checked'],
    [
      'Blockers',
      result.blockers.length
        ? result.blockers.map((item) => item.message).join('; ')
        : 'No known policy blockers; live access is not checked',
    ],
  ] as const;

const previewFields = (result: Preview) => [
  ...previewLimitFields(result),
  ...previewModelFields(result),
  ...previewAccessFields(result),
  ...(result.analysis
    ? [
        [
          'Analysis',
          `One analysis starts when the report is ready, run by ${result.analysis.kind} ${result.analysis.model}.`,
        ] as const,
      ]
    : []),
  ...(result.plan_roles.length
    ? [
        [
          'Plans',
          result.plan_roles
            .map(({ role, plan }) => `${role} on the ${planDisplayName(plan)} plan`)
            .join('; ') + '; these count against plan usage limits',
        ] as const,
      ]
    : []),
];

const nextStep = (result: Awaited<ReturnType<typeof executeEvaluation>>, warnings: string[]) => {
  const next =
    result.next_action && result.receipt_path
      ? `${result.next_action.argv.map(shellArgument).join(' ')}. Keep receipt: ${shellArgument(result.receipt_path)}`
      : 'Run the same command without --dry-run to submit the execution.';
  return [next, ...warnings.map((warning) => `Warning: ${warning}`)].join('\n');
};

const executionTone = (warnings: string[]) =>
  warnings.length === 0 ? {} : { tone: 'warning' as const };

const resultFields = (
  result: Awaited<ReturnType<typeof executeEvaluation>>,
  evaluation: string,
  warnings: string[],
) => [
  ['Evaluation', evaluation] as const,
  ...('execution' in result
    ? [
        ['Execution', result.execution.id] as const,
        ['Request', result.execution.work_request.request_id] as const,
      ]
    : previewFields(result)),
  ...(warnings.length === 0 ? [] : [['Warning', warnings.join(' ')] as const]),
];

export const registerEvaluationExecute = (
  evaluations: Command,
  { account, mode, sweepAfter }: EvaluationCommandContext,
) => {
  evaluations
    .command('execute')
    .hook('postAction', sweepAfter)
    .description('Submit one durable server execution; does not wait or run locally')
    .requiredOption('--evaluation <id>', 'Evaluation ID')
    .option('--dry-run', 'Preview the saved revision without creating an execution or receipt')
    .option(
      '--trial <id>',
      'Select this configured trial; repeat for more',
      (value: string, previous: string[]) => [...previous, value],
      [],
    )
    .option('--receipt <file>', 'New private submission receipt destination')
    .option('--resume <file>', 'Reuse this saved request after an uncertain response')
    .action(async (query: z.input<typeof executeOptionsSchema>) => {
      let warnings: string[] = [];
      // The run names the plan login it carries before the preview or the submit,
      // so its warning reaches the user before any trial can start.
      const result = await executeEvaluation(account(), query, {
        onWarnings: async (plans, modelKey) => {
          warnings = await sandboxWarnings(account(), plans, modelKey);
          for (const warning of warnings) {
            process.stderr.write(`Warning: ${warning}\n`);
          }
        },
      });
      printResult(
        'execution' in result
          ? { ...result, execution: executionSummary(result.execution) }
          : result,
        mode(),
        {
          title: 'execution' in result ? 'Execution accepted' : 'Execution preview',
          fields: resultFields(result, query.evaluation, warnings),
          next: nextStep(result, warnings),
          ...executionTone(warnings),
        },
      );
    });
};
