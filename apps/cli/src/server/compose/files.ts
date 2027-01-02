import { chmod, copyFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { errorCode } from '@malm/os-compat';
import { privateCredentialsFolder } from '../../credentials/lock.ts';
import { writeFileAtomic } from '../../files.ts';
import { CliError } from '../../errors.ts';
import { redactToolOutput, serverError } from '../failures.ts';
import { createSecretKeyFile, parseSecretKeyFile } from '../secret-keys.ts';
import type { ComposeEnv } from './compose.schema.ts';
import {
  composeDatabaseRolesFile,
  composeFile,
  composePostgresInitDirectory,
  composeSecretKeysFile,
} from './project.ts';
import { writeComposeEnv } from './settings.ts';

const readText = async (path: string): Promise<string | undefined> => {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

const lostKeyFile = (path: string) =>
  serverError(
    'SECRET_KEYS_MISSING',
    `The local server already exists, but its encryption key file at ${path} is gone.`,
    `Restore it from a copy. A new key would make every stored secret unreadable, so this command will not create one over an existing server. If nothing stored matters, run malm server down (it deletes the database and object store) and then malm server up.`,
  );

const unreadableKeyFile = (path: string) =>
  serverError(
    'SECRET_KEYS_INVALID',
    `The secret key file at ${path} is not one the API can read.`,
    'Restore the file from a copy. A new key would make every stored secret unreadable, so this command will not replace it. If nothing stored matters, run malm server down (it deletes the database and object store) and then malm server up.',
  );

/**
 * Keep the key file the API encrypts stored secrets with. A file the API would
 * reject, or one that went missing from an existing install, is refused rather
 * than replaced: a new key makes every stored secret unreadable.
 */
export const prepareSecretKeys = async (options: { firstInstall: boolean }): Promise<void> => {
  const path = composeSecretKeysFile();
  const existing = await readText(path);
  if (existing === undefined) {
    if (!options.firstInstall) {
      throw lostKeyFile(path);
    }
    await writeFileAtomic(path, `${JSON.stringify(createSecretKeyFile())}\n`, 0o600);
    return;
  }
  if (parseSecretKeyFile(existing) === undefined) {
    throw unreadableKeyFile(path);
  }
};

const templateFiles = (template: string): ReadonlyArray<readonly [string, string]> => [
  [join(template, 'compose.yaml'), composeFile()],
  [join(template, 'database-roles.sql'), composeDatabaseRolesFile()],
  [
    join(template, 'postgres-init/010-runtime-role.sh'),
    join(composePostgresInitDirectory(), '010-runtime-role.sh'),
  ],
];

const copyTemplate = async (template: string): Promise<void> => {
  for (const [source, destination] of templateFiles(template)) {
    try {
      await copyFile(source, destination);
      // Postgres reads its init scripts as its own user; they hold no secret.
      await chmod(destination, 0o644);
    } catch (error) {
      const detail = error instanceof Error ? redactToolOutput(error.message) : '';
      throw new CliError({
        code: 'COMPOSE_TEMPLATE_MISSING',
        message: `The local server's compose file ${source} could not be copied into place.`,
        hint: 'Reinstall the CLI (npm install -g @malmhq/malm), or run the command from a Malm source checkout, then retry.',
        details: detail ? { detail } : {},
      });
    }
  }
};

const loopbackPort = '127.0.0.1:${MALM_PORT}:3100';

/**
 * Loopback stays published for the CLI and health checks. 0.0.0.0 includes it,
 * and a second binding of the same port would clash, so it replaces the line.
 */
const publishOn = async (address: string): Promise<void> => {
  const binding = `${address}:\${MALM_PORT}:3100`;
  const template = await readFile(composeFile(), 'utf8');
  await writeFileAtomic(
    composeFile(),
    template.replace(
      `- ${loopbackPort}`,
      address === '0.0.0.0' ? `- ${binding}` : `- ${loopbackPort}\n      - ${binding}`,
    ),
    0o644,
  );
};

/** The one-time sign-in stays off unless the server is reachable from this machine alone. */
const allowLocalSignIn = async (): Promise<void> => {
  const template = await readFile(composeFile(), 'utf8');
  await writeFileAtomic(
    composeFile(),
    template.replace("LOCAL_SIGN_IN: '0'", "LOCAL_SIGN_IN: '1'"),
    0o644,
  );
};

/** Written out, because a MALM_ORIGIN exported in the shell would replace the one in malm.env. */
const writeOAuthCallback = async (origin: string): Promise<void> => {
  const template = await readFile(composeFile(), 'utf8');
  await writeFileAtomic(
    composeFile(),
    template.replace('${MALM_ORIGIN}/v1/secrets/', () => `${origin}/v1/secrets/`),
    0o644,
  );
};

/**
 * Render the project the daemon reads: the compose file and its SQL from the
 * package, the values the installer generated, and the API's key file.
 */
export const writeComposeProject = async (options: {
  templateDirectory: string;
  env: ComposeEnv;
  publishAddress: string | undefined;
  localSignIn: boolean;
  firstInstall: boolean;
}): Promise<void> => {
  // The Postgres entrypoint lists this directory as the postgres user.
  await mkdir(composePostgresInitDirectory(), { recursive: true, mode: 0o755 });
  // The containers cover this folder with a tmpfs. Made here first, so Docker does not make it as root.
  await privateCredentialsFolder();
  await copyTemplate(options.templateDirectory);
  await writeOAuthCallback(options.env.MALM_ORIGIN);
  if (options.publishAddress) {
    await publishOn(options.publishAddress);
  }
  if (options.localSignIn) {
    await allowLocalSignIn();
  }
  await prepareSecretKeys({ firstInstall: options.firstInstall });
  await writeComposeEnv(options.env);
};
