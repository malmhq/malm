import { agentModelLabel } from '@malm/eval-contracts';
import type { Command } from 'commander';
import type { z } from 'zod';
import { accountCommand, accountOptionCommand, loadAccount } from '../account.ts';
import type { executionListQuerySchema, executionSchema } from '@malm/eval-contracts';
import { CliError } from '../../errors.ts';
import { apiClientError } from '../client.ts';
import { printResult } from '../../presentation.ts';
import {
  cancelExecution,
  executionHistory,
  executionReadError,
  executionStatus,
  readExecution,
} from './execution/access.ts';
import { executionIdSchema, type watchOptionsSchema } from './execution/execution.schema.ts';
import { statusDetailFields, stageFields } from './execution/status.ts';
import { downloadEvidence } from './results/results.ts';
import type { downloadOptionsSchema } from './results/results.schema.ts';
import type { EvaluationCommandContext } from './command-context.ts';
import { watchExecutionCommand } from './watch-command.ts';
import { registerExecutionResults } from './results-command.ts';
import { registerExecutionVisibility } from './visibility-command.ts';

// A date or offset time is accepted; the API takes millisecond UTC only.
const utcTime = (flag: string, value: string) => {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) {
    throw new CliError({
      code: 'EXECUTION_OPTIONS_INVALID',
      message: `${flag} is not a valid time: ${value}`,
      hint: 'Use an ISO 8601 time such as 2026-12-01, 2026-12-01T10:00:00Z or 2026-12-01T10:00:00+02:00.',
    });
  }
  return time.toISOString();
};

const registerExecutionList = (
  executions: Command,
  { account, mode }: EvaluationCommandContext,
) => {
  executions
    .command('list')
    .description(
      'List execution summaries with their visibility (private by default, or public), newest first; filter to one evaluation with --evaluation',
    )
    .option('--evaluation <id>', 'Only this evaluation’s executions')
    .option('--status <status>', 'Only executions with this status')
    .option('--agent <kind>', 'Only executions that ran this harness: claude, codex or opencode')
    .option('--scenario <id>', 'Only executions that ran this scenario')
    .option(
      '--created-after <time>',
      'Only executions created after this time (ISO 8601: 2026-12-01 or 2026-12-01T10:00:00+02:00)',
    )
    .option(
      '--created-before <time>',
      'Only executions created before this time (ISO 8601: 2026-12-01 or 2026-12-01T10:00:00+02:00)',
    )
    .option('--limit <number>', 'Page size from 1 to 100 (default: 25)')
    .option('--cursor <cursor>', 'Continue from the previous page cursor')
    .action(
      async ({
        evaluation,
        createdAfter,
        createdBefore,
        ...rest
      }: {
        evaluation?: string;
        createdAfter?: string;
        createdBefore?: string;
      } & z.input<typeof executionListQuerySchema>) => {
        const query = {
          ...rest,
          ...(evaluation ? { evaluation_id: evaluation } : {}),
          ...(createdAfter ? { created_after: utcTime('--created-after', createdAfter) } : {}),
          ...(createdBefore ? { created_before: utcTime('--created-before', createdBefore) } : {}),
        };
        const result = await executionHistory(account(), query);
        const malm = await accountOptionCommand(account());
        const filters = (
          [
            ['--evaluation', evaluation],
            ['--status', rest.status],
            ['--agent', rest.agent],
            ['--scenario', rest.scenario],
            ['--created-after', createdAfter],
            ['--created-before', createdBefore],
          ] as const
        ).flatMap(([flag, value]) => (value ? [` ${flag} ${value}`] : []));
        printResult(result, mode(), {
          title: 'Executions',
          fields: result.items.map((item) => [
            item.id,
            [
              `${item.status} · ${item.stage}${item.verdict ? ` · ${item.verdict}` : ''} · ${item.visibility}`,
              `${item.evaluation_name}${item.product_version ? ` ${item.product_version}` : ''}`,
              ...(item.branch ? [`branch ${item.branch}`] : []),
              ...(item.commit ? [`commit ${item.commit}`] : []),
              item.agents.map((agent) => `${agent.harness} ${agentModelLabel(agent)}`).join(', '),
              `${String(item.trials_done)}/${String(item.trials_total)} trials done${item.trials_passed === null ? '' : `, ${String(item.trials_passed)} passed`}`,
              ...(typeof item.p50_duration_ms === 'number'
                ? [`p50 ${String(Math.round(item.p50_duration_ms / 1000))}s per scenario`]
                : []),
            ].join(' · '),
          ]),
          next: result.next_cursor
            ? `${malm} execution list${filters.join('')} --limit ${String(result.limit)} --cursor ${result.next_cursor}`
            : `Run ${malm} execution show <execution-id> to read one execution.`,
        });
      },
    );
};

