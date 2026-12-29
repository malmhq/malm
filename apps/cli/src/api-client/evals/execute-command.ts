import { isSandboxProvider } from '@malm/contracts';
import type { Command } from 'commander';
import type { z } from 'zod';
import { CliError } from '../../errors.ts';
import { printResult, shellArgument } from '../../presentation.ts';
import { loadAccount } from '../account.ts';
import { listSandboxes } from '../sandboxes/client.ts';
import { listSecrets } from '../secrets/client.ts';
import { sandboxFactWarnings } from '../sandboxes/fact-warnings.ts';
import { planLoginInSandboxWarning } from '../sandboxes/plan-login-warning.ts';
import type { PlanAuth } from '@malm/eval-contracts';
import { agentModelLabel, planDisplayName } from '@malm/eval-contracts';
import { executionSummary } from './execution/access.ts';
import { detectGit } from './submission/github-git.ts';
import { executeEvaluation } from './submission/execute.ts';
import type { executeOptionsSchema } from './submission/submission.schema.ts';
import type { EvaluationCommandContext } from './command-context.ts';

type Preview = Exclude<Awaited<ReturnType<typeof executeEvaluation>>, { execution: unknown }>;

/**
 * The warnings this run needs: each sandbox fact that applies (key delivered, leftover sandbox,
 * provider default lifetime) and a plan login, which is always delivered. They are printed before the submit and repeated in the result's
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
    const { provider } = (await listSandboxes(await loadAccount(accountOptions))).selection;
    // A saved sandbox this version no longer offers has no facts; the server refuses the submit with the reason.
    if (!isSandboxProvider(provider)) {
      return [];
    }
    return [
      ...sandboxFactWarnings(provider, modelKey),
      planLoginInSandboxWarning(provider, plans),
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

/** A saved plan login the run uses that nothing has tried against its provider; makes no provider call. */
const unverifiedLoginWarnings = async (
  accountOptions: Parameters<typeof loadAccount>[0],
  plans: PlanAuth[],
): Promise<string[]> => {
  if (!plans.length) {
    return [];
  }
  const { items } = await listSecrets(await loadAccount(accountOptions));
  const names = plans.filter((plan) =>
    items.some(
      (item) =>
        item.use === 'plan' &&
        item.name === plan &&
        item.status === 'active' &&
        item.check_status === 'not_checked',
    ),
  );
  return names.length
    ? [
        `Plan login not verified (${names.join(', ')}): Malm has not tried it with the provider, so a bad one shows only when trials run.`,
      ]
    : [];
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
    ['Ready', 'Yes, no blockers found'],
    [
      'Not proven',
      'Live model access (a listed model can still be refused by your key or plan), provider balance, destination authorization and sandbox start',
    ],
    ...(result.models_not_checked.length
      ? [['Models', `Names not checked: ${result.models_not_checked.join(', ')}`] as const]
      : []),
  ] as const;

const previewFields = (result: Preview) => [
  ...previewLimitFields(result),
  ...previewModelFields(result),
  ...previewAccessFields(result),
  ...(result.analysis
    ? [
        [
          'Analysis',
          `One analysis starts when the report is ready, run by ${result.analysis.harness} ${agentModelLabel(result.analysis)}.`,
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
    'start_command' in result
      ? `Ready: ${String(result.trial_count ?? result.trials.length)} trial(s), no blockers. Start them with ${result.start_command}. This dry run did not prove live model access or that a sandbox starts.${result.models_not_checked.length ? ` Model names not checked: ${result.models_not_checked.join(', ')}.` : ''}`
      : `${result.next_action.argv.map(shellArgument).join(' ')}. Keep receipt: ${shellArgument(result.receipt_path)}`;
  return [next, ...warnings.map((warning) => `Warning: ${warning}`)].join('\n');
};

const executionTone = (warnings: string[]) =>
  warnings.length === 0 ? {} : { tone: 'warning' as const };

const resultFields = (
  result: Awaited<ReturnType<typeof executeEvaluation>>,
  evaluation: string,
) => [
  ['Evaluation', evaluation] as const,
  ...(result.build
    ? [
        [
          'Build',
          result.build.kind === 'mcp-url'
            ? result.build.url
            : result.build.kind === 'upload'
              ? `uploaded package ${result.build.version}`
              : `${result.build.kind} ${result.build.package} ${result.build.version}`,
        ] as const,
      ]
    : []),
  ...('execution' in result
    ? [
        ['Execution', result.execution.id] as const,
        ['Request', result.execution.work_request.request_id] as const,
      ]
    : previewFields(result)),
];

export const registerEvaluationExecute = (
  evaluations: Command,
  { account, mode }: EvaluationCommandContext,
) => {
  evaluations
    .command('execute')
    .description('Submit one durable server execution; does not wait or run locally')
    .addHelpText(
      'after',
      '\nModel key: add it once with `malm secrets add <provider> --use model --from-env <VARIABLE>`.',
    )
    .requiredOption('--evaluation <id>', 'Evaluation ID')
    .option('--dry-run', 'Preview the saved revision without creating an execution or receipt')
    .option(
      '--trial <id>',
      'Select this configured trial; repeat for more',
      (value: string, previous: string[]) => [...previous, value],
      [],
    )
    .option('--commit <sha>', 'Commit this run is for; detected in GitHub Actions')
    .option('--branch <name>', 'Branch this run is for; detected in GitHub Actions')
    .option(
      '--package <spec>',
      'Test this published build in this run only: npm:<name>@<version> or pypi:<name>==<version>',
    )
    .option(
      '--package-file <path>',
      'Upload a packed npm package (.tgz) or Python wheel (.whl) and test it in this run only',
    )
    .option('--mcp-url <url>', 'Test the remote MCP server at this address in this run only')
    .option('--receipt <file>', 'New private submission receipt destination')
    .option('--resume <file>', 'Reuse this saved request after an uncertain response')
    .action(async (query: z.input<typeof executeOptionsSchema>) => {
      // A resume keeps the saved request, and a dry run records nothing.
      const detected =
        query.resume || query.dryRun
          ? { git: {}, warnings: [] }
          : await detectGit(query, process.env);
      let warnings: string[] = [];
      const warn = (added: string[]) => {
        warnings = [...warnings, ...added];
        for (const warning of added) {
          process.stderr.write(`Warning: ${warning}\n`);
        }
      };
      warn(detected.warnings);
      // The run names the plan login it carries before the preview or the submit,
      // so its warning reaches the user before any trial can start.
      const result = await executeEvaluation(
        account(),
        { ...query, ...detected.git },
        {
          onWarnings: async (plans, modelKey) => {
            warn(await sandboxWarnings(account(), plans, modelKey));
            if (query.dryRun) {
              warn(await unverifiedLoginWarnings(account(), plans));
            }
          },
        },
      );
      printResult(
        'execution' in result
          ? { ...result, execution: executionSummary(result.execution) }
          : result,
        mode(),
        {
          title: 'execution' in result ? 'Execution accepted' : 'Execution preview',
          fields: resultFields(result, query.evaluation),
          next: nextStep(result, warnings),
          ...executionTone(warnings),
        },
      );
    });
};
