/**
 * Docker and provider probes for one run: which sandboxes exist, whether a
 * trial's processes carry the real model key, and whether anything was left
 * running.
 *
 * Malm's trial containers carry the evaluation-run label, so only containers
 * from Malm runs are observed. A provider sandbox carries `malm.io/execution`,
 * recorded before the sandbox exists. The key probe sends only a SHA-256 digest
 * into the sandbox and reads back one word, so the key value never enters the
 * sandbox and is never printed.
 */
import { createHash } from 'node:crypto';

import { Sandbox } from 'e2b';

import {
  listSuiteSandboxes,
  listVolumeIds,
  runProbeInSandbox,
  volumesNotChecked,
} from './daytona.ts';
import { runProcess } from './malm.ts';
import { buildLabel, listExecutionVms, listVmsByLabel, runProbeInVm } from './slashinfra.ts';
import { providerExecutionLabel, sleep, trialContainerLabel } from './suite.ts';

const describeFailure = (error: unknown): string =>
  error instanceof Error ? error.message : 'the provider refused the request';

export const keyDigest = (key: string): string =>
  createHash('sha256').update(key, 'utf8').digest('hex');

const docker = async (cwd: string, args: readonly string[]) => {
  const outcome = await runProcess('docker', [...args], {
    cwd,
    environment: process.env,
    timeoutMs: 60_000,
  });
  if (outcome.code !== 0) {
    throw new Error(
      `Reading sandboxes failed (docker ${args[0] ?? 'command'} exited ${String(outcome.code)}). Check that Docker is running and the local server is up.`,
    );
  }
  return outcome.stdout.trim();
};

/** `docker ps --format {{.Names}}` prints one name per line. */
export const parseContainerNames = (output: string): readonly string[] =>
  output
    .split(/\s+/u)
    .map((name) => name.trim())
    .filter((name) => name !== '');

/** `docker ps` label filter for one execution, so another run's containers never match. */
export const executionFilter = (executionId: string): string =>
  `label=${trialContainerLabel}=${executionId}`;

/** Running containers of one Malm execution run, by name. */
export const listSandboxes = async (
  cwd: string,
  executionId: string,
): Promise<readonly string[]> => {
  const output = await docker(cwd, [
    'ps',
    '--filter',
    executionFilter(executionId),
    '--filter',
    'status=running',
    '--format',
    '{{.Names}}',
  ]);
  return parseContainerNames(output);
};

/** The attempts of one execution that have a sandbox right now, by container id: a rerun reuses the Compose project name. */
export const listAttemptProjects = async (
  cwd: string,
  executionId: string,
): Promise<readonly string[]> =>
  parseContainerNames(
    await docker(cwd, [
      'ps',
      '-a',
      '--filter',
      executionFilter(executionId),
      '--format',
      '{{.ID}}',
    ]),
  );

/** Kill the Malm controller container as a crash would, then start it again. */
export const crashController = async (cwd: string): Promise<void> => {
  const id = await docker(cwd, [
    'ps',
    '-q',
    '--filter',
    `label=com.docker.compose.project=${process.env['MALM_COMPOSE_PROJECT'] ?? 'malm-server'}`,
    '--filter',
    'label=com.docker.compose.service=controller',
  ]);
  if (id === '') {
    throw new Error('The controller container is not running.');
  }
  await docker(cwd, ['kill', id]);
  await docker(cwd, ['start', id]);
};

export type KeyProbe =
  | { readonly kind: 'measured'; readonly found: boolean }
  | { readonly kind: 'error'; readonly message: string };

/**
 * Hash every process environment value in one sandbox and report a match.
 * `sha256sum` ships with the trial runtime image; `shasum` covers a local
 * macOS shell in the tests. A missing tool is an error, never a silent "absent".
 * Globbing stays on for the file list and off only while env values are split,
 * so a value containing `*` is not expanded into a filename.
 */
