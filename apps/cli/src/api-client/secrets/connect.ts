import type { Command } from 'commander';
import { secretNameSchema } from '@malm/contracts';
import { CliError } from '../../errors.ts';
import type { OutputMode } from '../../presentation.ts';
import { registerConnect, type AccountOptions } from '../connect.ts';
import { selectSecret } from './client.ts';

export const registerSecretConnect = (
  command: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  registerConnect(
    command,
    {
      kind: 'secret',
      words: ['secrets', 'connect'],
      argument: 'name',
      description:
        'Have the person add a trial secret in their browser: the value and the HTTPS addresses of the product, each as https://host with no path. Prints the page; --wait blocks until it is saved',
      checkName: (name) => {
        if (!secretNameSchema.safeParse(name).success) {
          throw new CliError({
            code: 'SECRET_INPUT_INVALID',
            message: 'The secret name is invalid.',
            hint: 'Use lowercase letters, digits and dashes, starting with a letter; never the value itself.',
          });
        }
      },
      page: (name) => `/settings/secrets?add=${name}`,
      state: async (account, name) => {
        const found = await selectSecret(account, name);
        if (found?.status !== 'active') {
          return { status: 'pending' };
        }
        if (found.use !== 'trial') {
          throw new CliError({
            code: 'SECRET_INPUT_INVALID',
            message: `${name} is already a ${found.use} secret, not a trial secret.`,
            hint: 'Choose another name.',
          });
        }
        return { status: 'connected' };
      },
    },
    { accountOptions, mode },
  );
};