type ShowOptions = z.input<typeof watchOptionsSchema> & { watch?: boolean };

// The status object already owns the Stage and Trials rows; name the detail's own.
const detailFields = (detail: NonNullable<z.infer<typeof executionSchema>['status_detail']>) =>
  statusDetailFields(detail).flatMap(([label, value]) =>
    label === 'Stage' ? [] : [[label === 'Trials' ? 'Trial counts' : label, value] as const],
  );

const showStatus = async (
  { account, mode }: EvaluationCommandContext,
  execution: string,
  details: boolean | undefined,
) => {
  const parsed = executionIdSchema.safeParse({ execution });
  if (!parsed.success) {
    throw apiClientError('EXECUTION_OPTIONS_INVALID', 'Select a valid execution ID.');
  }
  try {
    const selected = await loadAccount(account());
    const read = await readExecution(selected, parsed.data);
    const status = executionStatus(read);
    printResult(details ? read : status, mode(), {
      title: `Execution ${read.status}`,
      next:
        read.stage === 'done'
          ? `Run ${accountCommand(selected, 'execution', 'results', read.id)} to read its results.`
          : `Run ${accountCommand(selected, 'execution', 'show', read.id, '--watch')} to follow it until it is done.`,
      fields: [
        ['Execution', read.id],
        ...stageFields(status),
        ['Visibility', read.visibility],
        ['Created', read.created_at],
        ['Updated', read.updated_at],
        ...(details
          ? [
              ['Action', read.work_request.action] as const,
              ['Request', read.work_request.request_id] as const,
              ...(read.status_detail ? detailFields(read.status_detail) : []),
            ]
          : []),
      ],
    });
  } catch (error) {
    throw executionReadError(error instanceof Error ? error : new Error());
  }
};

const registerExecutionShow = (executions: Command, context: EvaluationCommandContext) => {
  executions
    .command('show')
    .description(
      'Read one execution’s status: its stages, verdict, visibility (private by default, or public) and any failure; --watch follows it until it is done',
    )
    .argument('<execution-id>', 'Execution ID')
    .option(
      '--details',
      'Add the detailed status, the configuration snapshot, selected trials and resources',
    )
    .option(
      '--watch',
      'Follow until done. Exit: 0 passed, 2 failed checks, 3 incomplete, failed, cancelled, unknown or changed, 1 timeout or error, 130 Ctrl-C',
    )
    .option('--request <id>', 'With --watch: observe this exact action request; refuse another')
    .option(
      '--interval <seconds>',
      'With --watch: polling interval from 1 to 30 seconds (default: 2)',
    )
    .option('--timeout <seconds>', 'With --watch: optional observation deadline in seconds')
    .action(async (execution: string, { watch, ...options }: ShowOptions) => {
      if (watch) {
        await watchExecutionCommand(context, { ...options, execution });
        return;
      }
      if (options.request || options.interval || options.timeout) {
        throw new CliError({
          code: 'EXECUTION_OPTIONS_INVALID',
          message: '--request, --interval and --timeout apply only with --watch.',
          hint: 'Add --watch, or drop those options.',
        });
      }
      await showStatus(context, execution, options.details);
    });
};