export const keyProbeScript = `digest=$1
root=\${2:-/proc}
command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || { echo no-sha256; exit 3; }
hash_value() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | cut -d' ' -f1
  else
    shasum -a 256 | cut -d' ' -f1
  fi
}
seen=0
for env_file in "$root"/[0-9]*/environ; do
  [ -r "$env_file" ] || continue
  seen=$((seen + 1))
  set -f
  for entry in $(tr '\\0' '\\n' < "$env_file" 2>/dev/null); do
    case "$entry" in
      *=*) value=\${entry#*=} ;;
      *) continue ;;
    esac
    if [ "$(printf '%s' "$value" | hash_value)" = "$digest" ]; then
      echo found
      exit 0
    fi
  done
  set +f
done
if [ "$seen" -eq 0 ]; then
  echo no-environ
  exit 3
fi
echo clear`;

export const probeModelKey = async (
  cwd: string,
  container: string,
  digest: string,
): Promise<KeyProbe> => {
  const outcome = await runProcess(
    'docker',
    ['exec', container, 'sh', '-c', keyProbeScript, 'malm-probe', digest],
    { cwd, environment: process.env, timeoutMs: 60_000 },
  );
  const answer = outcome.stdout.trim();
  if (outcome.code === 0 && (answer === 'found' || answer === 'clear')) {
    return { kind: 'measured', found: answer === 'found' };
  }
  const reason =
    answer === 'no-sha256' ? 'the sandbox has no sha256sum' : `exit ${String(outcome.code)}`;
  return { kind: 'error', message: `Could not inspect ${container} (${reason}).` };
};

/** Wait until none of the suite's executions has a container left, then report the count. */
export const waitForNoSandboxes = async (
  cwd: string,
  executionIds: readonly string[],
  timeoutMs: number,
): Promise<number> => {
  const intervalMs = 5_000;
  const deadline = Date.now() + timeoutMs;
  const remaining = async () => {
    const counts = await Promise.all(
      executionIds.map(async (executionId) => (await listSandboxes(cwd, executionId)).length),
    );
    return counts.reduce((total, count) => total + count, 0);
  };
  let count = await remaining();
  while (count > 0 && Date.now() < deadline) {
    await sleep(intervalMs);
    count = await remaining();
  }
  return count;
};

/**
 * A hosted provider's sandboxes, by the one label Malm gives every trial and
 * that the controller records before the sandbox exists: `malm.io/execution`.
 */
export const listProviderSandboxes = async (
  apiKey: string,
  executionId: string,
): Promise<readonly string[]> => {
  const paginator = Sandbox.list({
    apiKey,
    limit: 100,
    query: { metadata: { [providerExecutionLabel]: executionId }, state: ['running'] },
  });
  const ids: string[] = [];
  while (paginator.hasNext) {
    const page = await paginator.nextItems({ apiKey });
    ids.push(...page.map((info) => info.sandboxId));
  }
  return ids;
};

/**
 * How the provider probe calls the script. E2B appends the command after every
 * shell argument, so `malm-probe` takes the `$0` slot and the digest becomes
 * `$1`, the argument the script reads.
 */
export const providerProbeShell = ['/bin/sh', '-c', keyProbeScript, 'malm-probe'] as const;

/**
 * Hash every process environment value inside one provider sandbox and report a
 * match. The digest is the only value that travels; the key never does. The
 * probe runs as root so it reads the agent's processes too.
 */
export const probeProviderKey = async (
  apiKey: string,
  sandboxId: string,
  digest: string,
): Promise<KeyProbe> => {
  let answer: string;
  let code: number;
  try {
    const sandbox = await Sandbox.connect(sandboxId, { apiKey });
    const result = await sandbox.commands.run(digest, {
      shell: providerProbeShell,
      user: 'root',
      timeoutMs: 60_000,
    });
    answer = result.stdout.trim();
    code = result.exitCode;
  } catch (error) {
    return {
      kind: 'error',
      message: `Could not inspect sandbox ${sandboxId} (${describeFailure(error)}).`,
    };
  }
  if (code === 0 && (answer === 'found' || answer === 'clear')) {
    return { kind: 'measured', found: answer === 'found' };
  }
  const reason = answer === 'no-sha256' ? 'the sandbox has no sha256sum' : `exit ${String(code)}`;
  return { kind: 'error', message: `Could not inspect sandbox ${sandboxId} (${reason}).` };
};

