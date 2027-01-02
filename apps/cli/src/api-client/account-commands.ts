import type { Command } from 'commander';
import type { AccountOptions } from './connect.ts';
import {
  accountCommand,
  accountIdentityLine,
  accountOptionCommand,
  loginAccount,
  logoutAccount,
  saveAccount,
  whoAmI,
} from './account.ts';
import { CliError } from '../errors.ts';
import { printResult, recordWrite, type OutputMode } from '../presentation.ts';

/** The organization API key in the named environment variable, or a usage error. */
const environmentKey = (name: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
    throw new CliError({
      code: 'INVALID_ARGUMENTS',
      message: 'The environment variable name is invalid.',
      hint: 'Use a shell variable name such as MALM_API_KEY.',
      exitCode: 2,
    });
  }
  const configured = process.env[name];
  if (configured === undefined) {
    throw new CliError({
      code: 'INVALID_ARGUMENTS',
      message: `The ${name} environment variable is not set.`,
      hint: 'Export the variable with an organization API key, or choose another name with --api-key-env.',
      exitCode: 2,
    });
  }
  const key = configured.trim();
  if (!key) {
    throw new CliError({
      code: 'INVALID_ARGUMENTS',
      message: `The ${name} environment variable is empty.`,
      hint: 'Set it to an organization API key, or choose another name with --api-key-env.',
      exitCode: 2,
    });
  }
  return key;
};

const identityFields = (identity: Awaited<ReturnType<typeof whoAmI>>) => [
  ['Server', identity.origin] as const,
  ['Signed in as', accountIdentityLine(identity)] as const,
  ['Organization', identity.organization.name ?? identity.organization.id] as const,
];

/** A next step for the account just signed in or checked. */
const identityCommand = (
  identity: Awaited<ReturnType<typeof whoAmI>>,
  ...args: readonly string[]
) => accountCommand({ ...identity, identity }, ...args);

const browserLogin = async (options: AccountOptions, mode: () => OutputMode) => {
  const controller = new AbortController();
  const interrupt = () => {
    controller.abort();
  };
  process.once('SIGINT', interrupt);
  try {
    const identity = await loginAccount(
      options(),
      (url, code) => {
        process.stderr.write(`Open ${url} and enter code ${code}.\n`);
      },
      controller.signal,
    );
    // Every login names its server, whether or not it had to write there.
    recordWrite(identity.origin);
    printResult(identity, mode(), {
      title: 'Signed in to Malm',
      fields: identityFields(identity),
      next: `Run ${identityCommand(identity, 'eval', 'setup', '--init')} in an evaluation project.`,
    });
  } finally {
    process.removeListener('SIGINT', interrupt);
  }
};

const logoutTitle = (result: Awaited<ReturnType<typeof logoutAccount>>) => {
  if (!result.signed_out) {
    return 'No saved sign-in';
  }
  return result.server_revocation === 'revoked' ? 'Signed out' : 'Signed out locally';
};

export const registerAccountCommands = (
  program: Command,
  options: AccountOptions,
  mode: () => OutputMode,
) => {
  program
    .command('login')
    .description(
      'Sign in to the selected Malm API and choose an organization\n\nAfter a successful sign-in, later commands with the same MALM_HOME use this server until you sign in to another one or run malm logout; --api-origin and MALM_API_ORIGIN still take priority. The CLI uses the server’s built-in device grant. Open the displayed URL, enter the code and approve the sign-in for one organization. With --api-key-env, it reads an organization API key from that environment variable instead. A server without built-in login refuses the browser flow; use an API key. The CLI saves the verified organization and the sign-in in a file only this user can read under MALM_HOME, and renews a browser sign-in by itself. On the local server, login only checks the API key file malm server up saved; with --api-key-env and --api-origin it replaces that file.',
    )
    .option(
      '--api-key-env <name>',
      'Read the organization API key from this environment variable instead of the browser',
    )
    .action(async (raw: { apiKeyEnv?: string }) => {
      if (raw.apiKeyEnv === undefined) {
        await browserLogin(options, mode);
        return;
      }
      const identity = await saveAccount(options(), environmentKey(raw.apiKeyEnv), raw.apiKeyEnv);
      recordWrite(identity.origin);
      printResult(identity, mode(), {
        title: 'Signed in to Malm with an API key',
        fields: identityFields(identity),
        next: `Run ${identityCommand(identity, 'eval', 'setup', '--init')} in an evaluation project.`,
      });
    });
  program
    .command('logout')
    .description(
      'Revoke the selected sign-in and remove it from this machine\n\nA built-in sign-in is revoked with the server before the local profile is removed. If the server cannot be reached, the local profile is removed anyway and the result says the server session was not revoked. A saved API key is only removed from this machine; revoke it on the server with malm api-keys delete. A remote server is forgotten with its sign-in. On the local server, logout deletes the API key file; malm server up saves a new one.',
    )
    .action(async () => {
      // Read first: logout forgets which server this was.
      const login = await accountOptionCommand(options(), 'login');
      const result = await logoutAccount(options());
      printResult(result, mode(), {
        title: logoutTitle(result),
        next: `Run ${login} to sign in again.`,
        ...(result.server_revocation === undefined
          ? {}
          : {
              fields: [
                [
                  'Server session',
                  result.server_revocation === 'revoked'
                    ? 'Revoked'
                    : 'Not confirmed; saved sign-in removed locally',
                ] as const,
              ],
            }),
      });
    });
  program
    .command('whoami')
    .description('Verify the selected organization and name the server in use')
    .action(async () => {
      const identity = await whoAmI(options());
      printResult(identity, mode(), {
        title: 'Account',
        fields: identityFields(identity),
        next: `Run ${identityCommand(identity, 'eval', 'list')} to see this organization’s evaluations.`,
      });
    });
};
