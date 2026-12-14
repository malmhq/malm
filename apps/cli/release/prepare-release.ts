import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { parseJson } from '@malm/contracts';
import type { z } from 'zod';

import {
  cliVersionEnvelopeSchema,
  packageJsonSchema,
  packedTarballsSchema,
  releaseContractSchema,
  releasePackageSchema,
  releaseResultSchema,
  validatedReleasePackageSchema,
} from './release.schema.ts';
import { releaseCheckEvaluation } from './release-check-evaluation.ts';
import { serverImagesSchema, type ServerImages } from '../src/server/server-images.schema.ts';
import { assertReleaseTarball } from './tarball-files.ts';

const exec = promisify(execFile);

export const releaseTagForVersion = (version: string): string => {
  return `v${version}`;
};

const contractPackage = (value: object | null | undefined) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Release contract must be an object');
  }
  const packageConfig = releaseContractSchema.parse(value).package;
  if (!packageConfig || typeof packageConfig !== 'object' || Array.isArray(packageConfig)) {
    throw new TypeError('Release contract must define package');
  }
  return releasePackageSchema.parse(packageConfig);
};

export const validateReleaseContract = (
  value: object | null | undefined,
  packageJson: z.infer<typeof packageJsonSchema>,
): z.infer<typeof validatedReleasePackageSchema> => {
  const releasePackage = contractPackage(value);
  if (typeof releasePackage.name !== 'string' || typeof releasePackage.directory !== 'string') {
    throw new TypeError('Release contract package must define name and directory');
  }
  if (releasePackage.name !== packageJson.name) {
    throw new Error(
      `Release contract package name ${releasePackage.name} does not match package.json`,
    );
  }
  if (typeof packageJson.version !== 'string' || packageJson.version.length === 0) {
    throw new Error('package.json must define a version');
  }
  return validatedReleasePackageSchema.parse(releasePackage);
};

/** The manifest the CLI bundles must be well-formed and belong to this release. */
export const checkServerImages = (
  value: unknown,
  version: string,
  commit: string | undefined,
): ServerImages => {
  const manifest = serverImagesSchema.parse(value);
  if (manifest.version !== version) {
    throw new Error(`server-images.json is for ${manifest.version}; expected ${version}`);
  }
  if (commit !== undefined && manifest.commit !== commit) {
    throw new Error(`server-images.json is for commit ${manifest.commit}; expected ${commit}`);
  }
  return manifest;
};

const sha256 = async (path: string): Promise<string> => {
  const digest = createHash('sha256');
  digest.update(await readFile(path));
  return digest.digest('hex');
};

const readJson = async (path: string) => parseJson(await readFile(path, 'utf8'));

type Release = {
  root: string;
  packageDirectory: string;
  packageName: string;
  version: string;
  tag: string;
};

/** Read and validate the contract, package.json, requested tag and server images. */
const loadRelease = async (input: {
  contractPath: string;
  serverImagesPath: string;
  commit: string | undefined;
  tag: string | undefined;
}): Promise<Release> => {
  const root = process.cwd();
  const contract = releaseContractSchema.parse(await readJson(input.contractPath));
  const packageConfig = releasePackageSchema.parse(contract.package);
  const packageDirectory = resolve(root, packageConfig.directory ?? '');
  const packageJson = packageJsonSchema.parse(
    await readJson(join(packageDirectory, 'package.json')),
  );
  const releasePackage = validateReleaseContract(contract, packageJson);
  const version = packageJson.version ?? '';
  const tag = releaseTagForVersion(version);
  if (input.tag !== undefined && input.tag !== tag) {
    throw new Error(`Tag ${input.tag} does not match package version; expected ${tag}`);
  }
  checkServerImages(await readJson(input.serverImagesPath), version, input.commit);
  return { root, packageDirectory, packageName: releasePackage.name, version, tag };
};

const packedFilename = (stdout: string): string => {
  const packed = packedTarballsSchema.safeParse(parseJson(stdout));
  if (!packed.success) {
    throw new Error('npm pack did not produce exactly one tarball');
  }
  const [packedTarball] = packed.data;
  if (!packedTarball || packed.data.length !== 1) {
    throw new Error('npm pack did not produce exactly one tarball');
  }
  return packedTarball.filename;
};

