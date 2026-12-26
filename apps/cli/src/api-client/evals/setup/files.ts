import { constants } from 'node:fs';
import type { Stats } from 'node:fs';
import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import {
  envTemplateNames,
  inputPathSchema,
  inputFileSchema,
  inputPlanRequestSchema,
} from '@malm/eval-contracts';
import { CliError, cliErrors } from '../../../errors.ts';
import { apiClientError } from '../../client.ts';

const privateKeyName = /^id_(?:rsa|ed25519|ecdsa|dsa)(?:\.|$)|\.(?:pem|key|p12|pfx)$/iu;
const credentialWord =
  /(?:^|[._-])(?:auth|credentials?|cookies?|secrets?|login|tokens?)(?:[._-]|$)/iu;
/** `.env`, `x.env`, and `env` set off next to a dot (`env.local`, `.env-local`, `a.env.bak`). */
const envName = /^\.env(?![a-z0-9])|\.env$/iu;
const envPart = /(?<![a-z0-9])env\.|\.env(?![a-z0-9])/iu;
/** `next-env.d.ts` or Alembic's `env.py` are code, not env files. */
const sourceName = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|php|cs|swift|mdx?)$/iu;
/** A private key however it was copied: `id_rsa copy`, `id_rsa (1)`, `server.pem.bak`. */
const keyCopy =
  /(?<![a-z0-9])id_(?:rsa|ed25519|ecdsa|dsa)(?![a-z0-9])|\.(?:pem|key|p12|pfx|ppk|jks|keystore)(?:[ ~]|[-_.](?:bak|old|orig|backup|copy|save)$)/iu;
/** Credential stores, state and history files and the usual names of downloaded cloud keys. */
const secretNames = [
  /^\.?(?:credentials?(?:\.(?:json|ya?ml|toml|ini))?|(?:secrets?|token|auth|client_secrets?)\.(?:json|ya?ml|toml|ini)|cookies\.(?:json|txt))$/iu,
  /(?:credentials|firebase-adminsdk).*\.json$|^(?:service[-_ ]?account|client[-_ ]secret).*\.json$/iu,
  /^(?:[._]netrc|\.git-credentials|\.pgpass|\.htpasswd|\.envrc|\.dev\.vars|kubeconfig)$/iu,
  /^\.(?:dockercfg|boto|s3cfg|vault-token|secrets)$|^\..*_history$/iu,
  /\.(?:jks|keystore|ppk)$|\.tfstate(?:\.|$)|\.tfvars(?:\.json)?$/iu,
];
/** Files whose name alone is ordinary, so their folder decides. */
const secretPaths =
  /(?:^|\/)(?:\.docker\/config\.json|\.kube\/config|\.config\/gh\/hosts\.ya?ml|\.secrets\/.*)$/iu;

const envCopy = /^\.?env(?: - copy| copy| \(\d+\))/iu;
const isEnvFile = (name: string) =>
  envName.test(name) || envCopy.test(name) || (envPart.test(name) && !sourceName.test(name));
const isPrivateKey = (name: string) =>
  privateKeyName.test(name) || (keyCopy.test(name) && !sourceName.test(name));

/** The narrow check for sample-project folders and globs: only paths that are secret files. */
export const realSecretFile = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (envTemplateNames.has(name)) {
    return false;
  }
  return (
    isEnvFile(name) ||
    isPrivateKey(name) ||
    secretPaths.test(path) ||
    secretNames.some((pattern) => pattern.test(name))
  );
};

/** Escape control and text-direction characters, so a printed name cannot disguise itself. */
export const printable = (text: string) =>
  text.replaceAll(
    /[\p{Cc}\p{Bidi_Control}]/gu,
    (character) => `\\u${(character.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`,
  );

/** The broad check for plugin folders and single files: any name that reads as a credential. */
export const secretFile = (value: string) =>
  value.split('/').some((part) => credentialWord.test(part) || privateKeyName.test(part));
/** The one packed package the user named; its name may well say "auth" or "token". */
type NameExemptions = {
  packed?: string | undefined;
  /** Paths a folder or glob already held to the narrow secret-file check. */
  vetted?: ReadonlySet<string>;
  /** Plugin folder files, which are held to the broad check alone. */
  plugin?: ReadonlySet<string>;
};

/** Refuse a parent directory that is missing, not a directory or a link. */
const assertRealParents = async (root: string, path: string) => {
  let current = root;
  for (const segment of path.split('/').slice(0, -1)) {
    current = join(current, segment);
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw apiClientError('INPUT_PATH_INVALID', 'Input paths cannot contain directory links.');
    }
  }
};

