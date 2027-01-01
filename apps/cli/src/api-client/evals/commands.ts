import { agentModelLabel } from '@malm/eval-contracts';
import { cliErrors } from '../../errors.ts';
import type { Command } from 'commander';
import type { z } from 'zod';
import type { evaluationListQuerySchema } from '@malm/eval-contracts';
import { accountCommand, accountOptionCommand, loadAccount } from '../account.ts';
import { listEvaluations } from './list.ts';
import { readTrend, trendFields } from './trend.ts';
import { printResult } from '../../presentation.ts';
import { readDefinition } from './setup/definition.ts';
import { executionIdsSchema } from './execution/execution.schema.ts';
import { registerSavedExecutionActions } from './saved/commands.ts';
import { registerExecutionHistory } from './history/commands.ts';
import type { EvaluationCommandContext } from './command-context.ts';
import { registerEvaluationSetup } from './setup-command.ts';
import { registerEvaluationExecute } from './execute-command.ts';
import { registerExecutionCommands } from './execution-commands.ts';

const evaluationIdOptionsSchema = executionIdsSchema.pick({ evaluation: true });

const registerEvaluationReads = (
  evaluations: Command,
  { account, mode }: EvaluationCommandContext,
) => {
  evaluations
    .command('list')
    .description('List the selected organization’s evaluations')
    .option('--search <text>', 'Only evaluations whose name contains this text')
    .option('--limit <number>', 'Page size from 1 to 100 (default: 25)')
    .option('--cursor <cursor>', 'Continue from the previous page cursor')
    .action(
      async ({
        search,
        ...rest
      }: { search?: string } & z.input<typeof evaluationListQuerySchema>) => {
        const page = await listEvaluations(account(), { ...rest, q: search });
        const malm = await accountOptionCommand(account());
        const firstStep = page.items.length
          ? `Run ${malm} eval show --evaluation <id> to read one evaluation.`
          : `Run ${malm} eval setup --init in an evaluation project to create one.`;
        printResult(page, mode(), {
          title: page.items.length ? 'Evaluations' : 'No evaluations',
          fields: page.items.map((evaluation) => [
            evaluation.id,
            `${evaluation.name.replaceAll(/\p{Cc}/gu, ' ')} · revision ${String(evaluation.revision)} · ${String(evaluation.scenario_count)} scenarios · ${evaluation.agents.map((agent) => `${agent.harness} ${agentModelLabel(agent)}`).join(', ')} · ${evaluation.last_execution_status ? `last run ${evaluation.last_execution_status}${evaluation.last_execution_verdict ? ` (${evaluation.last_execution_verdict})` : ''} ${evaluation.last_executed_at ?? ''}`.trim() : 'never run'}`,
          ]),
          next: page.next_cursor
            ? `Continue with ${malm} eval list${search ? ` --search ${JSON.stringify(search)}` : ''} --cursor ${page.next_cursor}.`
            : firstStep,
        });
      },
    );
  evaluations
    .command('show')
    .description('Read one saved evaluation and its configuration summary')
    .requiredOption('--evaluation <id>', 'Evaluation ID')
    .action(async (query: z.input<typeof evaluationIdOptionsSchema>) => {
      const parsed = evaluationIdOptionsSchema.safeParse(query);
      if (!parsed.success) {
        const [issue] = parsed.error.issues;
        throw cliErrors.invalidArguments(
          `${issue?.path.map(String).join('.') || 'evaluation'}: ${issue?.message ?? 'Invalid evaluation ID.'}`,
        );
      }
      const selected = await loadAccount(account());
      const evaluation = await readDefinition(selected, parsed.data.evaluation);
      printResult(evaluation, mode(), {
        title: evaluation.name,
        next: `Run ${accountCommand(selected, 'eval', 'execute', '--evaluation', evaluation.id)} to run it.`,
        fields: [
          ['Evaluation', evaluation.id],
          ['Revision', String(evaluation.revision)],
          ['Scenarios', String(evaluation.config.scenarios.length)],
          [
            'Agents',
            evaluation.config.agents.trials
              .map((agent) => `${agent.harness} · ${agentModelLabel(agent)}`)
              .join('; '),
          ],
          ['Updated', evaluation.updated_at],
        ],
      });
    });
};

const registerEvaluationTrend = (
  evaluations: Command,
  { account, mode }: EvaluationCommandContext,
) => {
  evaluations
    .command('trend')
    .description('Compare the latest runs of one evaluation by scenario and agent')
    .requiredOption('--evaluation <id>', 'Evaluation ID')
    .option('--limit <number>', 'How many of the latest runs, from 1 to 30 (default: 10)')
    .option('--execution <id>', 'Show this run with its base run; use with --base-branch')
    .option('--base-branch <name>', 'Branch whose latest finished run is the base')
    .action(async (options: Parameters<typeof readTrend>[1]) => {
      const trend = await readTrend(account(), options);
      const malm = await accountOptionCommand(account());
      const latest = trend.executions.at(-1);
      printResult(trend, mode(), {
        title: latest ? 'Trend, oldest run first' : 'No ended runs',
        fields: trendFields(trend),
        next: latest
          ? `Run ${malm} execution results ${options.execution ?? latest.id} to read the ${options.execution ? 'run' : 'latest run'}.`
          : `Run ${malm} eval execute --evaluation ${options.evaluation} to run it.`,
      });
    });
};

export const registerEvaluationCommands = ({
  program,
  ...options
}: EvaluationCommandContext & { program: Command }) => {
  const evaluations = program
    .command('eval')
    .description('Configure, submit and inspect server evaluations');
  const executions = program
    .command('execution')
    .description('Watch, grade, review, retrieve and publish server executions');
  const context: EvaluationCommandContext = options;
  registerSavedExecutionActions(executions, context.account, context.mode);
  registerExecutionHistory(executions, context.account, context.mode);
  registerEvaluationReads(evaluations, context);
  registerEvaluationTrend(evaluations, context);
  registerEvaluationSetup(evaluations, context);
  registerEvaluationExecute(evaluations, context);
  registerExecutionCommands(executions, context);
};
