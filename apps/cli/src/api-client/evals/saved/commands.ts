import type { Command } from 'commander';
import type { z } from 'zod';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { printResult, shellArgument, type OutputMode } from '../../../presentation.ts';
import { executionSummary } from '../execution/access.ts';
import { requestSavedEvaluation } from './request.ts';
import type { savedActionOptionsSchema } from './saved.schema.ts';

const actions = [
  {
    name: 'grade',
    action: 'grade',
    description:
      'Grade saved evidence without rerunning tasks; the new report starts one analysis, which calls a model',
  },
  {
    name: 'review',
    action: 'judge',
    description: 'Review unresolved saved expectations; never rerun tasks',
  },
  {
    name: 'rerun',
    action: 'rerun',
    description:
      'Rerun selected saved trials as new attempts; tasks may cause external side effects',
  },
  {
    name: 'render',
    action: 'render',
    description:
      'Regenerate a report from saved grades without changing grades; the new report starts one analysis, which calls a model',
  },
] as const;

const analysisNote = (action: (typeof actions)[number]['action']) =>
  action === 'grade' || action === 'render'
    ? '; submitting starts one analysis that calls a model'
    : '';

export const registerSavedExecutionActions = (
  executions: Command,
  account: () => z.infer<typeof accountOptionsSchema>,
  mode: () => OutputMode,
) => {
  for (const { name, action, description } of actions) {
    const command = executions
      .command(name)
      .description(description)
      .requiredOption('--evaluation <id>', 'Evaluation ID')
      .requiredOption('--execution <id>', 'Execution ID');
    if (action !== 'render') {
      command.option(
        '--trial <id>',
        'Select this saved trial; repeat for more (default: all saved trials)',
        (value: string, previous: string[]) => [...previous, value],
        [],
      );
    }
    command
      .option(
        '--baseline <sha256>',
        'For review only: explicitly recover a retained stopped review checkpoint',
      )
      .option('--dry-run', 'Read the exact saved selection without submitting or writing a receipt')
      .option('--receipt <file>', 'New private action receipt destination')
      .option('--resume <file>', 'Reuse this saved action request after an uncertain response')
      .action(async (query: z.input<typeof savedActionOptionsSchema>) => {
        const result = await requestSavedEvaluation(action, account(), query);
        printResult(
          'execution' in result
            ? { ...result, execution: executionSummary(result.execution) }
            : result,
          mode(),
          {
            title: 'execution' in result ? `${name} request confirmed` : `Saved ${name} preview`,
            fields: [
              ['Execution', query.execution],
              ['Task reruns', action !== 'rerun' ? 'None' : 'Selected trials'],
              [
                'Model calls',
                action === 'grade' || action === 'render'
                  ? 'One analysis, started by the new report'
                  : 'May occur',
              ],
            ],
            next:
              'next_action' in result && result.receipt_path
                ? `${result.next_action.argv.map(shellArgument).join(' ')}. Keep receipt: ${shellArgument(result.receipt_path)}`
                : `Submit the same selection without --dry-run when ready${analysisNote(action)}. Preview does not reserve capacity or prove worker release.`,
          },
        );
      });
  }
};
