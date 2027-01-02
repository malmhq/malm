import { CliError } from '../../../errors.ts';
import { toJsonValue } from '@malm/contracts';
import type { z } from 'zod';
import type { AccountOptions } from '../../account-guidance.ts';
import { loadAccount, accountOptionArguments } from '../../account.ts';
import { shellArgument } from '../../../presentation.ts';
import { apiClientError } from '../../client.ts';
import { optionalLocalJson, writeLocalJson } from '../../files/local.ts';
import { setupOperationSchema, type setupOptionsSchema } from './setup.schema.ts';
import { extractSecretPins } from './lock.ts';
import { openInputs } from './files.ts';
import { jsonHash, syncDefinition } from './definition.ts';
import { uploadInputs } from './upload.ts';
import { setupFailure } from './errors.ts';
import { inputPaths, parseSetupOptions, readSetupSource } from './source.ts';
import type { SetupOptions, SetupSource } from './source.ts';
import type { Skipped } from './plugin-folder.ts';
import type { ReferenceUse } from './references.ts';
import { prepareOperation } from './operation.ts';
import type { SetupContext } from './operation.ts';
import { assertConfigUnchanged, commitLockEntry } from './commit.ts';
import { secretRequirements } from './requirements.ts';
import { hasStarterPlaceholders } from './starter.ts';

const synchronize = async (context: SetupContext, accountOptions: AccountOptions) => {
  const { options, source, files, progress } = context;
  const account = await loadAccount(accountOptions);
  const prepared = await prepareOperation(context, account);
  let { operation } = prepared;
  progress.stage = 'save_definition';
  const saved = await syncDefinition(account, operation, {
    resume: options.resume,
    recoveryId: options.evaluation,
    firstCreate: prepared.previous === undefined,
  });
  operation = {
    ...operation,
    stage: 'inputs',
    evaluation_id: saved.id,
    expected_revision: saved.revision,
  };
  await writeLocalJson(source.pending, toJsonValue(operation));
  const reference = await uploadInputs(account, operation, {
    files,
    savePlan: async (id) => {
      operation.upload_id = id;
      await writeLocalJson(source.pending, toJsonValue(operation));
    },
    progress: (next, input) => {
      progress.stage = next;
      progress.activeInput = input;
    },
  });
  progress.stage = 'save_lock';
  progress.activeInput = undefined;
  await assertConfigUnchanged(source);
  await commitLockEntry(source, {
    ...prepared.lockScope,
    config: source.configName,
    evaluation_id: saved.id,
    revision: saved.revision,
    config_sha256: jsonHash(saved.config),
    input_reference: reference,
    files: operation.files,
    ...(source.references.length ? { references: source.references } : {}),
    ...extractSecretPins(saved.config),
  });
  return {
    evaluation_id: saved.id,
    organization_id: prepared.binding.organization_id,
    revision: saved.revision,
    config_path: source.path,
    lock_path: source.lock,
    input_reference: reference,
    files: operation.files,
    status: 'synchronized',
    starter_placeholders: hasStarterPlaceholders(JSON.stringify(saved.config)),
    ...secretRequirements({ ...progress, pinned: prepared.pinned }),
  };
};

const recoveryArgv = (context: SetupContext) => {
  const { options, source, progress } = context;
  return [
    'malm',
    ...progress.continuationOptions,
    'eval',
    'setup',
    '--config',
    source.path,
    ...source.declaredInputs.flatMap((input) => ['--input', input]),
    // A deleted evaluation cannot be updated; the recovery creates a new one.
    ...(options.evaluation && !progress.deletedEvaluation
      ? ['--evaluation', options.evaluation]
      : []),
  ];
};

const openSetupInputs = async (options: SetupOptions, source: SetupSource) => {
  const { paths, vetted, plugin, skipped } = await inputPaths(
    source.directory,
    source.declaredInputs,
    source.config,
  );
  // A resume may list a folder's files one by one; the receipt holds only names already accepted.
  const retained = options.resume
    ? await optionalLocalJson(source.pending, setupOperationSchema)
    : null;
  const saved = source.config.source;
  const files = await openInputs(source.directory, paths, {
    plugin,
    packed: saved?.kind === 'package' ? saved.path : undefined,
    vetted: new Set([...vetted, ...(retained?.files.map((file) => file.path) ?? [])]),
  });
  return { files, skipped };
};

const configureEvaluation = async (
  accountOptions: AccountOptions,
  raw: z.input<typeof setupOptionsSchema>,
  /** Shows the file list before anything uploads; `interactive` means a person may be prompted. */
  report?: {
    interactive: boolean;
    list: (paths: string[], skipped: Skipped[], references: ReferenceUse[]) => void;
  },
) => {
  const options = parseSetupOptions(raw);
  const source = await readSetupSource(options);
  const { files, skipped } = await openSetupInputs(options, source);
  report?.list(
    files.map((item) => item.descriptor.path),
    skipped,
    source.uses,
  );
  const context: SetupContext = {
    options,
    source,
    files,
    interactive: report?.interactive === true,
    progress: {
      continuationOptions: await accountOptionArguments(accountOptions),
      stage: 'authenticate',
      retained: false,
      deletedEvaluation: false,
      secretChecks: {},
      activeInput: undefined,
    },
  };
  try {
    return await synchronize(context, accountOptions);
  } catch (error) {
    const { progress } = context;
    throw setupFailure(error, {
      stage: progress.stage,
      config: source.path,
      ...(progress.retained ? { pending: source.pending } : {}),
      malm: ['malm', ...progress.continuationOptions].map(shellArgument).join(' '),
      argv: recoveryArgv(context),
      ...(progress.activeInput
        ? { input: progress.activeInput.path, index: progress.activeInput.index }
        : {}),
    });
  } finally {
    await Promise.all(files.map((item) => item.file.close()));
  }
};

export const setupEvaluation: typeof configureEvaluation = async (...args) => {
  try {
    return await configureEvaluation(...args);
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw apiClientError(
      'SETUP_INPUT_INVALID',
      'Could not read a valid eval.json and explicit input files. Check paths, byte limits and named secret references.',
    );
  }
};