/** Whether the opened descriptor is the single-link regular file at `absolute`, not a link. */
const isSealedRegularFile = async (before: Stats, absolute: string) => {
  const target = await lstat(absolute);
  return (
    before.isFile() &&
    before.nlink === 1 &&
    !target.isSymbolicLink() &&
    before.ino === target.ino &&
    before.dev === target.dev &&
    (await realpath(absolute)) === absolute
  );
};

/** Hash exactly `before.size` bytes and refuse a file that changed while it was read. */
const hashOpenedInput = async (file: FileHandle, before: Stats) => {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of file.createReadStream({
    autoClose: false,
    start: 0,
    end: before.size,
  })) {
    if (!(chunk instanceof Uint8Array)) {
      // openInputs reports any unreadable input with this code and message.
      throw apiClientError('INPUT_INVALID', 'The declared input could not be read safely.');
    }
    bytes += chunk.byteLength;
    if (bytes > before.size) {
      throw apiClientError('INPUT_CHANGED', 'An input changed during hashing.');
    }
    hash.update(chunk);
  }
  const after = await file.stat();
  if (
    bytes !== before.size ||
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs ||
    before.ctimeMs !== after.ctimeMs
  ) {
    throw apiClientError('INPUT_CHANGED', 'An input changed during hashing.');
  }
  return { bytes, sha256: hash.digest('hex') };
};

export const refusedSecrets = (found: string[]) => {
  const paths = found.map(printable);
  return new CliError({
    code: 'INPUT_FORBIDDEN',
    message: `${paths.length > 1 ? `Input files ${paths.join(', ')} are secret files` : `Input file ${paths.join('')} is a secret file`} (.env, a private key or a credentials file), and setup never uploads those.`,
    hint: 'Move or remove the file, then repeat setup.',
  });
};

/** Plugin files and single files meet the broad check; all but plugin files meet the narrow one. */
const secretByName = (path: string, exempt: NameExemptions) =>
  (!exempt.plugin?.has(path) && realSecretFile(path)) ||
  (!exempt.vetted?.has(path) && secretFile(path));

const assertUploadableName = (path: string, exempt: NameExemptions = {}) => {
  if (path !== exempt.packed && secretByName(path, exempt)) {
    throw refusedSecrets([path]);
  }
};

const openInput = async (root: string, path: string, options?: NameExemptions) => {
  // Before the path schema, so .env is refused the same way as every other secret file.
  assertUploadableName(path, options);
  inputPathSchema.parse(path);
  await assertRealParents(root, path);
  const absolute = join(root, path);
  const file = await open(
    absolute,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const before = await file.stat();
    if (!(await isSealedRegularFile(before, absolute))) {
      throw apiClientError(
        'INPUT_PATH_INVALID',
        'Inputs must be regular files inside the configuration directory, without links.',
      );
    }
    const { bytes, sha256 } = await hashOpenedInput(file, before);
    const executable = (before.mode & 0o111) !== 0;
    const descriptor = inputFileSchema.parse({
      path,
      bytes,
      sha256,
      ...(executable ? { executable } : {}),
    });
    return { file, descriptor };
  } catch (error) {
    await file.close();
    throw error;
  }
};

export const openInputs = async (directory: string, paths: string[], options?: NameExemptions) => {
  const root = await realpath(directory);
  const files: Awaited<ReturnType<typeof openInput>>[] = [];
  try {
    if (new Set(paths).size !== paths.length) {
      // Setup never declares a path twice; this reports the same INTERNAL error as before.
      throw cliErrors.internal();
    }
    for (const path of paths) {
      try {
        files.push(await openInput(root, path, options));
      } catch (error) {
        const definition = {
          message:
            error instanceof CliError
              ? error.message
              : 'The declared input could not be read safely.',
          hint: 'Correct this input path, permissions or file contents, then repeat setup.',
          details: {
            stage: 'validate_input',
            input_path: printable(path),
            input_index: files.length,
          },
        };
        throw error instanceof CliError
          ? new CliError({ ...definition, code: error.code }, 'external')
          : new CliError({ ...definition, code: 'INPUT_INVALID' });
      }
    }
    inputPlanRequestSchema.parse({
      expected_revision: 1,
      files: files.map((item) => item.descriptor),
    });
    return files;
  } catch (error) {
    await Promise.all(files.map((item) => item.file.close()));
    throw error;
  }
};
