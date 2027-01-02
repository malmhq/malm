import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Command } from 'commander';
import type { z } from 'zod';
import { CliError } from '../../errors.ts';
import { accountOptionCommand, typedCommand } from '../account.ts';
import { printProgress, printResult, shellArgument, type OutputMode } from '../../presentation.ts';
import { setupAfterSkillRepair, skillsInstalledNotice } from '../management/lifecycle.ts';
import { initializeEvaluation } from './setup/initialize.ts';
import { setupEvaluation } from './setup/setup.ts';
import type { Skipped } from './setup/plugin-folder.ts';
import type { ReferenceUse } from './setup/references.ts';
import { printable } from './setup/files.ts';
import { setupOptionsSchema } from './setup/setup.schema.ts';
import type { EvaluationCommandContext } from './command-context.ts';

const evalJsonReference = 'https://docs.malmhq.com/reference/eval-json.md';

const printInitializedDraft = (
  draft: Awaited<ReturnType<typeof initializeEvaluation>>,
  mode: OutputMode,
) => {
  printProgress(mode, skillsInstalledNotice);
  printResult(draft, mode, {
    title: 'Local evaluation draft created',
    fields: [
      ['Configuration', draft.config_path],
      ['Server access', draft.account_setup ? 'Not checked' : 'Signed in'],
      ['Execution', 'Not submitted'],
    ],
    next: [
      ...draft.review,
      ...(draft.account_setup ? [draft.account_setup.instructions] : []),
      ...(draft.next_action
        ? [`Verify access: ${draft.next_action.argv.map(shellArgument).join(' ')}.`]
        : []),
      existsSync(join(dirname(draft.config_path), 'eval-cases.md'))
        ? `Next: finish eval.json from eval-cases.md (reference: ${evalJsonReference}).`
        : `Next: ask your agent to use the malm-design-eval Skill to design the scenarios and finish eval.json (reference: ${evalJsonReference}).`,
      `${draft.account_setup ? 'After access is verified and eval.json is finished' : 'Once eval.json is finished'}: ${draft.setup_action.argv.map(shellArgument).join(' ')}.`,
    ].join('\n'),
  });
};

/** Shows a person what leaves the machine; `skipped` and `references` also go into the result. */
const fileReportFor = (mode: OutputMode) => {
  const skipped: Skipped[] = [];
  const references: ReferenceUse[] = [];
  return {
    skipped,
    references,
    interactive: mode === 'human',
    list: (paths: string[], left: Skipped[], used: ReferenceUse[]) => {
      skipped.splice(0, skipped.length, ...left);
      references.splice(0, references.length, ...used);
      const lines = [
        ...(paths.length ? ['Files to upload:', ...paths] : []),
        ...(used.length ? ['Values read from files, sent to the server:'] : []),
        ...used.map(({ path, pointer, field }) =>
          printable(`${pointer === undefined ? path : `${path}#${pointer}`} (${field})`),
        ),
        ...(left.length ? ['Skipped, not uploaded:'] : []),
        ...left.map((item) => `${item.path} (${item.reason})`),
      ];
      if (lines.length) {
        printProgress(mode, lines.join('\n'));
      }
    },
  };
};

const synchronize = async (
  query: z.input<typeof setupOptionsSchema>,
  { account, mode, packageRoot }: EvaluationCommandContext,
) => {
  const report = fileReportFor(mode());
  const result = await setupAfterSkillRepair(packageRoot, resolve(query.config ?? 'eval.json'), {
    operation: () => setupEvaluation(account(), query, report),
    account: account(),
  });
  const malm = await accountOptionCommand(account());
  printProgress(mode(), skillsInstalledNotice);
  printResult({ ...result, references: report.references, skipped: report.skipped }, mode(), {
    title: 'Configuration and inputs synchronized',
    fields: [
      ['Evaluation', result.evaluation_id],
      ['Revision', String(result.revision)],
      ['Inputs', String(result.files.length)],
      ...(result.secret_requirements
        ? [
            [
              'Secrets',
              result.secret_requirements
                .map((item) => `${item.name}: ${item.check_status}`)
                .join('; '),
            ] as const,
          ]
        : []),
    ],
    next: `${result.starter_placeholders ? 'eval.json still has the starter placeholders (the "Replace this prompt" text, your-tool). Replace them with your own task and tool, then run ${malm} eval setup again.\n' : ''}Preview with ${malm} eval execute --evaluation ${result.evaluation_id} --dry-run. Live model access and capacity are not verified by setup.`,
  });
};

export const registerEvaluationSetup = (
  evaluations: Command,
  context: EvaluationCommandContext,
) => {
  evaluations
    .command('setup')
    .description('Create a local starter or synchronize reviewed configuration and explicit inputs')
    .addHelpText('after', ({ command }) => {
      const malm = typedCommand(command);
      return [
        '',
        'Check eval.json offline, with no sign-in: malm format --check ./eval.json',
        `Preview a saved evaluation: ${malm} eval execute --evaluation <id> --dry-run`,
        `Model key: add it once with \`${malm} secrets add <provider> --use model --from-env <VARIABLE>\`.`,
      ].join('\n');
    })
    .option(
      '--init',
      'Create an offline starter template and project Skills; never overwrite or upload',
    )
    .option(
      '--interface <kind>',
      'With --init: starter interface, cli, mcp-http, mcp-stdio or plugin (default mcp-http)',
    )
    .option(
      '--source <source>',
      'With --init --interface cli, mcp-stdio or plugin (required): npm:<package>@<exact-version>',
    )
    .option(
      '--command <name>',
      'With --init --interface cli or mcp-stdio: the executable the package installs (default: package name)',
    )
    .option('--url <url>', 'With --init --interface mcp-http: the remote MCP server URL')
    .option(
      '--config <file>',
      'Configuration file (default: ./eval.json); its name is authoritative',
    )
    .option(
      '--input <path>',
      'Input-relative file, folder or glob to upload; repeat for more',
      (value: string, previous: string[]) => [...previous, value],
      [],
    )
    .option(
      '--input-manifest <file>',
      'JSON file with {files: [...]} of files, folders or globs relative to eval.json; its own path is relative to cwd',
    )
    .option(
      '--refresh-secrets',
      'Explicitly bind the draft to current versions of its named secrets',
    )
    .option('--evaluation <id>', 'Update this server evaluation or recover an uncertain creation')
    .option('--resume', 'Resume the original unfinished setup with unchanged inputs')
    .action(async (query: z.input<typeof setupOptionsSchema>) => {
      const parsed = setupOptionsSchema.safeParse(query);
      if (!parsed.success) {
        throw new CliError({
          code: 'SETUP_OPTIONS_INVALID',
          message: parsed.error.issues.map((issue) => issue.message).join(' '),
          hint: 'Run malm eval setup --help and choose initialization or synchronization.',
        });
      }
      const options = parsed.data;
      if (options.init) {
        const draft = await initializeEvaluation(context.packageRoot, options.config, {
          ...context.account(),
          interface: options.interface,
          source: options.source,
          command: options.command,
          url: options.url,
        });
        printInitializedDraft(draft, context.mode());
        return;
      }
      await synchronize(query, context);
    });
};
