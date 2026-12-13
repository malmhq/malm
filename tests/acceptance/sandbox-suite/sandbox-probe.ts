/**
 * Docker probes for one run: which trial containers exist, whether a trial's
 * processes carry the real model key, and whether anything was left running.
 *
 * Malm's trial containers carry the evaluation-run label, so only containers
 * from Malm runs are observed. The key probe sends only a SHA-256 digest into
 * the container and reads back one word, so the key value never enters the
 * sandbox and is never printed.
 */
import { createHash } from 'node:crypto';

import { runProcess } from './malm.ts';
import { sleep, trialContainerLabel } from './suite.ts';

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

/** Running containers of one Malm execution run, by name. */
export const listSandboxes = async (cwd: string): Promise<readonly string[]> => {
  const output = await docker(cwd, [
    'ps',
    '--filter',
    `label=${trialContainerLabel}`,
    '--filter',
    'status=running',
    '--format',
    '{{.Names}}',
  ]);
  return parseContainerNames(output);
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

/** Wait until no trial container is left, then report the final count. */
export const waitForNoSandboxes = async (
  cwd: string,
  timeoutMs: number,
  intervalMs = 5_000,
): Promise<number> => {
  const deadline = Date.now() + timeoutMs;
  let names = await listSandboxes(cwd);
  while (names.length > 0 && Date.now() < deadline) {
    await sleep(intervalMs);
    names = await listSandboxes(cwd);
  }
  return names.length;
};
