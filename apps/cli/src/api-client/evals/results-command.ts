import type { Command } from 'commander';
import type { z } from 'zod';
import { printResult, shellArgument } from '../../presentation.ts';
import { failureCauseText } from './execution/status.ts';
import { ApiHttpError } from '../client.ts';
import { readResultsDocument } from './execution/visibility.ts';
import { readResults, resultDeadline } from './results/results.ts';
import { resultOptionsSchema } from './results/results.schema.ts';
import type { EvaluationCommandContext } from './command-context.ts';

type ResultData = Awaited<ReturnType<typeof readResults>>['data'];
type ResultAnalysis = Awaited<ReturnType<typeof readResults>>['analysis'];

const failureFields = (data: ResultData) => {
  const trialFailures = 'trial_failures' in data ? data.trial_failures : undefined;
  const preparationFailure = 'preparation_failure' in data ? data.preparation_failure : undefined;
  return [
    ...(preparationFailure
      ? [['Preparation failed', failureCauseText(preparationFailure)] as const]
      : []),
    ...(trialFailures ?? []).map(
      (failure) =>
        [
          `Trial ${failure.trial_id} / ${String(failure.attempt)}`,
          `${failure.code}: ${failure.message} Next: ${failure.next}`,
        ] as const,
    ),
  ];
};

const sourceFields = (data: ResultData) =>
  data.result_source
    ? [
        [
          'Evidence',
          data.result_source.current ? 'Current grading result' : 'Previous verified result',
        ] as const,
        ['Source request', data.result_source.request_id] as const,
        [
          'Report revision',
          data.result_source.report_revision ?? 'No fresh grading report',
        ] as const,
      ]
    : [];

const observationFields = (data: ResultData) => {
  const observation = 'observation' in data ? data.observation : undefined;
  return [
    ['Evidence capture', observation?.capture ?? 'Unverified'] as const,
    ['Resource release', observation?.release ?? 'Unverified'] as const,
  ];
};

const analysisFields = (analysis: ResultAnalysis) =>
  analysis
    ? [
        ['Analysis', `${analysis.state} · ${analysis.id}`] as const,
        ...(analysis.error ? [['Analysis error', analysis.error] as const] : []),
        ...(analysis.view_url
          ? [
              [
                'Analysis report',
                analysis.report_current === false
                  ? `${analysis.view_url} (from an earlier report; not current evidence)`
                  : analysis.view_url,
              ] as const,
            ]
          : []),
        ...(analysis.report_error
          ? [['Analysis report unavailable', analysis.report_error] as const]
          : []),
      ]
    : [];

export const registerExecutionResults = (
  executions: Command,
  { account, mode }: EvaluationCommandContext,
) => {
  executions
    .command('results')
    .description('Read verified grades; completed execution alone is not a passing result')
    .argument('<execution-id>', 'Execution ID')
    .option('--check', 'CI verdict: 0 passed, 2 failed checks, 3 incomplete or failed execution')
    .option('--timeout <seconds>', 'Optional whole-read deadline in seconds')
    .action(async (execution: string, query: z.input<typeof resultOptionsSchema>) => {
      // One deadline bounds both reads; invalid options fail in readResults.
      const parsed = resultOptionsSchema.safeParse({ ...query, execution });
      const deadline = resultDeadline(parsed.success ? parsed.data.timeout : undefined, undefined);
      const result = await readResults(account(), { ...query, execution }, { signal: deadline });
      // The document is optional evidence: any API error keeps the verdict readable and says why.
      const document = await readResultsDocument(account(), execution, deadline).catch(
        (error: unknown) => {
          if (error instanceof ApiHttpError) {
            return error.code;
          }
          throw error;
        },
      );
      printResult({ ...result.data, analysis: result.analysis, results: document }, mode(), {
        title: result.data.message ?? 'Verified execution results',
        next: result.data.next_action
          ? result.data.next_action.argv.map(shellArgument).join(' ')
          : `Run malm execution download --evaluation ${result.data.evaluation_id} --execution ${execution} --output <new-directory> to save the evidence and the analysis report.`,
        fields: [
          ['Status', result.data.status],
          ['Verdict', result.data.verdict],
          [
            'Results document',
            typeof document === 'string'
              ? `Not available (${document})`
              : `${String(document.execution.summary.passed)} passed of ${String(document.execution.summary.total)}`,
          ],
          ...failureFields(result.data),
          ...sourceFields(result.data),
          ...observationFields(result.data),
          ...analysisFields(result.analysis),
        ],
      });
      process.exitCode = result.exitCode;
    });
};