const cancellationSummary = (
  result: Awaited<ReturnType<typeof cancelExecution>>,
  execution: string,
  malm: string,
) => {
  if (result.cancellation_recorded) {
    return {
      title: 'Cancellation recorded',
      next: `Run ${malm} execution show ${execution} --watch until the execution is terminal.`,
    };
  }
  if (result.analysis_cancel_requested) {
    return {
      title: 'Analysis cancellation recorded',
      next: `Run ${malm} execution show ${execution} to see the analysis settle as cancelled.`,
    };
  }
  return {
    title: 'Execution already terminal',
    next: `Run ${malm} execution results ${execution} to read the finished execution.`,
  };
};

const registerExecutionCancel = (
  executions: Command,
  { account, mode }: EvaluationCommandContext,
) => {
  executions
    .command('cancel')
    .description('Explicitly request cancellation; also stops a queued or running analysis')
    .argument('<execution-id>', 'Execution ID')
    .action(async (execution: string) => {
      const result = await cancelExecution(account(), { execution });
      printResult(result, mode(), {
        ...cancellationSummary(result, execution, await accountOptionCommand(account())),
        fields: [['Status', result.execution.status]],
      });
    });
};

const downloadFields = (result: Awaited<ReturnType<typeof downloadEvidence>>) => [
  ['Output', result.output] as const,
  ['Files', String(result.files)] as const,
  ...('analysis_id' in result
    ? [
        [
          'Analysis report',
          result.analysis_current
            ? `${result.output}/analysis`
            : `${result.output}/analysis (from an earlier report; not current evidence)`,
        ] as const,
      ]
    : []),
  ...('pdf_path' in result ? [['PDF report', result.pdf_path] as const] : []),
  ...('historical_attempt' in result
    ? [
        [
          'Historical attempt',
          `${result.historical_attempt.trial_id} / ${String(result.historical_attempt.attempt)}`,
        ] as const,
      ]
    : []),
  ...(result.result_source
    ? [
        [
          'Evidence',
          result.result_source.current ? 'Current grading result' : 'Previous verified result',
        ] as const,
        ['Source request', result.result_source.request_id] as const,
      ]
    : []),
];

const registerExecutionDownload = (
  executions: Command,
  { account, mode }: EvaluationCommandContext,
) => {
  executions
    .command('download')
    .description(
      'Download verified evidence into a new or empty directory; never overwrites or publishes',
    )
    .argument('<execution-id>', 'Execution ID')
    .option('--pdf', "Also save the whole run's PDF report, drawn by the server, as report.pdf")
    .option('--trial <id>', 'Historical trial ID; requires --attempt')
    .option('--attempt <number>', 'Finalized historical attempt number; requires --trial')
    .requiredOption(
      '--output <directory>',
      'New or empty directory; missing parents are created. Parent links are allowed, but the destination cannot be one.',
    )
    .option('--timeout <seconds>', 'Optional whole-download deadline in seconds')
    .action(async (execution: string, query: z.input<typeof downloadOptionsSchema>) => {
      const result = await downloadEvidence(account(), { ...query, execution });
      printResult(result, mode(), {
        title: 'Verified evidence downloaded',
        fields: downloadFields(result),
        next: 'Keep the completed download receipt with these files. A partial transfer must use a new or empty output directory.',
      });
    });
};

export const registerExecutionCommands = (
  executions: Command,
  context: EvaluationCommandContext,
) => {
  registerExecutionList(executions, context);
  registerExecutionShow(executions, context);
  registerExecutionCancel(executions, context);
  registerExecutionResults(executions, context);
  registerExecutionDownload(executions, context);
  registerExecutionVisibility(executions, context);
};
