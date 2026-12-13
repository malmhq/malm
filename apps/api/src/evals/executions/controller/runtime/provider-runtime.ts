import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { readControllerSandboxSelection } from '../sandbox/selection.ts';
import {
  readProviderModelSecret,
  readSandboxProviderKey,
  sandboxProviderProfile,
  writeProviderKeyFile,
} from '../sandbox/provider-profile.ts';
import type { RuntimeMember } from './members.ts';
import { prepareProviderLaunch } from './provider.ts';
import type { ProviderRuntime, RuntimeSession } from './session.ts';

/**
 * A provider run holds exactly one attempt and records its intent before Harbor may
 * create anything. The key is read here, written root-only for the helper, and kept in
 * this process; it never enters a stored record.
 */
export const prepareProviderRuntime = async ({
  config,
  pool,
  scope,
  shutdown,
  member,
  launchSecretValues,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  scope: ControllerScope;
  shutdown: AbortSignal;
  member: RuntimeMember;
  launchSecretValues: string[];
}): Promise<ProviderRuntime> => {
  const selection = await readControllerSandboxSelection(pool, scope.org_id);
  const profile = sandboxProviderProfile(selection.provider);
  const key =
    profile.keyEnv === null
      ? ''
      : await readSandboxProviderKey({ config, pool, orgId: scope.org_id, selection });
  const modelSecret =
    profile.modelKey === 'secret'
      ? await readProviderModelSecret(pool, scope.org_id, [member.agent])
      : undefined;
  if (key) {
    // The provider key enters the runtime child's environment, so redact it from any exit.
    launchSecretValues.push(key);
  }
  const keyFile = await writeProviderKeyFile(member.root, key);
  const launch = await prepareProviderLaunch({
    config,
    pool,
    scope,
    root: member.root,
    signal: shutdown,
    provider: selection.provider,
    keyFile,
    work: member.work,
  });
  member.launch = launch;
  return {
    name: selection.provider,
    environment: profile.environment,
    keyEnv: profile.keyEnv,
    key,
    labels: launch.intent.labels,
    ...(modelSecret ? { modelSecret } : {}),
  };
};

/** A provider that never starts a sandbox fails with its own code instead of a silent wait. */
export const withProviderStartDeadline = <T>(
  session: RuntimeSession,
  work: Promise<T>,
  timeoutSec: number,
): Promise<T> =>
  new Promise((resolve, reject) => {
    const expire = () => {
      const timeout = new ControllerOperationError(
        'SANDBOX_START_TIMEOUT',
        'The sandbox provider did not start a sandbox in time, so the launch was stopped.',
      );
      session.fail(timeout);
      reject(timeout);
    };
    const timer = setTimeout(expire, timeoutSec * 1000);
    session.providerStarted = () => {
      clearTimeout(timer);
    };
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
