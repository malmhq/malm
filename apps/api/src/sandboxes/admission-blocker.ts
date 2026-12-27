import {
  isLocalSandbox,
  isSandboxProvider,
  sandboxProfile,
  sandboxProviderList,
  sandboxProvidersWhere,
  type SandboxProvider,
} from '@malm/contracts';
import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../database/connection.ts';
import { sandboxSelections } from '../evals/database/tables/sandbox-selections.ts';
import { secrets } from '../evals/database/tables/secrets.ts';
import { readSavedSandbox, refusedSandboxBlocker } from './service.ts';

/** The blocker for an eval that asks for Docker on a provider that cannot run it. */
export const dockerSandboxBlocker = (provider: string) => {
  if (isSandboxProvider(provider) && sandboxProfile(provider).runsDocker) {
    return undefined;
  }
  const supported = sandboxProvidersWhere((profile) => profile.runsDocker);
  return {
    code: 'SANDBOX_DOCKER_UNSUPPORTED' as const,
    message: `The ${provider} sandbox cannot run Docker inside a trial. environment.docker works on ${sandboxProviderList(supported)}.`,
    hint: `Run malm sandboxes use <${supported.join('|')}> --secret <name>, or remove environment.docker from eval.json.`,
    fix: { command: 'malm sandboxes list', actor: 'agent' as const },
  };
};

/** A hosted sandbox cannot start once its secret is disabled or gone. */
const missingSecretBlocker = async (client: Transaction, orgId: string) => {
  const { provider } = await readSavedSandbox(client, orgId);
  if (!isSandboxProvider(provider) || isLocalSandbox(provider)) {
    return undefined;
  }
  const [row] = await client
    .select({ status: secrets.status })
    .from(sandboxSelections)
    .innerJoin(secrets, eq(secrets.id, sandboxSelections.secret_id))
    .where(and(eq(sandboxSelections.org_id, orgId), eq(secrets.org_id, orgId)));
  if (row?.status === 'active') {
    return undefined;
  }
  return {
    code: 'SANDBOX_SECRET_REQUIRED' as const,
    message: `The ${provider} sandbox has no active sandbox secret.`,
    hint: `Add one with malm secrets add <name> --use sandbox, then run malm sandboxes use ${provider} --secret <name>.`,
    fix: { command: `malm secrets add ${provider} --use sandbox`, actor: 'user' as const },
  };
};

/** Why the organization's sandbox cannot run this eval, checked before any sandbox exists. */
export const sandboxAdmissionBlocker = async (
  client: Transaction,
  { orgId, refused }: { orgId: string; refused: readonly SandboxProvider[] },
  { docker }: { docker?: boolean | undefined },
) => {
  const { provider } = await readSavedSandbox(client, orgId);
  return (
    refusedSandboxBlocker(provider, refused) ??
    (docker ? dockerSandboxBlocker(provider) : undefined) ??
    (await missingSecretBlocker(client, orgId))
  );
};
