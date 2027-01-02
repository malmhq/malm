import type { Command } from 'commander';
import { accountOptionCommand, typedCommand } from '../account.ts';
import { printResult } from '../../presentation.ts';
import { confirmPublish, publicAddress, setVisibility } from './execution/visibility.ts';
import type { EvaluationCommandContext } from './command-context.ts';

export const registerExecutionVisibility = (
  executions: Command,
  { account, mode }: EvaluationCommandContext,
) => {
  executions
    .command('publish')
    .description(
      'Make a finished run readable by anyone with its address, without signing in, and print that address (organization admin; read it first with malm execution results)',
    )
    .argument('<execution-id>', 'Execution ID')
    .option('--yes', 'Skip the confirmation prompt')
    .action(async (execution: string, { yes }: { yes?: boolean }, command: Command) => {
      await confirmPublish(typedCommand(command), execution, {
        yes,
        interactive: mode() === 'human' && process.stdin.isTTY,
      });
      const result = await setVisibility(account(), execution, 'public');
      const malm = await accountOptionCommand(account());
      const lost = result.visibility === 'private';
      const address = lost ? undefined : await publicAddress(account(), execution);
      printResult(
        { execution_id: execution, ...result, ...(address ? { public_address: address } : {}) },
        mode(),
        {
          title: lost ? 'Not published: a later unpublish won' : 'Publishing requested',
          fields: [
            ['Execution', execution],
            ['Visibility', result.visibility],
            ['Public copy', result.copy_state ?? 'none'],
            ...(address ? [['Public address', address] as const] : []),
          ],
          next: lost
            ? `Run ${malm} execution publish ${execution} again to share it.`
            : `Anyone with the address can read this run’s results and traces without signing in. To make it private again, run ${malm} execution unpublish ${execution}. The address works once the copy is ready; until then ${malm} execution show ${execution} reports the run as private.`,
        },
      );
    });

  executions
    .command('unpublish')
    .description('Make a run readable by organization members only again (organization admin)')
    .argument('<execution-id>', 'Execution ID')
    .action(async (execution: string) => {
      const result = await setVisibility(account(), execution, 'private');
      printResult({ execution_id: execution, ...result }, mode(), {
        title: 'Run is private',
        fields: [
          ['Execution', execution],
          ['Visibility', result.visibility],
        ],
        next: `Run ${await accountOptionCommand(account(), 'execution', 'publish', execution)} to share it again.`,
      });
    });
};