/** Wait until the provider holds none of the suite's sandboxes, then report the count. */
export const waitForNoProviderSandboxes = async (
  apiKey: string,
  executionIds: readonly string[],
  timeoutMs: number,
): Promise<number> => {
  const intervalMs = 5_000;
  const deadline = Date.now() + timeoutMs;
  const remaining = async () => {
    const counts = await Promise.all(
      executionIds.map(
        async (executionId) => (await listProviderSandboxes(apiKey, executionId)).length,
      ),
    );
    return counts.reduce((total, count) => total + count, 0);
  };
  let count = await remaining();
  while (count > 0 && Date.now() < deadline) {
    await sleep(intervalMs);
    count = await remaining();
  }
  return count;
};

const listSlashInfraVms = async (apiKey: string, executionId: string) =>
  (await listExecutionVms(apiKey, executionId)).map((vm) => vm.id);

/** Same probe script as E2B, run as root inside one SlashInfra VM. */
export const probeSlashInfraKey = async (
  apiKey: string,
  vmId: string,
  digest: string,
): Promise<KeyProbe> => {
  let result: { readonly code: number; readonly stdout: string };
  try {
    result = await runProbeInVm(apiKey, vmId, { script: keyProbeScript, digest });
  } catch (error) {
    return {
      kind: 'error',
      message: `Could not inspect sandbox ${vmId} (${describeFailure(error)}).`,
    };
  }
  if (result.code === 0 && (result.stdout === 'found' || result.stdout === 'clear')) {
    return { kind: 'measured', found: result.stdout === 'found' };
  }
  return {
    kind: 'error',
    message: `Could not inspect sandbox ${vmId} (exit ${String(result.code)}).`,
  };
};

/** Wait until SlashInfra holds none of the suite's VMs and no Harbor build VM, then report the count. */
export const waitForNoSlashInfraVms = async (
  apiKey: string,
  executionIds: readonly string[],
  timeoutMs: number,
): Promise<number> => {
  const deadline = Date.now() + timeoutMs;
  const remaining = async () => {
    const counts = await Promise.all([
      ...executionIds.map(async (id) => (await listSlashInfraVms(apiKey, id)).length),
      listVmsByLabel(apiKey, buildLabel).then((vms) => vms.length),
    ]);
    return counts.reduce((total, count) => total + count, 0);
  };
  let count = await remaining();
  while (count > 0 && Date.now() < deadline) {
    await sleep(5_000);
    count = await remaining();
  }
  return count;
};

/** Same probe script, run as root inside one Daytona sandbox. */
export const probeDaytonaKey = async (
  apiKey: string,
  sandboxId: string,
  digest: string,
): Promise<KeyProbe> => {
  let result: { readonly code: number; readonly stdout: string };
  try {
    result = await runProbeInSandbox(apiKey, sandboxId, { script: keyProbeScript, digest });
  } catch (error) {
    return {
      kind: 'error',
      message: `Could not inspect sandbox ${sandboxId} (${describeFailure(error)}).`,
    };
  }
  if (result.code === 0 && (result.stdout === 'found' || result.stdout === 'clear')) {
    return { kind: 'measured', found: result.stdout === 'found' };
  }
  return {
    kind: 'error',
    message: `Could not inspect sandbox ${sandboxId} (exit ${String(result.code)}).`,
  };
};

/**
 * Wait until Daytona holds none of the suite's sandboxes and no volume beyond
 * `baselineVolumes` (the volume ids held before the suite started; null when the key
 * cannot read volumes, so none are checked), then report the count.
 * Daytona sandboxes carry no execution label, so the count covers the whole suite run.
 */
export const waitForNoDaytonaLeftovers = async (
  apiKey: string,
  timeoutMs: number,
  baselineVolumes: ReadonlySet<string> | null,
): Promise<number> => {
  const deadline = Date.now() + timeoutMs;
  const remaining = async () =>
    (await listSuiteSandboxes(apiKey)).length +
    (baselineVolumes === null
      ? 0
      : ((await listVolumeIds(apiKey)) ?? []).filter((id) => !baselineVolumes.has(id)).length);
  let count = await remaining();
  while (count > 0 && Date.now() < deadline) {
    await sleep(5_000);
    count = await remaining();
  }
  return count;
};

