import { readFile } from 'node:fs/promises';
import type { Command } from 'commander';
import type { z } from 'zod';
import { aiProviderListSchema } from '@malm/eval-contracts';
import type { accountOptionsSchema } from '../account.schema.ts';
import { inspectSkills } from './lifecycle.ts';
import {
  absentAccountSkills,
  skillsAutoInstallOff,
  skillsAutoInstallOffNotice,
} from '../../skills/skill-lifecycle.ts';
import { managementOptionsSchema } from './lifecycle.schema.ts';
import { printResult, shellArgument, type OutputMode } from '../../presentation.ts';
import { hasStarterPlaceholders } from '../evals/setup/starter.ts';
import { loadAccount, whoAmI } from '../account.ts';
import { requestApiJson } from '../client.ts';
import { CliError } from '../../errors.ts';
import { readServerState } from '../../server/state.ts';
import { impliedServerOrigin, readyLocalServerOrigin } from '../origin.ts';

const command = (argv: string[]) => argv.map(shellArgument).join(' ');

/** Keep equal to `engines.node` in apps/cli/package.json. */
const minimumNode = [22, 14] as const;

/** Whether this CLI can reach the selected server signed in; a failure keeps its code, hint and next_action. */
const signInStatus = async (account: z.infer<typeof accountOptionsSchema>) => {
  try {
    const { profile, origin, organization } = await whoAmI(account);
    return { status: 'signed_in' as const, profile, origin, organization };
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error;
    }
    return {
      status: 'failed' as const,
      code: error.code,
      hint: error.hint,
      next_action: error.details?.['next_action'] ?? null,
    };
  }
};

const runtimeStatus = () => {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  const [needMajor, needMinor] = minimumNode;
  return {
    node: process.versions.node,
    required: `>=${minimumNode.join('.')}`,
    supported: major > needMajor || (major === needMajor && minor >= needMinor),
  };
};

/**
 * A signed-in CLI gets no sign-in guidance, and the local inspection's "verify access with
 * whoami" becomes the setup it was waiting for.
 */
const signedInView = (
  local: Awaited<ReturnType<typeof inspectSkills>>,
  api_access: Awaited<ReturnType<typeof signInStatus>>,
) => {
  if (api_access.status !== 'signed_in') {
    return { ...local, api_access };
  }
  const signedIn = { ...local, api_access, account_setup: null };
  return local.next_action?.argv.at(-1) === 'whoami'
    ? {
        ...signedIn,
        next: 'Review the configuration and inputs before synchronization or preview. Status has not checked input bytes or the cloud revision.',
        next_action: local.setup_action,
        setup_action: null,
      }
    : signedIn;
};

const upStep = (cwd: string) => ({
  next: 'No Malm server is set up. Run malm server up: it starts the local server and signs this CLI in. It saves an admin password file: never open or print it, and tell the person where it is.',
  next_action: { argv: ['malm', 'server', 'up'], cwd },
});

/** Whether the server holds a plan login or model key that still works. */
const hasModelLogin = async (account: z.infer<typeof accountOptionsSchema>) => {
  const { origin, key, identity } = await loadAccount(account);
  const { items } = await requestApiJson(
    { origin, key, path: `/v1/orgs/${identity.organization.id}/ai-providers` },
    aiProviderListSchema,
  );
  return items.some((provider) => provider.state === 'connected');
};

/** The model login a Compose server still needs; `then` is what follows once it is saved. */
const modelStep = (then: string[] | undefined, cwd: string) => ({
  next: `Signed in, but no plan login or model key is saved. For a plan, run malm ai-providers add <plan>. For an API key, run malm secrets add <provider> --use model --from-env <VARIABLE> yourself if that variable is already set in your environment; otherwise give the person this exact command for their own terminal and wait. Never read or print the key.${then ? ` Then continue with ${command(then)}.` : ''}`,
  next_action: {
    argv: ['malm', 'secrets', 'add', '<provider>', '--use', 'model', '--from-env', '<VARIABLE>'],
    cwd,
  },
});

/**
 * False when an explicit origin or the last login names a server this CLI did not start.
 * An unusable local record is reported by the local inspection.
 */
const usesLocalServer = async (account: z.infer<typeof accountOptionsSchema>) => {
  if ((account.apiOrigin ?? process.env['MALM_API_ORIGIN']) !== undefined) {
    return false;
  }
  const implied = await impliedServerOrigin(account.profile).catch(() => undefined);
  return implied?.implied !== 'login';
};

/** Only the local server is asked for a model login: its person has nobody else to add one. */
const needsModelLogin = async (
  state: Awaited<ReturnType<typeof readServerState>>,
  origin: string,
  account: z.infer<typeof accountOptionsSchema>,
) =>
  state?.runtime === 'compose' &&
  (await readyLocalServerOrigin()) === origin &&
  !(await hasModelLogin(account));

/**
 * Before any evaluation step, the local server comes first: `malm server up` starts it and
 * signs the CLI in, then a model login is saved.
 */
const serverStep = async (
  { api_access, next_action }: ReturnType<typeof signedInView>,
  account: z.infer<typeof accountOptionsSchema>,
) => {
  if (!(await usesLocalServer(account))) {
    return null;
  }
  const state = await readServerState();
  if (api_access.status === 'failed') {
    return state === undefined ? upStep(process.cwd()) : null;
  }
  return (await needsModelLogin(state, api_access.origin, account))
    ? modelStep(next_action?.argv, process.cwd())
    : null;
};

