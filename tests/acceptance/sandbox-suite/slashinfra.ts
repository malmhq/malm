/**
 * SlashInfra's HTTP API for the suite: list VMs by label and run the key probe
 * inside one. It mirrors the endpoints the Harbor module uses. The API key
 * stays in memory and travels only as HTTP basic credentials to the token
 * endpoint, never in a URL, argument or log.
 */
import { pageSchema, tokenSchema, vmSchema } from './suite.schema.ts';
import { providerExecutionLabel } from './suite.ts';

const apiUrl = (process.env['SI_API_URL'] ?? 'https://api.slashinfra.com').replace(/\/$/u, '');
const authUrl = (process.env['SI_AUTH_URL'] ?? 'https://auth.slashinfra.com').replace(/\/$/u, '');

/** Harbor labels the VMs it builds an image on with this; none may outlive a run. */
export const buildLabel = { key: 'harbor_build', value: 'true' } as const;

type Vm = {
  readonly id: string;
  readonly url: string;
  readonly labels?: Readonly<Record<string, string>> | null | undefined;
};

/** Like the official SDK: an optional `si_` prefix, then client id and secret split at the first dot. */
const credentials = (apiKey: string): string => {
  const [clientId = '', ...rest] = apiKey.replace(/^si_/u, '').split('.');
  const secret = rest.join('.');
  if (clientId === '' || secret === '') {
    throw new Error('The SlashInfra key is not in the form si_<client id>.<secret>.');
  }
  return `${clientId}:${secret}`;
};

const token = async (apiKey: string, resource: string, subject?: string): Promise<string> => {
  const form =
    subject === undefined
      ? new URLSearchParams({ grant_type: 'client_credentials', resource })
      : new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
          subject_token: subject,
          subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
          resource,
        });
  const response = await fetch(`${authUrl}/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(credentials(apiKey)).toString('base64')}` },
    body: form,
  });
  if (!response.ok) {
    throw new Error(`SlashInfra refused the token request (HTTP ${String(response.status)}).`);
  }
  return tokenSchema.parse(await response.json()).access_token;
};

/** Every VM carrying the label, any state. */
export const listVmsByLabel = async (
  apiKey: string,
  label: { readonly key: string; readonly value: string },
): Promise<readonly Vm[]> => {
  const bearer = await token(apiKey, apiUrl);
  const vms: Vm[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: '200', [`label.${label.key}`]: label.value });
    if (cursor !== null) {
      query.set('cursor', cursor);
    }
    const response = await fetch(`${apiUrl}/svms?${query.toString()}`, {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    if (!response.ok) {
      throw new Error(`SlashInfra refused the VM list (HTTP ${String(response.status)}).`);
    }
    const page = pageSchema.parse(await response.json());
    vms.push(...page.svms);
    cursor = page.next_cursor;
  } while (cursor !== null);
  return vms;
};

export const listExecutionVms = async (apiKey: string, executionId: string) =>
  listVmsByLabel(apiKey, { key: providerExecutionLabel, value: executionId });

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** Run `sudo sh -c script malm-probe digest` in the VM; the digest is the only value sent. */
export const runProbeInVm = async (
  apiKey: string,
  vmId: string,
  probe: { readonly script: string; readonly digest: string },
): Promise<{ readonly code: number; readonly stdout: string }> => {
  const apiToken = await token(apiKey, apiUrl);
  const found = await fetch(`${apiUrl}/svms/${encodeURIComponent(vmId)}`, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });
  if (!found.ok) {
    throw new Error(`SlashInfra has no VM ${vmId} (HTTP ${String(found.status)}).`);
  }
  const origin = new URL(vmSchema.parse(await found.json()).url).origin;
  const bearer = await token(apiKey, origin, apiToken);
  const body = `sudo sh -c ${shellQuote(probe.script)} malm-probe ${shellQuote(probe.digest)}`;
  const response = await fetch(`${origin}/bin/bash?timeout=60`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}` },
    body,
  });
  return {
    code: Number(response.headers.get('x-exit-code') ?? '1'),
    stdout: (await response.text()).trim(),
  };
};
