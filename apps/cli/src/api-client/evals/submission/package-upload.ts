import { readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parseJson, toJsonValue } from '@malm/contracts';
import {
  BUILD_UPLOAD_MAX_BYTES,
  executionBuildSchema,
  inputPlanRequestSchema,
  inputUploadPlanSchema,
  type ExecutionBuild,
} from '@malm/eval-contracts';
import { CliError, cliErrors } from '../../../errors.ts';
import { requestApiJson } from '../../client.ts';
import { evaluationPath } from '../setup/definition.ts';
import { openInputs } from '../setup/files.ts';
import { sealInputs, uploadMissingFiles } from '../setup/upload.ts';
import type { Target } from './execute-request.ts';
import { refusedBuild } from './refused-build.ts';
import { packedManifestSchema } from './submission.schema.ts';

const invalid = (reason: string) => cliErrors.invalidArguments(`--package-file: ${reason}`);

/** The version in package/package.json of an npm tarball, read in memory and never extracted. */
const tarballVersion = (bytes: Buffer) => {
  const tar = gunzipSync(bytes, { maxOutputLength: 4 * BUILD_UPLOAD_MAX_BYTES });
  const text = (start: number, length: number) =>
    tar.toString('utf8', start, start + length).split('\0')[0] ?? '';
  for (let at = 0; at + 512 <= tar.length && text(at, 100);) {
    const size = Number.parseInt(text(at + 124, 12).trim() || '0', 8);
    if (!(size >= 0)) {
      break;
    }
    if (text(at, 100) === 'package/package.json') {
      return packedManifestSchema.parse(parseJson(text(at + 512, size))).version;
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw invalid('the tarball has no package/package.json. Create it with npm pack.');
};

/** A wheel is named {name}-{version}(-{build})-{python}-{abi}-{platform}.whl. */
const wheelVersion = (name: string) => {
  const parts = name.slice(0, -'.whl'.length).split('-');
  const version = parts.length === 5 || parts.length === 6 ? parts[1] : undefined;
  if (!version) {
    throw invalid('this is not a wheel file name. Keep the name the build gave the wheel.');
  }
  return version;
};

const readVersion = async (path: string) => {
  const name = basename(path);
  if (name.endsWith('.whl')) {
    return wheelVersion(name);
  }
  if (!name.endsWith('.tgz')) {
    throw invalid('give an npm .tgz or a Python .whl file.');
  }
  return tarballVersion(await readFile(path));
};

/** The file and the version it was packed with, checked before any request. */
export const readPackageFile = async (file: string) => {
  const path = resolve(file);
  try {
    const [opened] = await openInputs(dirname(path), [basename(path)], { packed: true });
    if (!opened || opened.descriptor.bytes > BUILD_UPLOAD_MAX_BYTES) {
      await opened?.file.close();
      throw invalid('the file is larger than 128 MiB.');
    }
    return { opened, version: await readVersion(path) };
  } catch (error) {
    if (error instanceof CliError && error.code === 'INVALID_ARGUMENTS') {
      throw error;
    }
    // The setup reader's hint speaks of setup, so only its reason is kept.
    throw invalid(
      error instanceof CliError ? error.message : 'the file cannot be read as a packed package.',
    );
  }
};

/** Upload the package for one run; the evaluation's own inputs stay as they are. */
export const uploadPackage = async (
  { account, id }: Target,
  { opened, version }: Awaited<ReturnType<typeof readPackageFile>>,
  revision: number,
): Promise<ExecutionBuild> => {
  try {
    const request = inputPlanRequestSchema.parse({
      expected_revision: revision,
      files: [opened.descriptor],
      build: true,
    });
    const plan = await requestApiJson(
      {
        origin: account.origin,
        key: account.key,
        path: `${evaluationPath(account.identity.organization.id, id)}/uploads`,
      },
      inputUploadPlanSchema,
      { method: 'POST', json: toJsonValue(request), statuses: [201] },
    ).catch((error: unknown) => {
      throw refusedBuild(error, { build: true }) ?? error;
    });
    await uploadMissingFiles(account, plan, { files: [opened] });
    await sealInputs(account, plan.id, revision);
    return executionBuildSchema.parse({ kind: 'upload', upload_id: plan.id, version });
  } finally {
    await opened.file.close();
  }
};
