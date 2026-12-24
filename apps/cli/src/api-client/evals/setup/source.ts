import { basename, dirname, join, posix, resolve } from 'node:path';
import { realpath } from 'node:fs/promises';
import { CliError } from '../../../errors.ts';
import { evaluationSetupConfigSchema, evaluationWriteSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { apiClientError } from '../../client.ts';
import { readLocalJson } from '../../files/local.ts';
import { setupOptionsSchema, inputInventorySchema } from './setup.schema.ts';
import { evalLockPath, evalPendingPath } from './lock.ts';
import { expandInput, folderInputs } from './plugin-folder.ts';

export type SetupOptions = z.infer<typeof setupOptionsSchema>;
export type SetupConfig = z.infer<typeof evaluationSetupConfigSchema>;
export type SetupSource = Awaited<ReturnType<typeof readSetupSource>>;

export const parseSetupOptions = (raw: z.input<typeof setupOptionsSchema>) => {
  const parsedOptions = setupOptionsSchema.safeParse(raw);
  if (!parsedOptions.success) {
    throw new CliError({
      code: 'SETUP_OPTIONS_INVALID',
      message: 'Setup options are invalid. Use either repeated --input or one --input-manifest.',
      hint: 'Run malm eval setup --help, correct the selected options, then repeat setup.',
      details: {
        stage: 'validate_options',
        fields: parsedOptions.error.issues.map((issue) => ({
          path: issue.path.map(String),
          code: issue.code,
        })),
      },
    });
  }
  return parsedOptions.data;
};

/** Reads eval.json and the declared inputs beside it, before any account or network work. */
export const readSetupSource = async (options: SetupOptions) => {
  const selected = resolve(options.config ?? 'eval.json');
  const directory = await realpath(dirname(selected)).catch(() => {
      throw new CliError({
        code: 'SETUP_DIRECTORY_UNAVAILABLE',
        message: 'The configuration directory does not exist or cannot be read.',
        hint: 'Create the directory and eval.json, or select an existing configuration with --config.',
        details: { stage: 'read_configuration', config_path: selected },
      });
    }),
    path = join(directory, basename(selected)),
    configName = basename(path);
  const lock = evalLockPath(directory),
    pending = evalPendingPath(directory, configName);
  const config = await readLocalJson(path, evaluationSetupConfigSchema, 1024 ** 2);
  const definition = evaluationWriteSchema.parse({ config });
  const declaredInputs = options.inputManifest
    ? (await readLocalJson(resolve(options.inputManifest), inputInventorySchema)).files
    : options.input;
  if (Buffer.byteLength(JSON.stringify(definition)) > 1024 ** 2) {
    throw apiClientError('SETUP_TOO_LARGE', 'The evaluation definition exceeds 1 MiB.');
  }
  return { directory, path, configName, lock, pending, config, definition, declaredInputs };
};

/** eval.json paths may be written as ./x or x/; input paths are plain. */
const plainPath = (path: string) => posix.normalize(path).replace(/\/$/u, '');

const preparationPaths = async (directory: string, config: SetupConfig) => {
  const paths: string[] = [];
  for (const { preparation } of config.scenarios) {
    if (preparation?.directory) {
      paths.push(...(await folderInputs(directory, plainPath(preparation.directory), 'Input')));
    }
    if (preparation?.script) {
      paths.push(plainPath(preparation.script));
    }
  }
  return paths;
};

const sourcePaths = async (directory: string, config: SetupConfig) => {
  if (config.source?.kind !== 'local' && config.source?.kind !== 'package') {
    return [];
  }
  return config.interface.kind === 'plugin'
    ? await folderInputs(directory, config.source.path, 'Plugin')
    : [config.source.path];
};

/** The files eval.json itself names: setup scripts, preparation folders and scripts, a local source. */
const configuredPaths = async (directory: string, config: SetupConfig) => [
  ...(config.setup ?? []).flatMap((step) => (typeof step === 'string' ? [] : [step.script])),
  ...(await preparationPaths(directory, config)),
  ...(await sourcePaths(directory, config)),
];

/** The relative paths setup uploads: what eval.json names plus the declared inputs. */
export const inputPaths = async (
  directory: string,
  declaredInputs: string[],
  config: SetupConfig,
) => {
  const paths = await configuredPaths(directory, config);
  for (const entry of declaredInputs) {
    paths.push(...(await expandInput(directory, plainPath(entry))));
  }
  return [...new Set(paths)].sort();
};
