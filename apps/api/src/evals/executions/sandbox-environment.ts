import { sandboxProfile } from '@malm/contracts';
import type { SandboxSelection } from '@malm/contracts';
import type { EvalConfig } from '@malm/eval-contracts';
import type { Transaction } from '../../database/connection.ts';
import { readSandboxSelection } from '../../sandboxes/service.ts';
import type { CredentialBlocker } from './credentials.ts';

/** The names in the eval's env that the selected provider uses for its own credential. */
export const reservedSandboxEnvironment = (
  provider: SandboxSelection['provider'],
  config: EvalConfig,
) =>
  sandboxProfile(provider)
    .credentials.map(({ name }) => name)
    .filter((name) => config.env?.[name] !== undefined);

export const sandboxEnvironmentMessage = (provider: SandboxSelection['provider'], name: string) =>
  `The ${provider} sandbox uses ${name} for its own credential, so eval.json cannot set env.${name}.`;

export const sandboxEnvironmentHint = (name: string) =>
  `Remove env.${name} from eval.json, or run malm sandboxes use docker to choose a sandbox that does not use it.`;

/** The provider uses its own credential names, and the launch overwrites an eval's value for them, so an eval cannot set them. */
export const sandboxEnvironmentBlockers = async (
  client: Transaction,
  orgId: string,
  config: EvalConfig,
): Promise<CredentialBlocker[]> => {
  const { provider } = await readSandboxSelection(client, orgId);
  return reservedSandboxEnvironment(provider, config).map((name) => ({
    code: 'SANDBOX_ENV_RESERVED',
    message: sandboxEnvironmentMessage(provider, name),
    hint: sandboxEnvironmentHint(name),
  }));
};
