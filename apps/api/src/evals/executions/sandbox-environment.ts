import { sandboxProfile } from '@malm/contracts';
import type { EvalConfig } from '@malm/eval-contracts';
import type { Transaction } from '../../database/connection.ts';
import { readSandboxSelection } from '../../sandboxes/service.ts';
import type { CredentialBlocker } from './credentials.ts';

/** The selected provider overwrites its own credential names in every trial, so an eval cannot set them. */
export const sandboxEnvironmentBlockers = async (
  client: Transaction,
  orgId: string,
  config: EvalConfig,
): Promise<CredentialBlocker[]> => {
  const { provider } = await readSandboxSelection(client, orgId);
  const reserved = sandboxProfile(provider).credentials.filter(
    ({ name }) => config.env?.[name] !== undefined,
  );
  return reserved.map(({ name }) => ({
    code: 'SANDBOX_ENV_RESERVED',
    message: `The ${provider} sandbox sends its own ${name} into every trial, so eval.json cannot set env.${name}.`,
    hint: `Remove env.${name} from eval.json, or run malm sandboxes use docker to choose a sandbox that does not use it.`,
  }));
};
