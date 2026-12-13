import type { Command } from 'commander';
import type { z } from 'zod';
import { printResult, shellArgument } from '../../presentation.ts';
import { loadAccount } from '../account.ts';
import { listSandboxes } from '../sandboxes/client.ts';
import { modelKeyInSandboxWarning } from '../sandboxes/model-key-warning.ts';
import { executionSummary } from './execution/access.ts';
import { executeEvaluation } from './submission/execute.ts';
import type { executeOptionsSchema } from './submission/submission.schema.ts';
import type { EvaluationCommandContext } from './command-context.ts';

type Preview = Exclude<Awaited<ReturnType<typeof executeEvaluation>>, { execution: unknown }>;

/**
 * The warning this run needs when its sandbox cannot hide the model key. It is
 * printed before the submit and repeated in the result's next step, so an agent
 * reading `--json` sees it too. A settings read that fails is not a submit
 * failure: execute reports its own API errors.
 */
const modelKeyWarning = async (
  accountOptions: Parameters<typeof loadAccount>[0],
): Promise<string | null> => {
  try {
    const settings = await listSandboxes(await loadAccount(accountOptions));
    const warning = modelKeyInSandboxWarning(settings.selection.provider);
    if (warning !== null) {
      process.stderr.write(`Warning: ${warning}\n`);
    }
    return warning;
  } catch {
    return null;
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
    ['Models served', result.gateway_models?.join(', ') ?? 'Not declared by this server'],
    [
      'Timeouts',
      `Preparation ${result.preparation_timeout_seconds === 0 ? 'no fixed deadline' : `${String(result.preparation_timeout_seconds)}s`} · task execution ${result.resources.timeout_seconds === 0 ? 'no fixed deadline' : `${String(result.resources.timeout_seconds)}s`}`,
    ],
  ] as const;

const credentialState = (item: Preview['credentials'][number]) =>
  `${item.reference}: ${item.source === 'operator_model_gateway' ? 'operator gateway, unchecked' : !item.configured ? 'missing' : !item.enabled ? 'disabled' : 'configured, delivery unchecked'}`;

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
    ...(result.warnings.length
      ? [
          [
            'Sandbox warnings',
            result.warnings.map((item) => `${item.message} ${item.hint}`).join(' '),
          ] as const,
        ]
      : []),
  ] as const;

const previewFields = (result: Preview) => [
  ...previewLimitFields(result),
  ...previewModelFields(result),
  ...previewAccessFields(result),
  ...(result.reviews ? [['Claude plan', result.reviews] as const] : []),
];

const nextStep = (
  result: Awaited<ReturnType<typeof executeEvaluation>>,
  warning: string | null,
) => {
  const next =
    result.next_action && result.receipt_path
      ? `${result.next_action.argv.map(shellArgument).join(' ')}. Keep receipt: ${shellArgument(result.receipt_path)}`
      : 'Run the same command without --dry-run to submit the execution.';
  return [next, ...(warning === null ? [] : [`Warning: ${warning}`])].join('\n');
};

const executionTone = (warning: string | null) =>
  warning === null ? {} : { tone: 'warning' as const };

const resultFields = (
  result: Awaited<ReturnType<typeof executeEvaluation>>,
  evaluation: string,
  warning: string | null,
) => [
  ['Evaluation', evaluation] as const,
  ...('execution' in result
    ? [
        ['Execution', result.execution.id] as const,
        ['Request', result.execution.work_request.request_id] as const,
      ]
    : previewFields(result)),
  ...(warning === null ? [] : [['Warning', warning] as const]),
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
      const warning = await modelKeyWarning(account());
      const result = await executeEvaluation(account(), query);
      printResult(
        'execution' in result
          ? { ...result, execution: executionSummary(result.execution) }
          : result,
        mode(),
        {
          title: 'execution' in result ? 'Execution accepted' : 'Execution preview',
          fields: resultFields(result, query.evaluation, warning),
          next: nextStep(result, warning),
          ...executionTone(warning),
        },
      );
    });
};
