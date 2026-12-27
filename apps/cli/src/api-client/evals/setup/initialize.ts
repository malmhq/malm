import { open, realpath } from 'node:fs/promises';
import { pathExists } from '../../../files.ts';
import { constants } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { CliError } from '../../../errors.ts';
import { evaluationSetupConfigSchema } from '@malm/eval-contracts';
import {
  cliStarter,
  evaluationStarter,
  mcpStdioStarter,
  pluginStarter,
  starterChoices,
} from './starter.ts';
import type { z } from 'zod';
import { accountOptionsSchema } from '../../account.schema.ts';
import { accountGuidance, accountOptionArguments, whoAmI } from '../../account.ts';
import { shellArgument } from '../../../presentation.ts';
import { repairSkills } from '../../management/lifecycle.ts';
import { errorCode } from '@malm/os-compat';
import { optionalLocalJson } from '../../files/local.ts';
import { evalLockPath, evalPendingPath } from './lock.ts';
import { evalLockSchema, setupOperationSchema } from './setup.schema.ts';

const starterAgent = evaluationStarter.agents.trials[0];

type StarterOptions = {
  interface?: 'cli' | 'mcp-http' | 'mcp-stdio' | 'plugin' | undefined;
  source?: string | undefined;
  command?: string | undefined;
  url?: string | undefined;
};

const invalidStarter = (message: string, hint: string) =>
  new CliError({ code: 'SETUP_OPTIONS_INVALID', message, hint });

/** The npm package the cli, mcp-stdio and plugin starters install. */
const npmPackage = ({ interface: kind = 'mcp-http', source, url }: StarterOptions) => {
  const match = /^npm:(.+)@([^@]+)$/u.exec(source ?? '');
  if (!match || url) {
    throw invalidStarter(
      `--interface ${kind} needs --source npm:<package>@<exact-version> and takes no --url.`,
      `Repeat with, for example, --interface ${kind} --source npm:semver@7.8.6.`,
    );
  }
  return { package: match[1] ?? '', version: match[2] ?? '' };
};

const remoteStarter = ({ source, command, url }: StarterOptions) => {
  if (source || command) {
    throw invalidStarter(
      '--source and --command need --interface cli, mcp-stdio or plugin; --interface mcp-http takes only --url.',
      'Use --interface cli --source npm:<package>@<version>, or --interface mcp-http --url https://<server>/mcp.',
    );
  }
  return url
    ? { ...evaluationStarter, interface: { ...evaluationStarter.interface, url } }
    : evaluationStarter;
};

/** The starter for the chosen interface; no options keeps the MCP placeholder. */
const chooseStarter = (options: StarterOptions) => {
  const { interface: kind = 'mcp-http', command } = options;
  if (kind === 'cli') {
    return cliStarter(npmPackage(options), command);
  }
  if (kind === 'mcp-stdio') {
    return mcpStdioStarter(npmPackage(options), command);
  }
  if (kind === 'plugin') {
    if (command) {
      throw invalidStarter(
        '--interface plugin takes no --command.',
        'Repeat with only --interface plugin --source npm:<package>@<version>.',
      );
    }
    return pluginStarter(npmPackage(options));
  }
  return remoteStarter(options);
};

const assertProjectDirectory = async () => {
  if ((await realpath(process.cwd())) === (await realpath(homedir()))) {
    throw new CliError({
      code: 'SKILL_PROJECT_REQUIRED',
      message: 'Initialize an evaluation in a project directory, rather than your home directory.',
      hint: 'Choose or create a project directory, then repeat setup --init.',
    });
  }
};

const draftLocation = async (selected: string) => {
  const destination = resolve(selected);
  const directory = await realpath(dirname(destination)).catch(() => {
    throw new CliError({
      code: 'SETUP_DIRECTORY_UNAVAILABLE',
      message: 'The configuration directory does not exist or cannot be read.',
      hint: 'Create the project directory or select an existing directory with --config.',
      details: { config_path: destination },
    });
  });
  return { directory, path: join(directory, basename(destination)) };
};

// A lock entry or unfinished operation for THIS configuration forbids a replacement
// draft. Sibling configurations in the same directory are independent.
const setupRetained = async (directory: string, path: string) => {
  const configName = basename(path);
  const pendingPath = evalPendingPath(directory, configName);
  const lockPath = evalLockPath(directory);
  if (await pathExists(pendingPath)) {
    const pending = await optionalLocalJson(pendingPath, setupOperationSchema).catch(() => null);
    if (pending === null || pending.config_path === path) {
      return true;
    }
  }
  if (!(await pathExists(lockPath))) {
    return false;
  }
  const lock = await optionalLocalJson(lockPath, evalLockSchema).catch(() => null);
  return lock === null || lock.entries.some((entry) => entry.config === configName);
};

