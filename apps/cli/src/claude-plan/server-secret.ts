import { required } from '../server/failures.ts';
import { k3dTarget, serverNamespace } from '../server/lifecycle/names.ts';
import { kubectlContainer } from '../server/lifecycle/tools.ts';
import type { runProcess } from '../server/process.ts';

type Run = typeof runProcess;

/**
 * The server-side copy of the Claude plan token, in the release namespace only.
 * Trial pods never mount it; they get the per-execution Secret `eval execute` creates.
 */
export const claudePlanSecret = { name: 'malm-claude-plan', key: 'oauth-token' } as const;

export const claudePlanSecretExists = async (run: Run): Promise<boolean> =>
  required(
    await run([
      ...kubectlContainer(serverNamespace, { target: k3dTarget() }),
      'get',
      'secret',
      claudePlanSecret.name,
      '--ignore-not-found',
      '--output',
      'name',
    ]),
    'AI_PROVIDER_SECRET_FAILED',
    'kubectl could not check the Claude plan Secret.',
    'Check the cluster connection, then run the same command again.',
  ).stdout.trim() !== '';
