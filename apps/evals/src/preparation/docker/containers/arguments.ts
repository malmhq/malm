import { EvaluationError } from '../../../execution/errors.ts';
import { preparationErrors } from '../../errors.ts';
import { lstat, realpath } from 'node:fs/promises';
import { posix, resolve } from 'node:path';
import { canonicalJson, toJsonValue, serverContainerLabels } from '@malm/contracts';
import type { z } from 'zod';
import type { PreparationOptions } from '../../prepare.schema.ts';
import { OwnedContainerError, containerConfigSchema } from './containers.schema.ts';
import { containerHostConfig } from './host-config.ts';
import type { ContainerExecution, imageInspectionSchema } from './containers.schema.ts';

const invalid = () => new OwnedContainerError('OWNED_CONTAINER_INVALID');
const allowedFlags = new Set([
  '--platform',
  '--network',
  '--user',
  '--env',
  '--volume',
  '--workdir',
  '--entrypoint',
]);
const optionRules: Record<string, (value: string) => boolean> = {
  '--platform': (value) => ['linux/amd64', 'linux/arm64'].includes(value),
  '--user': (value) => /^[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)?$/u.test(value),
  '--workdir': (value) => value.startsWith('/') && posix.normalize(value) === value,
  '--entrypoint': (value) => /^[A-Za-z0-9_./-]+$/u.test(value),
};

type ArgumentScan = {
  values: Map<string, string>;
  environment: Map<string, string>;
  environmentSources: Map<string, 'argument' | 'environment'>;
  removed: boolean;
  image: string;
  command: string[];
  volume: string | null;
  env: NodeJS.ProcessEnv;
};

const isEnvironmentName = (key: string) => /^[A-Za-z_][A-Za-z0-9_]*$/u.test(key);

const recordEnvironment = (scan: ArgumentScan, value: string) => {
  const at = value.indexOf('='),
    key = at < 0 ? value : value.slice(0, at);
  const content = at < 0 ? scan.env[key] : value.slice(at + 1);
  if (
    !isEnvironmentName(key) ||
    content === undefined ||
    content.includes('\0') ||
    scan.environment.has(key)
  ) {
    throw invalid();
  }
  scan.environment.set(key, content);
  scan.environmentSources.set(key, at < 0 ? 'environment' : 'argument');
};

const recordFlag = (scan: ArgumentScan, flag: string, value: string | undefined) => {
  if (!allowedFlags.has(flag) || !value) {
    throw invalid();
  }
  if (flag === '--env') {
    recordEnvironment(scan, value);
    return;
  }
  if (scan.values.has(flag)) {
    throw invalid();
  }
  scan.values.set(flag, value);
  if (flag === '--volume') {
    scan.volume = value;
  }
};

const scanArguments = (args: readonly string[], execution: ContainerExecution) => {
  const scan: ArgumentScan = {
    values: new Map(),
    environment: new Map(),
    environmentSources: new Map(),
    removed: false,
    image: '',
    command: [],
    volume: null,
    env: execution.env ?? process.env,
  };
  for (let index = 1; index < args.length; index++) {
    const flag = args[index];
    if (!flag) {
      throw invalid();
    }
    if (!flag.startsWith('-')) {
      scan.image = flag;
      scan.command = args.slice(index + 1);
      break;
    }
    if (flag === '--rm') {
      if (scan.removed) {
        throw invalid();
      }
      scan.removed = true;
      continue;
    }
    index++;
    recordFlag(scan, flag, args[index]);
  }
  return scan;
};

const assertValidOptions = (values: ReadonlyMap<string, string>, image: string) => {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/u.test(image) ||
    (values.has('--network') && values.get('--network') !== 'none')
  ) {
    throw invalid();
  }
  for (const [flag, isValid] of Object.entries(optionRules)) {
    const value = values.get(flag);
    if (value && !isValid(value)) {
      throw invalid();
    }
  }
};

export const parseContainerArguments = (
  args: readonly string[],
  execution: ContainerExecution = {},
) => {
  if (args[0] !== 'run' || args.some((value) => value.includes('\0'))) {
    throw invalid();
  }
  const { values, image, command, environment, environmentSources, volume } = scanArguments(
    args,
    execution,
  );
  assertValidOptions(values, image);
  return {
    image,
    command,
    environment,
    environmentSources,
    platform: values.get('--platform'),
    user: values.get('--user'),
    workdir: values.get('--workdir'),
    entrypoint: values.get('--entrypoint'),
    volume,
    network: values.get('--network') ?? 'bridge',
  };
};

