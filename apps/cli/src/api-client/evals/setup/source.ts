import { basename, dirname, join, posix, resolve } from 'node:path';
import { realpath } from 'node:fs/promises';
import { CliError } from '../../../errors.ts';
import { type evaluationSetupConfigSchema, evaluationWriteSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { apiClientError } from '../../client.ts';
import { readLocalJson } from '../../files/local.ts';
import { setupOptionsSchema, inputInventorySchema } from './setup.schema.ts';
import { readEvalConfig } from './references.ts';
import { evalLockPath, evalPendingPath } from './lock.ts';
import { expandInput, folderInputs } from './plugin-folder.ts';
import type { Skipped } from './plugin-folder.ts';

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
  const { config, references, uses } = await readEvalConfig(path);
  const definition = evaluationWriteSchema.parse({ config });
  const declaredInputs = options.inputManifest
    ? (await readLocalJson(resolve(options.inputManifest), inputInventorySchema)).files
    : options.input;
  if (Buffer.byteLength(JSON.stringify(definition)) > 1024 ** 2) {
    throw apiClientError('SETUP_TOO_LARGE', 'The evaluation definition exceeds 1 MiB.');
  }
  return {
    directory,
    path,
    configName,
    lock,
    pending,
    config,
    references,
    uses,
    definition,
    declaredInputs,
  };
};

/** eval.json paths may be written as ./x or x/; input paths are plain. */
const plainPath = (path: string) => posix.normalize(path).replace(/\/$/u, '');

/** Preparation folders are sample projects, so their files are held to the narrow check only. */
const preparationPaths = async (directory: string, config: SetupConfig) => {
  const folders: string[] = [];
  const skipped: Skipped[] = [];
  const scripts: string[] = [];
  for (const { preparation } of config.scenarios) {
    if (preparation?.directory) {
      const found = await folderInputs(directory, plainPath(preparation.directory), 'Input');
      folders.push(...found.files);
      skipped.push(...found.skipped);
    }
    if (preparation?.script) {
      scripts.push(plainPath(preparation.script));
    }
  }
  return { folders, scripts, skipped };
};

const sourcePaths = async (directory: string, config: SetupConfig) => {
  if (config.source?.kind !== 'local' && config.source?.kind !== 'package') {
    return { files: [], skipped: [] };
  }
  return config.interface.kind === 'plugin'
    ? await folderInputs(directory, config.source.path, 'Plugin')
    : { files: [config.source.path], skipped: [] };
};

/**
 * The relative paths setup uploads: what eval.json names (setup scripts, preparation folders and
 * scripts, a local source) plus the declared inputs. `vetted` paths came from a folder or glob;
 * `skipped` is what a folder or glob left out.
 */
export const inputPaths = async (
  directory: string,
  declaredInputs: string[],
  config: SetupConfig,
) => {
  const preparation = await preparationPaths(directory, config);
  const source = await sourcePaths(directory, config);
  const skipped = [...preparation.skipped, ...source.skipped];
  const paths = [
    ...(config.setup ?? []).flatMap((step) => (typeof step === 'string' ? [] : [step.script])),
    ...preparation.scripts,
    ...source.files,
  ];
  const vetted = [...preparation.folders];
  for (const entry of declaredInputs.map(plainPath)) {
    const expanded = await expandInput(directory, entry);
    if (expanded) {
      vetted.push(...expanded.files);
      skipped.push(...expanded.skipped);
    } else {
      paths.push(entry);
    }
  }
  return {
    paths: [...new Set([...paths, ...vetted])].sort(),
    vetted: new Set(vetted),
    plugin: new Set(config.interface.kind === 'plugin' ? source.files : []),
    skipped: [...new Map(skipped.map((item) => [item.path, item])).values()],
  };
};
