import type { ProviderControlRequest, Sandbox } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { sandbox } from './sandbox/adapter.ts';
import { removeProviderKeyFile } from './sandbox/provider-profile.ts';

/** Remove a provider sandbox by its reported identity, or by the intent's own labels. */
export const removeProviderSandbox = async (
  config: ExecutionControllerConfig,
  operation: ProviderControlRequest,
  recorded: Sandbox | null,
) => {
  if (recorded) {
    await sandbox.release(config, operation, { sandbox: recorded, acknowledgementSha256: null });
    return recorded.id;
  }
  const observed = await sandbox.observe(config, operation);
  if (observed.state === 'absent') {
    await removeProviderKeyFile(config, operation.key_file);
    return null;
  }
  await sandbox.release(config, operation, {
    sandbox: observed.sandbox,
    acknowledgementSha256: null,
  });
  return observed.sandbox.id;
};