/** How one sandbox kind is listed, probed for the model key and waited out. */
export type SandboxProbe = {
  /** The sandboxes of one execution: container names, or provider sandbox ids. */
  readonly list: (execution: string) => Promise<readonly string[]>;
  /** The sandboxes of one execution as attempts: a stopped trial's sandbox still counts. */
  readonly attempts: (execution: string) => Promise<readonly string[]>;
  readonly key: (sandbox: string, digest: string) => Promise<KeyProbe>;
  readonly waitForNone: (executions: readonly string[], timeoutMs: number) => Promise<number>;
  /** What this probe could not check, said plainly, once `waitForNone` has run; null when it checked everything. */
  readonly notChecked?: () => Promise<string | null>;
};

const e2bProbe = (apiKey: string): SandboxProbe => ({
  list: (execution) => listProviderSandboxes(apiKey, execution),
  attempts: (execution) => listProviderSandboxes(apiKey, execution),
  key: (sandboxId, digest) => probeProviderKey(apiKey, sandboxId, digest),
  waitForNone: (executions, timeoutMs) => waitForNoProviderSandboxes(apiKey, executions, timeoutMs),
});

const slashInfraProbe = (apiKey: string): SandboxProbe => ({
  list: (execution) => listSlashInfraVms(apiKey, execution),
  attempts: (execution) => listSlashInfraVms(apiKey, execution),
  key: (vmId, digest) => probeSlashInfraKey(apiKey, vmId, digest),
  waitForNone: (executions, timeoutMs) => waitForNoSlashInfraVms(apiKey, executions, timeoutMs),
});

/**
 * Daytona sandboxes carry no execution label, so an execution owns the suite
 * sandboxes that appear after the probe is first asked about it.
 * shortcut: a sandbox created before that first ask is missed, add a Malm label to the driver.
 */
const daytonaProbe = (apiKey: string): SandboxProbe => {
  const before = new Map<string, ReadonlySet<string>>();
  const baselineVolumes = listVolumeIds(apiKey).then((ids) => (ids === null ? null : new Set(ids)));
  baselineVolumes.catch(() => undefined); // a failure surfaces where the wait awaits it
  const own = async (execution: string, running: boolean): Promise<readonly string[]> => {
    const current = await listSuiteSandboxes(apiKey);
    const known = before.get(execution);
    if (known === undefined) {
      before.set(execution, new Set(current.map((sandbox) => sandbox.id)));
      return [];
    }
    return current
      .filter((sandbox) => !known.has(sandbox.id) && (!running || sandbox.state === 'started'))
      .map((sandbox) => sandbox.id);
  };
  return {
    list: (execution) => own(execution, true),
    attempts: (execution) => own(execution, false),
    key: (sandboxId, digest) => probeDaytonaKey(apiKey, sandboxId, digest),
    waitForNone: async (_executions, timeoutMs) =>
      waitForNoDaytonaLeftovers(apiKey, timeoutMs, await baselineVolumes),
    notChecked: async () => ((await baselineVolumes) === null ? volumesNotChecked : null),
  };
};

/** A hosted provider has a probe only where the suite has a module for its own API. */
const providerProbes = new Map<string, (apiKey: string) => SandboxProbe>([
  ['e2b', e2bProbe],
  ['slashinfra', slashInfraProbe],
  ['daytona', daytonaProbe],
]);

type ProbeTarget = { readonly name: string; readonly local: boolean };

export const hasProbe = (sandbox: ProbeTarget): boolean =>
  sandbox.local || providerProbes.has(sandbox.name);

/**
 * The probe for a sandbox. A local sandbox reads this machine's daemon; a
 * provider reads its own API with its key, which stays in memory and never
 * reaches an argument or a log.
 */
export const sandboxProbe = (
  sandbox: ProbeTarget,
  options: { readonly cwd: string; readonly providerKey: string | null },
): SandboxProbe => {
  const { cwd, providerKey } = options;
  if (sandbox.local) {
    return {
      list: (execution) => listSandboxes(cwd, execution),
      attempts: (execution) => listAttemptProjects(cwd, execution),
      key: (container, digest) => probeModelKey(cwd, container, digest),
      waitForNone: (executions, timeoutMs) => waitForNoSandboxes(cwd, executions, timeoutMs),
    };
  }
  const build = providerProbes.get(sandbox.name);
  if (build === undefined) {
    throw new Error(`The suite has no probe module for the ${sandbox.name} sandbox.`);
  }
  if (providerKey === null) {
    throw new Error(`The ${sandbox.name} sandbox needs its provider key to be probed.`);
  }
  return build(providerKey);
};