const writeDraft = async (path: string, starter: unknown) => {
  try {
    const file = await open(
      path,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await file.writeFile(`${JSON.stringify(starter, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') {
      throw error;
    }
    throw new CliError({
      code: 'DRAFT_EXISTS',
      message: 'The selected configuration already exists; it was not overwritten.',
      hint: 'Review that file and run setup without --init, or select a new --config path.',
      details: { config_path: path },
    });
  }
};

const installSkills = async (
  packageRoot: string,
  path: string,
  setup: { argv: string[]; cwd: string },
) => {
  try {
    return await repairSkills(process.cwd(), packageRoot);
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error;
    }
    throw new CliError(
      {
        code: error.code,
        message: error.message,
        hint: `The draft was created at ${path}. Resolve the Skill installation issue, then run setup without --init. ${error.hint}`,
        details: {
          ...error.details,
          config_path: path,
          draft_created: true,
          next_action: setup,
        },
      },
      'external',
    );
  }
};

const replaceNote = {
  cli: 'Replace the placeholder company and product, then write the task and requirements for your CLI.',
  'mcp-http':
    'Replace the placeholder company, MCP server and tool names with your own supported target, then review the task and requirements.',
  'mcp-stdio':
    'Replace the placeholder company and tool name, then review the task and requirements for your MCP server.',
  plugin:
    'Replace the placeholder company and tool name, then write the task and requirements for your plugin.',
};

const placeholderNote = ({ interface: target }: ReturnType<typeof chooseStarter>) => {
  if (target.kind !== 'mcp-http') {
    return '';
  }
  return target.url === evaluationStarter.interface.url
    ? ' The MCP URL and tool name are placeholders to replace.'
    : ' The MCP tool name is a placeholder to replace.';
};

// The login is saved on one server, so the command names the server this setup names.
const reviewNotes = (starter: ReturnType<typeof chooseStarter>, malmArgv: readonly string[]) => [
  replaceNote[starter.interface.kind],
  `The starter runs Claude Code with ${starterAgent.model} on a Claude plan: save the login with ${[...malmArgv, 'ai-providers', 'add', 'claude-plan'].map(shellArgument).join(' ')}, or set auth to api-key.${placeholderNote(starter)}`,
  'Initialization makes no model calls. Executing the evaluation may incur provider charges.',
];

/** Whether this CLI is already signed in; then `--init` says nothing about signing in. */
const isSignedIn = (options: z.input<typeof accountOptionsSchema>) =>
  whoAmI(accountOptionsSchema.parse(options)).then(
    () => true,
    (error: unknown) => {
      if (error instanceof CliError) {
        return false;
      }
      throw error;
    },
  );

/** Guidance and next step for a CLI that may still need to sign in. */
const accessFor = async (options: z.input<typeof accountOptionsSchema>) => {
  if (await isSignedIn(options)) {
    return { server_access: 'signed_in', account_setup: null, next_action: null };
  }
  const access = await accountGuidance(options);
  return {
    server_access: 'not_checked',
    account_setup: access,
    // With no server chosen, whoami would only fail ORIGIN_REQUIRED; account_setup says how to start one.
    next_action: access.verification_action.argv.includes('--api-origin')
      ? access.verification_action
      : null,
  };
};

export const initializeEvaluation = async (
  packageRoot: string,
  selected = 'eval.json',
  options: z.input<typeof accountOptionsSchema> & StarterOptions = {},
) => {
  const starter = chooseStarter(options);
  const checked = evaluationSetupConfigSchema.safeParse(starter);
  if (!checked.success) {
    throw invalidStarter(
      `The starter is not a valid evaluation: ${checked.error.issues.map((issue) => issue.message).join('; ')}`,
      'Correct --source, --command or --url and repeat setup --init.',
    );
  }
  const malmArgv = ['malm', ...(await accountOptionArguments(options))];
  const setup = {
    argv: [...malmArgv, 'eval', 'setup', '--config', resolve(selected)],
    cwd: process.cwd(),
  };
  await assertProjectDirectory();
  const { directory, path } = await draftLocation(selected);
  if (await setupRetained(directory, path)) {
    throw new CliError({
      code: 'DRAFT_RECEIPT_EXISTS',
      message: 'This configuration already has a setup lock entry or an unfinished setup.',
      hint: 'Preserve the lock entry and recover the original configuration, or choose a different --config path for a new draft.',
      details: { config_path: path },
    });
  }
  await writeDraft(path, starter);
  const lifecycle = await installSkills(packageRoot, path, setup);
  return {
    status: 'draft_created',
    config_path: path,
    skills: lifecycle.skills,
    ...(await accessFor(options)),
    uploaded: false,
    execution_submitted: false,
    review: [
      ...reviewNotes(starter, malmArgv),
      ...(options.interface || options.url
        ? []
        : [
            `This is the remote MCP server starter. For another product, delete the file and repeat setup --init with ${starterChoices}.`,
          ]),
    ],
    setup_action: { ...setup, argv: [...setup.argv.slice(0, -1), path] },
  };
};