/** Build the workspace and pack the CLI into the only tarball in the output directory. */
const packRelease = async (
  release: Release,
  paths: { outputDirectory: string; serverImagesPath: string },
): Promise<{ tarball: string; filename: string }> => {
  const { root, packageDirectory, packageName } = release;
  const { outputDirectory, serverImagesPath } = paths;
  await mkdir(outputDirectory, { recursive: true });
  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(outputDirectory, { recursive: true });
  // Build the workspace first: a clean checkout has no dependency dist output.
  await exec('pnpm', ['--filter', `${packageName}...`, 'build'], { cwd: root });
  // `files` in package.json ships this copy; it is gitignored.
  const bundledServerImages = join(packageDirectory, 'server-images.json');
  await copyFile(serverImagesPath, bundledServerImages);
  const { stdout } = await exec(
    'npm',
    ['pack', '--json', '--ignore-scripts', '--pack-destination', outputDirectory],
    { cwd: packageDirectory },
  ).finally(async () => {
    await rm(bundledServerImages, { force: true });
  });
  await copyFile(serverImagesPath, join(outputDirectory, 'server-images.json'));
  const filename = packedFilename(stdout);
  const tarball = resolve(outputDirectory, filename);
  const tarballs = (await readdir(outputDirectory)).filter((entry) => entry.endsWith('.tgz'));
  if (tarballs.length !== 1 || tarballs[0] !== filename) {
    throw new Error('Release output must contain exactly one tarball');
  }
  const { stdout: tarballEntries } = await exec('tar', ['-tzf', tarball]);
  assertReleaseTarball(tarballEntries.split('\n').filter((entry) => entry.length > 0));
  return { tarball, filename };
};

/** Without a TTY the CLI emits its JSON envelope, which carries the version
 * under `version`; interactive terminals print the bare version. */
const reportedCliVersion = (versionOutput: string): string => {
  const text = versionOutput.trim();
  try {
    const envelope = cliVersionEnvelopeSchema.safeParse(parseJson(text));
    if (envelope.success && envelope.data.data?.version !== undefined) {
      return envelope.data.data.version;
    }
  } catch {
    // Not JSON; fall through to the bare version.
  }
  return text;
};

/** The packed CLI must read a hosted evaluation and show its setup help. */
const checkEvaluationSetup = async (binary: string, directory: string): Promise<void> => {
  // Imported late: a clean checkout has no dist output until the workspace is built.
  const { hostedEvalConfigSchema } = await import('@malm/eval-contracts');
  const evaluation = join(directory, '.malm/evaluations/release-check');
  await mkdir(evaluation, { recursive: true });
  await writeFile(join(evaluation, 'eval.json'), JSON.stringify(releaseCheckEvaluation));
  hostedEvalConfigSchema.parse(await readJson(join(evaluation, 'eval.json')));
  await exec(binary, ['--json', 'eval', 'setup', '--help'], { cwd: directory });
};

/** Install the tarball into a scratch prefix and exercise the installed binary. */
const verifyTarball = async (input: {
  root: string;
  outputDirectory: string;
  tarball: string;
  version: string;
}): Promise<void> => {
  const { root, tarball, version } = input;
  const verificationDirectory = join(input.outputDirectory, '.verification');
  try {
    await mkdir(verificationDirectory, { recursive: true });
    await exec(
      'npm',
      ['install', '--prefix', verificationDirectory, '--no-package-lock', tarball],
      {
        cwd: verificationDirectory,
      },
    );
    const binary = join(verificationDirectory, 'node_modules', '.bin', 'malm');
    const { stdout: versionOutput } = await exec(binary, ['--version'], { cwd: root });
    const reportedVersion = reportedCliVersion(versionOutput);
    if (reportedVersion !== version) {
      throw new Error(`Installed CLI reports version ${reportedVersion}; expected ${version}`);
    }
    await exec(binary, ['--help'], { cwd: root });
    await checkEvaluationSetup(binary, verificationDirectory);
  } finally {
    await rm(verificationDirectory, { recursive: true, force: true });
  }
};

const runRelease = async ({
  contractPath,
  outputDirectory,
  serverImagesPath,
  commit,
  tag,
}: {
  contractPath: string;
  outputDirectory: string;
  serverImagesPath: string;
  commit: string | undefined;
  tag: string | undefined;
}): Promise<z.infer<typeof releaseResultSchema>> => {
  const release = await loadRelease({ contractPath, serverImagesPath, commit, tag });
  const { tarball, filename } = await packRelease(release, { outputDirectory, serverImagesPath });
  await verifyTarball({
    root: release.root,
    outputDirectory,
    tarball,
    version: release.version,
  });

  const digest = await sha256(tarball);
  await writeFile(`${tarball}.sha256`, `${digest}  ${filename}\n`);
  await writeFile(
    join(outputDirectory, 'release.json'),
    `${JSON.stringify(
      {
        package: release.packageName,
        version: release.version,
        tag: release.tag,
        tarball: filename,
        sha256: digest,
      },
      null,
      2,
    )}\n`,
  );
  return releaseResultSchema.parse({
    package: release.packageName,
    version: release.version,
    tarball,
    sha256: digest,
  });
};

const main = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const get = (name: string, fallback: string | undefined): string | undefined => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : args[index + 1];
  };
  const contractPath = resolve(get('--contract', '.github/release-contract.json') ?? '');
  const outputDirectory = resolve(get('--output-dir', join('dist', 'release')) ?? '');
  const tag = get('--tag', process.env['GITHUB_REF_NAME']);
  const serverImagesPath = get('--server-images', undefined);
  if (serverImagesPath === undefined) {
    throw new Error('Pass --server-images <path to server-images.json>.');
  }
  const result = await runRelease({
    contractPath,
    outputDirectory,
    serverImagesPath: resolve(serverImagesPath),
    commit: get('--commit', undefined),
    tag,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
};

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  await main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