type ParsedContainer = ReturnType<typeof parseContainerArguments>;
type ImageInspection = z.infer<typeof imageInspectionSchema>;

type CheckoutVolume = {
  source: string | undefined;
  target: string | undefined;
  extra: string | undefined;
};

const assertCheckoutPath = async (preparation: PreparationOptions, volume: CheckoutVolume) => {
  const { source, target, extra } = volume;
  if (
    !source ||
    target !== '/checkout' ||
    extra ||
    resolve(source) !== source ||
    !source.startsWith(`${preparation.directory}/`) ||
    (await realpath(source)) !== source
  ) {
    throw invalid();
  }
  return source;
};

const assertOwnedEntry = async (path: string) => {
  const metadata = await lstat(path);
  if (
    metadata.uid !== process.getuid?.() ||
    (!metadata.isFile() && !metadata.isDirectory()) ||
    metadata.isSymbolicLink()
  ) {
    throw invalid();
  }
};

const checkoutBinds = async (preparation: PreparationOptions, volume: string | null) => {
  if (!volume) {
    return [];
  }
  const [source, target, mode = 'rw', extra] = volume.split(':');
  if (mode !== 'ro') {
    throw new EvaluationError(preparationErrors.hostedWritableCheckout());
  }
  const checked = await assertCheckoutPath(preparation, { source, target, extra });
  await assertOwnedEntry(checked);
  return [`${checked}:/checkout:${mode}`];
};

const mergedEnvironment = (parsed: ParsedContainer, image: ImageInspection) => {
  const environment = new Map(
    image.Config.Env.map((value) => {
      const split = value.indexOf('=');
      return [value.slice(0, split), value.slice(split + 1)];
    }),
  );
  for (const [key, value] of parsed.environment) {
    environment.set(key, value);
  }
  return environment;
};

type ConfigParts = {
  parsed: ParsedContainer;
  operation: string;
  image: ImageInspection;
  environment: ReadonlyMap<string, string>;
  entry: string[];
  command: string[];
};

const containerConfig = (preparation: PreparationOptions, parts: ConfigParts) => {
  const { parsed, operation, image, environment, entry, command } = parts;
  return containerConfigSchema.parse({
    Image: image.Id,
    Env: [...environment]
      .map(([key, value]) => `${key}=${value}`)
      .sort((a, b) => a.localeCompare(b)),
    Entrypoint: entry,
    Cmd: command,
    WorkingDir: parsed.workdir ?? image.Config.WorkingDir,
    User: parsed.user ?? image.Config.User,
    Labels: {
      ...image.Config.Labels,
      'com.malm.evaluation-run': preparation.owner.execution_id,
      ...serverContainerLabels(process.env),
      'com.malm.request-id': preparation.owner.request_id,
      'com.malm.preparation-operation': operation,
      'com.malm.preparation-kind': 'probe-v1',
      'com.malm.preparation-owner': canonicalJson(toJsonValue(preparation)).hash,
    },
    OpenStdin: false,
    StdinOnce: false,
    Tty: false,
    AttachStdin: false,
    AttachStdout: true,
    AttachStderr: true,
    StopSignal: 'SIGTERM',
    Healthcheck: { Test: ['NONE'] },
  });
};

const assertImageCompatible = (parsed: ParsedContainer, image: ImageInspection) => {
  if (
    (parsed.platform && parsed.platform !== `linux/${image.Architecture}`) ||
    Object.keys(image.Config.Volumes ?? {}).length
  ) {
    throw invalid();
  }
};

export const containerSpecification = async (
  preparation: PreparationOptions,
  parsed: ParsedContainer,
  target: { name: string; operation: string; image: ImageInspection },
) => {
  const { name, operation, image } = target;
  assertImageCompatible(parsed, image);
  const binds = await checkoutBinds(preparation, parsed.volume);
  const environment = mergedEnvironment(parsed, image);
  const entry = parsed.entrypoint ? [parsed.entrypoint] : image.Config.Entrypoint;
  const command = parsed.command.length ? parsed.command : image.Config.Cmd;
  if (!entry.length && !command.length) {
    throw invalid();
  }
  const config = containerConfig(preparation, {
    parsed,
    operation,
    image,
    environment,
    entry,
    command,
  });
  const HostConfig = containerHostConfig(preparation, parsed.network, binds);
  return {
    spec: toJsonValue({ ...config, HostConfig }),
    environment: Object.fromEntries(environment),
    name,
  };
};
