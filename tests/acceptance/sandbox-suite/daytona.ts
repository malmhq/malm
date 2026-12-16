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
 * this process started (Daytona filters on `createdAtAfter`, so the local clock
 * is never compared with a sandbox timestamp); the suite runs its executions
 * one at a time.
 * shortcut: another Harbor run on the same Daytona account could match the
 * label, the live run uses a dedicated account window.
 */
import {
  daytonaExecuteSchema,
  daytonaSandboxPageSchema,
  daytonaVolumesSchema,
} from './suite.schema.ts';

const apiUrl = (process.env['DAYTONA_API_URL'] ?? 'https://app.daytona.io/api').replace(/\/$/u, '');
const apiHost = new URL(apiUrl).hostname;
if (!apiUrl.startsWith('https://')) {
  throw new Error(`DAYTONA_API_URL must use https, got host ${apiHost}.`);
}

// shortcut: the registrable domain is the last two labels, wrong for suffixes like co.uk, add a public-suffix list if Daytona moves there.
const registrableDomain = (host: string) => host.split('.').slice(-2).join('.');

export const sessionLabel = 'harbor.session_id';
const trialSession = /^scenario-.+__a\d+__env$/u;
const suiteStart = new Date();

export type DaytonaSandbox = {
  readonly id: string;
  readonly state: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly toolboxProxyUrl: string | null;
};
export type DaytonaVolume = { readonly id: string; readonly name: string; readonly state: string };

/** The key goes only to the API host or a toolbox proxy under the same registrable domain, over https. */
const checkedProxy = (proxyUrl: string): string => {
  const { protocol, hostname } = new URL(proxyUrl);
  if (protocol !== 'https:' || registrableDomain(hostname) !== registrableDomain(apiHost)) {
    throw new Error(`Refusing to send the Daytona key to toolbox proxy host ${hostname}.`);
  }
  return proxyUrl.replace(/\/$/u, '');
};

/** `forbidden` is returned for a 403 only when the caller says it can carry on without the answer. */
const get = async (
  apiKey: string,
  path: string,
  forbidden?: typeof volumesNotChecked,
): Promise<unknown> => {
  const response = await fetch(`${apiUrl}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (response.status === 403 && forbidden !== undefined) {
    return forbidden;
  }
  if (!response.ok) {
    throw new Error(
      `Daytona refused ${path.split('?')[0] ?? path} (HTTP ${String(response.status)}).`,
    );
  }
  return response.json();
};

/** Every sandbox the account holds, in any state, across all pages; `createdAfter` is filtered by Daytona. */
export const listAllSandboxes = async (
  apiKey: string,
  createdAfter?: Date,
): Promise<readonly DaytonaSandbox[]> => {
  const sandboxes: DaytonaSandbox[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: '200' });
    if (cursor !== null) {
      query.set('cursor', cursor);
    }
    if (createdAfter !== undefined) {
      query.set('createdAtAfter', createdAfter.toISOString());
    }
    const page = daytonaSandboxPageSchema.parse(await get(apiKey, `/sandbox?${query.toString()}`));
    sandboxes.push(
      ...page.items.map((item) => ({
        id: item.id,
        state: item.state ?? 'unknown',
        labels: item.labels ?? {},
        toolboxProxyUrl: item.toolboxProxyUrl ?? null,
      })),
    );
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
  return sandboxes;
};

/** Said wherever volumes go unchecked: a key without read:volumes gets a 403 on /volumes. */
export const volumesNotChecked = 'volumes not checked: the key lacks read:volumes';

/** Every volume the account holds that is not already deleted, or null when the key cannot read volumes. */
export const listAllVolumes = async (apiKey: string): Promise<readonly DaytonaVolume[] | null> => {
  const body = await get(apiKey, '/volumes', volumesNotChecked);
  return body === volumesNotChecked
    ? null
    : daytonaVolumesSchema.parse(body).filter((volume) => volume.state !== 'deleted');
};

/** The suite's sandboxes in any state short of destroyed. */
export const listSuiteSandboxes = async (apiKey: string): Promise<readonly DaytonaSandbox[]> =>
  (await listAllSandboxes(apiKey, suiteStart)).filter(
    (sandbox) =>
      trialSession.test(sandbox.labels[sessionLabel] ?? '') && sandbox.state !== 'destroyed',
  );

/** Ids of the volumes still held, prefixed so they never read as sandbox ids. */
export const listVolumeIds = async (apiKey: string): Promise<readonly string[] | null> =>
  (await listAllVolumes(apiKey))?.map((volume) => `volume:${volume.id}`) ?? null;

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** Run the script as root (through sudo when the toolbox user is not root); the digest is the only value sent. */
export const runProbeInSandbox = async (
  apiKey: string,
  sandboxId: string,
  probe: { readonly script: string; readonly digest: string },
): Promise<{ readonly code: number; readonly stdout: string }> => {
  const found = (await listAllSandboxes(apiKey)).find((entry) => entry.id === sandboxId);
  if (found?.toolboxProxyUrl == null) {
    throw new Error(`Daytona has no reachable sandbox ${sandboxId}.`);
  }
  const proxy = checkedProxy(found.toolboxProxyUrl);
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
  // The toolbox spec marks exitCode optional; an omitted zero is how a Go server encodes success.
  return { code: outcome.exitCode ?? 0, stdout: outcome.result.trim() };
};