type StatusResult = Omit<Awaited<ReturnType<typeof inspectSkills>>, 'api_access'> & {
  api_access: Awaited<ReturnType<typeof signInStatus>>;
  runtime: ReturnType<typeof runtimeStatus>;
  starter_placeholders: boolean;
  account_skills?: string;
};
type Field = [string, string];

const configurationErrorFields = ({ configuration }: StatusResult): Field[] =>
  configuration.error_code && configuration.status === 'invalid'
    ? [
        ['Config error', configuration.error_code],
        [
          'Validation',
          JSON.stringify(
            configuration.validation?.details?.['fields'] ?? configuration.validation?.message,
          ),
        ],
      ]
    : [];

const starterFields = ({ starter_placeholders: starter }: StatusResult): Field[] =>
  starter ? [['Starter', 'eval.json still has placeholders']] : [];

const accountSkills = async (packageRoot: string) => {
  if (!skillsAutoInstallOff()) {
    return {};
  }
  const { folders, links } = await absentAccountSkills(packageRoot);
  return folders.length || links.length
    ? { account_skills: `Not installed: ${skillsAutoInstallOffNotice}` }
    : {};
};

const accountSkillsFields = ({ account_skills: notice }: StatusResult): Field[] =>
  notice ? [['Account Skills', notice]] : [];

const lastSyncText = (result: StatusResult) => {
  const last = result.last_synchronization;
  if (last) {
    return `Revision ${String(last.revision)}; ${last.matches_local_configuration ? 'configuration matches' : 'configuration changed'}; cloud not rechecked`;
  }
  return result.receipt_error ? 'Receipt unavailable' : 'No local receipt';
};

const pendingFields = ({ pending_synchronization: pending }: StatusResult): Field[] =>
  pending ? [['Pending setup', pending.evaluation_id ?? 'Creation outcome uncertain']] : [];

const statusFields = (result: StatusResult): Field[] => [
  ['Skills', result.skills.status],
  ...accountSkillsFields(result),
  ['Configuration', `${result.configuration.status}: ${result.configuration.path}`],
  ...configurationErrorFields(result),
  ...starterFields(result),
  ['Last sync', lastSyncText(result)],
  ...pendingFields(result),
  [
    'Sign-in',
    result.api_access.status === 'signed_in'
      ? `${result.api_access.organization.name ?? result.api_access.organization.id} on ${result.api_access.origin}`
      : `${result.api_access.code}: ${result.api_access.hint}`,
  ],
  [
    'Node.js',
    `${result.runtime.node}${result.runtime.supported ? '' : ` (unsupported; install Node.js ${result.runtime.required})`}`,
  ],
  ['Input bytes', 'Not rechecked'],
  ['Execution', 'Not checked'],
];

const statusNext = (result: StatusResult) => {
  const setup =
    result.account_setup &&
    result.configuration.status === 'valid' &&
    !result.pending_synchronization
      ? `\n${result.account_setup.instructions}`
      : '';
  const next = result.next_action ? `\nNext: ${command(result.next_action.argv)}.` : '';
  const after = result.setup_action
    ? `\nAfter access is verified: ${command(result.setup_action.argv)}.`
    : '';
  const starter = result.starter_placeholders
    ? '\neval.json still has the starter placeholders (the "Replace this prompt" text, your-tool): replace them with your own task and tool using the malm-design-eval Skill.'
    : '';
  return `${result.next}${starter}${setup}${next}${after}`;
};

export const registerStatusCommand = (
  program: Command,
  {
    options,
    mode,
    packageRoot,
  }: {
    options: () => z.infer<typeof accountOptionsSchema>;
    mode: () => OutputMode;
    packageRoot: string;
  },
) => {
  program
    .command('status')
    .description(
      'Inspect local Skills, configuration, last synchronization, sign-in and the Node.js runtime\n\nThe sign-in check asks the selected server who this CLI is; nothing else is checked on the server.',
    )
    .option(
      '--config <file>',
      'Configuration relative to the project directory (default: eval.json)',
    )
    .option('--project-dir <directory>', 'Project directory to inspect')
    .action(async (raw: z.input<typeof managementOptionsSchema>) => {
      const query = managementOptionsSchema.parse(raw);
      const local = await inspectSkills(query.projectDir ?? process.cwd(), packageRoot, {
        config: query.config,
        account: {
          ...options(),
          profile:
            program.getOptionValueSource('profile') === 'default' ? undefined : options().profile,
          allowLoopbackHttp: options().allowLoopbackHttp || undefined,
        },
      });
      const api_access = await signInStatus(options());
      const view = signedInView(local, api_access);
      const step = local.pending_synchronization ? null : await serverStep(view, options());
      const result = {
        ...view,
        ...step,
        ...(step && { setup_action: null, account_setup: null }),
        runtime: runtimeStatus(),
        ...(await accountSkills(packageRoot)),
        starter_placeholders:
          local.configuration.status === 'valid' &&
          hasStarterPlaceholders(await readFile(local.configuration.path, 'utf8')),
      };
      printResult(result, mode(), {
        title: 'Local evaluation status',
        fields: statusFields(result),
        next: statusNext(result),
      });
    });
};
