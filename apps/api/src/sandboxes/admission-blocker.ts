import {
  isSandboxProvider,
  sandboxProfile,
  sandboxProviderList,
  sandboxProvidersWhere,
  type SandboxProvider,
} from '@malm/contracts';
import type { Transaction } from '../database/connection.ts';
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
    (docker ? dockerSandboxBlocker(provider) : undefined)
  );
};
