/**
 * Daytona's REST API for the suite: find the trial's sandboxes, run the key
 * probe inside one, and list what the account still holds. Endpoints and
 * fields: https://www.daytona.io/docs/openapi.json (sandboxes and volumes) and
 * https://www.daytona.io/docs/toolbox-openapi.json (process execute). The API
 * key stays in memory and travels only as a bearer header, never in a URL,
 * argument or log.
 *
 * Harbor's Daytona driver labels each sandbox `harbor.session_id` with
 * `<trial>__a<attempt>__env`, a name that repeats across executions, and Malm
 * applies no labels of its own through the generic driver. So a sandbox belongs
 * to the suite when its session label has that shape and it was created after
 * this process started; the suite runs its executions one at a time.
 */
import {
  daytonaExecuteSchema,
  daytonaSandboxPageSchema,
  daytonaVolumesSchema,
} from './suite.schema.ts';

const apiUrl = (process.env['DAYTONA_API_URL'] ?? 'https://app.daytona.io/api').replace(/\/$/u, '');

export const sessionLabel = 'harbor.session_id';
const trialSession = /^scenario-.+__a\d+__env$/u;
const suiteStart = Date.now();

export type DaytonaSandbox = {
  readonly id: string;
  readonly state: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly createdAt: number;
  readonly toolboxProxyUrl: string | null;
};
export type DaytonaVolume = { readonly id: string; readonly name: string; readonly state: string };

const get = async (apiKey: string, path: string): Promise<unknown> => {
  const response = await fetch(`${apiUrl}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) {
    throw new Error(
      `Daytona refused ${path.split('?')[0] ?? path} (HTTP ${String(response.status)}).`,
    );
  }
  return response.json();
};

/** Every sandbox the account holds, in any state, across all pages. */
export const listAllSandboxes = async (apiKey: string): Promise<readonly DaytonaSandbox[]> => {
  const sandboxes: DaytonaSandbox[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: '200' });
    if (cursor !== null) {
      query.set('cursor', cursor);
    }
    const page = daytonaSandboxPageSchema.parse(await get(apiKey, `/sandbox?${query.toString()}`));
    sandboxes.push(
      ...page.items.map((item) => ({
        id: item.id,
        state: item.state ?? 'unknown',
        labels: item.labels ?? {},
        createdAt: Date.parse(item.createdAt ?? ''),
        toolboxProxyUrl: item.toolboxProxyUrl ?? null,
      })),
    );
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
  return sandboxes;
};

/** Every volume the account holds that is not already deleted. */
export const listAllVolumes = async (apiKey: string): Promise<readonly DaytonaVolume[]> =>
  daytonaVolumesSchema
    .parse(await get(apiKey, '/volumes'))
    .filter((volume) => volume.state !== 'deleted');

const isSuiteSandbox = (sandbox: DaytonaSandbox): boolean =>
  trialSession.test(sandbox.labels[sessionLabel] ?? '') && sandbox.createdAt >= suiteStart;

/** The suite's sandboxes in any state short of destroyed. */
export const listSuiteSandboxes = async (apiKey: string): Promise<readonly DaytonaSandbox[]> =>
  (await listAllSandboxes(apiKey)).filter(
    (sandbox) => isSuiteSandbox(sandbox) && sandbox.state !== 'destroyed',
  );

/** Ids of the volumes still held, prefixed so they never read as sandbox ids. */
export const listVolumeIds = async (apiKey: string): Promise<readonly string[]> =>
  (await listAllVolumes(apiKey)).map((volume) => `volume:${volume.id}`);

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** Run the script as root (through sudo when the toolbox user is not root); the digest is the only value sent. */
export const runProbeInSandbox = async (
  apiKey: string,
  sandboxId: string,
  probe: { readonly script: string; readonly digest: string },
): Promise<{ readonly code: number; readonly stdout: string }> => {
  const proxy =
    (await listAllSandboxes(apiKey)).find((entry) => entry.id === sandboxId)?.toolboxProxyUrl ??
    null;
  if (proxy === null) {
    throw new Error(`Daytona has no reachable sandbox ${sandboxId}.`);
  }
  const command =
    `S=; [ "$(id -u)" = 0 ] || S="sudo -n"; ` +
    `$S sh -c ${shellQuote(probe.script)} malm-probe ${shellQuote(probe.digest)}`;
  const response = await fetch(`${proxy}/${encodeURIComponent(sandboxId)}/process/execute`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ command, timeout: 60 }),
  });
  if (!response.ok) {
    throw new Error(`Daytona refused the probe (HTTP ${String(response.status)}).`);
  }
  const outcome = daytonaExecuteSchema.parse(await response.json());
  return { code: outcome.exitCode, stdout: outcome.result.trim() };
};
