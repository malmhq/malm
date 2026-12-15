import { secretMatches, secretReferences } from '../secrets.ts';
import type { Transaction } from '../../database/connection.ts';
import { and, eq } from 'drizzle-orm';
import { secrets } from '../database/tables/secrets.ts';
import { evalAgentCredentialEnv, evalModelAgents, type EvalConfig } from '@malm/eval-contracts';
import type { ApiErrorCode } from '@malm/contracts';

export type CredentialBlocker = { code: ApiErrorCode; message: string; hint: string };
type SecretReference = ReturnType<typeof secretReferences>[number];
type SecretRow = Awaited<ReturnType<typeof secretRow>>;

const secretRow = async (client: Transaction, reference: SecretReference) => {
  const [row] =
    reference.id && reference.revision
      ? await client
          .select({
            status: secrets.status,
            check_status: secrets.check_status,
            name: secrets.name,
            use: secrets.use,
            auth: secrets.auth,
            destinations: secrets.destinations,
          })
          .from(secrets)
          .where(and(eq(secrets.id, reference.id), eq(secrets.revision, reference.revision)))
          .for('share')
      : [];
  return row;
};

const secretEnabled = (row: SecretRow | undefined, matches: boolean) =>
  matches &&
  row?.status === 'active' &&
  (row.auth.type === 'static' || row.check_status === 'authorized');

const secretCredential = (
  reference: SecretReference,
  row: SecretRow | undefined,
  matches: boolean,
) => ({
  reference: reference.secret,
  source: 'customer_secret' as const,
  configured: matches,
  enabled: secretEnabled(row, matches),
  purpose: 'product-test',
  configured_destination: row?.destinations.join(', ') ?? null,
  destination_authorization: 'not_checked' as const,
  live_access: 'not_checked' as const,
  delivery: 'not_checked' as const,
  secret: {
    name: reference.secret,
    revision: reference.revision ?? null,
    check_status: row?.check_status ?? 'not_checked',
  },
});

export const secretCredentials = async (client: Transaction, config: EvalConfig) => {
  const connected = [];
  const unsupported: CredentialBlocker[] = [];
  for (const reference of secretReferences(config)) {
    const row = await secretRow(client, reference);
    const matches = Boolean(row && secretMatches(row, reference, config));
    // An OAuth Secret can supply an HTTP MCP bearer token; secretMatches pinned its origin.
    if (matches && row?.auth.type !== 'static' && config.interface.kind !== 'mcp-http') {
      unsupported.push({
        code: 'EXECUTION_PROFILE_UNAVAILABLE',
        message: `Secret ${reference.secret} uses OAuth. Use a static Secret, or an OAuth Secret for an HTTP MCP server.`,
        hint: 'Replace it with a static Secret, or use an OAuth Secret only for an HTTP MCP server.',
      });
    }
    connected.push(secretCredential(reference, row, matches));
  }
  return { connected, unsupported };
};

export const environmentCredentials = (config: EvalConfig) => {
  const modelReferences = new Set(
    evalModelAgents(config).flatMap((agent) => {
      const key = evalAgentCredentialEnv(agent);
      if (key === undefined) {
        return [];
      }
      const reference = config.env?.[key];
      return [reference !== undefined && 'from_env' in reference ? reference.from_env : key];
    }),
  );
  const references = [
    ...new Set(
      Object.values(config.env ?? {}).flatMap((value) =>
        'from_env' in value ? [value.from_env] : [],
      ),
    ),
  ].sort();
  // A model key comes from the organization's `model` secret, so its env entry
  // is not a trial credential and never blocks a preview.
  return references
    .filter((reference) => !modelReferences.has(reference))
    .map((reference) => ({
      reference,
      source: 'organization_binding' as const,
      configured: false,
      enabled: false,
      purpose: null,
      configured_destination: null,
      destination_authorization: 'not_checked' as const,
      live_access: 'not_checked' as const,
      delivery: 'not_checked' as const,
    }));
};
