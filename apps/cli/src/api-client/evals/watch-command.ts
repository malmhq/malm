import type { z } from 'zod';
import { printResult, shellArgument } from '../../presentation.ts';
import { watchExecution } from './execution/watch.ts';
import { executionStatus } from './execution/access.ts';
import { statusProgressLine, stageFields } from './execution/status.ts';
import type { watchOptionsSchema } from './execution/execution.schema.ts';
import type { EvaluationCommandContext } from './command-context.ts';

type WatchedExecution = Parameters<
  NonNullable<NonNullable<Parameters<typeof watchExecution>[2]>['onUpdate']>
>[0];
type WatchData = Awaited<ReturnType<typeof watchExecution>>['data'];

const secondsSince = (startedAt: string) =>
  String(Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000)));

const observationKey = (execution: WatchedExecution) =>
  JSON.stringify([
    execution.status,
    execution.observation?.progress?.stage,
    execution.observation?.release,
  ]);

const observationUpdate = (execution: WatchedExecution) => {
  const progress = execution.observation?.progress;
  const elapsed =
    progress && execution.status === 'preparing'
      ? ` · ${secondsSince(progress.started_at)}s in stage`
      : '';
  return {
    key: observationKey(execution),
    line: `${execution.status}${progress ? ` · preparation: ${progress.stage}` : ''}${elapsed}`,
  };
};

/** One progress line per state change; `key` decides when the state changed. */
const progressUpdate = (execution: WatchedExecution) => {
  if (execution.status_detail) {
    const line = statusProgressLine(execution.status_detail);
    return { key: line, line };
  }
  return observationUpdate(execution);
};

const watchTone = (data: WatchData) =>
  ['unknown', 'timeout', 'interrupted', 'action_changed'].includes(data.observation.reason) ||
  ['failed', 'cancelled'].includes(data.execution?.status ?? '')
    ? 'warning'
    : 'info';

const watchStateFields = (data: WatchData) => [
  ['Status', data.execution?.status ?? 'Not read'] as const,
  ...(data.execution ? stageFields(data.execution) : []),
  ['Observation', data.observation.reason] as const,
  ['Resource release', data.observation.resource_release] as const,
  ['Grading', data.observation.grading] as const,
];

/** One JSON line per change on stdout; the normal result stays the last line. */
const progressEvent = (execution: WatchedExecution) => {
  const { status, stage, stages } = executionStatus(execution);
  return JSON.stringify({ event: 'progress', status, stage, stages });
};

export const watchExecutionCommand = async (
  { account, mode }: EvaluationCommandContext,
  query: z.input<typeof watchOptionsSchema>,
) => {
  const controller = new AbortController();
  const interrupt = () => {
    controller.abort();
  };
  process.once('SIGINT', interrupt);
  try {
    let previous = '';
    let lastPrintedAt = 0;
    const result = await watchExecution(account(), query, {
      signal: controller.signal,
      onUpdate: (execution) => {
        if (mode() === 'json') {
          const event = progressEvent(execution);
          if (event !== previous) {
            process.stdout.write(event + '\n');
            previous = event;
          }
          return;
        }
        const { key, line } = progressUpdate(execution);
        if (previous !== key || Date.now() - lastPrintedAt >= 60000) {
          process.stderr.write(line + '\n');
          previous = key;
          lastPrintedAt = Date.now();
        }
      },
    });
    printResult(result.data, mode(), {
      title: result.data.observation.message,
      tone: watchTone(result.data),
      fields: watchStateFields(result.data),
      next: result.data.observation.next_action.argv.map(shellArgument).join(' '),
    });
    process.exitCode = result.exitCode;
  } finally {
    process.removeListener('SIGINT', interrupt);
  }
};
