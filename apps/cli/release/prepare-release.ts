import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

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
import { serverImagesSchema, type ServerImages } from '../src/server/server-images.schema.ts';
import { assertReleaseTarball } from './tarball-files.ts';

const exec = promisify(execFile);

export const releaseTagForVersion = (version: string): string => {
  return `v${version}`;
};

const releasePackageConfig = (
  value: object | null | undefined,
): z.infer<typeof releasePackageSchema> => {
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
  const releasePackage = releasePackageConfig(value);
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

// @malm/contracts exports only its dist output, so load it after it is built.
const parseJsonText = async (text: string): Promise<unknown> => {
  const { parseJson } = await import('@malm/contracts');
  return parseJson(text);
};

const readJson = async (path: string): Promise<unknown> => {
  return parseJsonText(await readFile(path, 'utf8'));
};

const releaseCheckEval = {
  name: 'Release check',
  evaluation_id: 'api-key-release-check',
  company: {
    id: 'example',
    name: 'Example',
    logo_url: 'https://example.invalid/logo.svg',
    product: { id: 'example', name: 'Example' },
  },
  interface: {
    kind: 'mcp-http',
    server_name: 'example',
    url: 'https://example.invalid/mcp',
  },
  env: {
    RELEASE_CLAUDE_KEY: { kind: 'env', from_env: 'MALM_RELEASE_CLAUDE_KEY' },
    RELEASE_CODEX_KEY: { kind: 'env', from_env: 'MALM_RELEASE_CODEX_KEY' },
    RELEASE_DEEPSEEK_KEY: { kind: 'env', from_env: 'MALM_RELEASE_DEEPSEEK_KEY' },
  },
  agents: {
    trials: [
      {
        harness: 'claude',
        model: 'anthropic/claude-haiku-4-5-20251001',
        auth: { kind: 'api-key', key_env: 'RELEASE_CLAUDE_KEY' },
      },
      {
        harness: 'codex',
        model: 'openai/gpt-6-luna',
        auth: { kind: 'api-key', key_env: 'RELEASE_CODEX_KEY' },
      },
      {
        harness: 'opencode',
        model: 'deepseek/deepseek-flash',
        auth: { kind: 'api-key', key_env: 'RELEASE_DEEPSEEK_KEY' },
      },
    ],
  },
  settings: { repetitions: 1, concurrency: 1 },
  scenarios: [
    {
      id: 'read',
      prompt: 'Read the example status.',
      requirements: [
        { id: 'read', kind: 'mcp', match: { tool: 'status' }, expect: { success: true } },
      ],
    },
  ],
};

interface ReleaseInput {
  contractPath: string;
  outputDirectory: string;
  /** Absent only for a release candidate, which ships no image manifest. */
  serverImagesPath: string | undefined;
  commit: string | undefined;
  tag: string | undefined;
}

interface ReleasePlan {
  releasePackage: z.infer<typeof validatedReleasePackageSchema>;
  packageDirectory: string;
  version: string;
  expectedTag: string;
}

const planRelease = async (root: string, input: ReleaseInput): Promise<ReleasePlan> => {
  const contract = releaseContractSchema.parse(await readJson(input.contractPath));
  const packageConfig = releasePackageSchema.parse(contract.package);
  const packageDirectory = resolve(root, packageConfig.directory ?? '');
  const packageJson = packageJsonSchema.parse(
    await readJson(join(packageDirectory, 'package.json')),
  );
  const releasePackage = validateReleaseContract(contract, packageJson);
  const version = packageJson.version ?? '';
  const expectedTag = releaseTagForVersion(version);
  if (input.tag !== undefined && input.tag !== expectedTag) {
    throw new Error(`Tag ${input.tag} does not match package version; expected ${expectedTag}`);
  }
  if (input.serverImagesPath !== undefined) {
    checkServerImages(await readJson(input.serverImagesPath), version, input.commit);
  } else if (!/-rc\.\d+$/u.test(version)) {
    throw new Error(`Only a release candidate may omit server images; ${version} is not one`);
  }
  return { releasePackage, packageDirectory, version, expectedTag };
};

/** Packs the package into the output directory and returns the tarball file name. */
const packTarball = async (plan: ReleasePlan, input: ReleaseInput): Promise<string> => {
  const { outputDirectory, serverImagesPath } = input;
  // `files` in package.json ships this copy; it is gitignored.
  const bundledServerImages = join(plan.packageDirectory, 'server-images.json');
  if (serverImagesPath !== undefined) {
    await copyFile(serverImagesPath, bundledServerImages);
  }
  const { stdout } = await exec(
    'npm',
    ['pack', '--json', '--ignore-scripts', '--pack-destination', outputDirectory],
    { cwd: plan.packageDirectory },
  ).finally(async () => {
    await rm(bundledServerImages, { force: true });
  });
  if (serverImagesPath !== undefined) {
    await copyFile(serverImagesPath, join(outputDirectory, 'server-images.json'));
  }
  const packed = packedTarballsSchema.safeParse(await parseJsonText(stdout));
  if (!packed.success) {
    throw new Error('npm pack did not produce exactly one tarball');
  }
  const [packedTarball] = packed.data;
  if (!packedTarball || packed.data.length !== 1) {
    throw new Error('npm pack did not produce exactly one tarball');
  }
  const tarballs = (await readdir(outputDirectory)).filter((entry) => entry.endsWith('.tgz'));
  if (tarballs.length !== 1 || tarballs[0] !== packedTarball.filename) {
    throw new Error('Release output must contain exactly one tarball');
  }
  const { stdout: tarballEntries } = await exec('tar', [
    '-tzf',
    resolve(outputDirectory, packedTarball.filename),
  ]);
  assertReleaseTarball(tarballEntries.split('\n').filter((entry) => entry.length > 0));
  return packedTarball.filename;
};

// Without a TTY the CLI emits its JSON envelope, which carries the version
// under `version`; interactive terminals print the bare version.
const reportedVersion = async (versionOutput: string): Promise<string> => {
  const text = versionOutput.trim();
  try {
    const envelope = cliVersionEnvelopeSchema.safeParse(await parseJsonText(text));
    if (envelope.success && envelope.data.data?.version !== undefined) {
      return envelope.data.data.version;
    }
  } catch {
    // Not JSON; fall through to the bare version.
  }
  return text;
};

/** Installs the tarball, checks the installed CLI, and writes a smoke eval.json. */
const verifyInstall = async (root: string, tarball: string, version: string): Promise<void> => {
  const verificationDirectory = join(dirname(tarball), '.verification');
  await mkdir(verificationDirectory, { recursive: true });
  await exec('npm', ['install', '--prefix', verificationDirectory, '--no-package-lock', tarball], {
    cwd: verificationDirectory,
  });
  const binary = join(verificationDirectory, 'node_modules', '.bin', 'malm');
  const { stdout: versionOutput } = await exec(binary, ['--version'], { cwd: root });
  const reported = await reportedVersion(versionOutput);
  if (reported !== version) {
    throw new Error(`Installed CLI reports version ${reported}; expected ${version}`);
  }
  await exec(binary, ['--help'], { cwd: root });
  // Build the workspace first: a clean checkout has no dependency dist output.
  const { hostedEvalConfigSchema } = await import('@malm/eval-contracts');
  const evaluation = join(verificationDirectory, '.malm/evaluations/release-check');
  await mkdir(evaluation, { recursive: true });
  await writeFile(join(evaluation, 'eval.json'), JSON.stringify(releaseCheckEval));
  hostedEvalConfigSchema.parse(await readJson(join(evaluation, 'eval.json')));
  await exec(binary, ['--json', 'eval', 'setup', '--help'], {
    cwd: verificationDirectory,
  });
};

const runRelease = async (input: ReleaseInput): Promise<z.infer<typeof releaseResultSchema>> => {
  const root = process.cwd();
  const { outputDirectory } = input;
  // Contract parsing runs before the package build, so build its JSON parser first.
  await exec('pnpm', ['--filter', '@malm/contracts', 'build'], { cwd: root });
  const plan = await planRelease(root, input);
  const { releasePackage, version } = plan;

  await mkdir(outputDirectory, { recursive: true });
  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(outputDirectory, { recursive: true });
  await exec('pnpm', ['--filter', `${releasePackage.name}...`, 'build'], { cwd: root });
  const filename = await packTarball(plan, input);
  const tarball = resolve(outputDirectory, filename);
  try {
    await verifyInstall(root, tarball, version);
  } finally {
    await rm(join(outputDirectory, '.verification'), { recursive: true, force: true });
  }

  const digest = await sha256(tarball);
  await writeFile(`${tarball}.sha256`, `${digest}  ${filename}\n`);
  const release = {
    package: releasePackage.name,
    version,
    tag: plan.expectedTag,
    tarball: filename,
    sha256: digest,
  };
  await writeFile(join(outputDirectory, 'release.json'), `${JSON.stringify(release, null, 2)}\n`);
  return releaseResultSchema.parse({
    package: releasePackage.name,
    version,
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
  if ((serverImagesPath === undefined) !== args.includes('--without-server-images')) {
    throw new Error(
      'Pass --server-images <path to server-images.json>, or --without-server-images for a release candidate.',
    );
  }
  const result = await runRelease({
    contractPath,
    outputDirectory,
    serverImagesPath: serverImagesPath === undefined ? undefined : resolve(serverImagesPath),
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
