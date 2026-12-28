/**
 * A controller restarted while it saves a finished trial's evidence: the trial runs
 * again and the run completes. Object storage is paused so that the save cannot end
 * before the restart. The sealed capture folder is read-only, which a Docker Desktop
 * bind mount enforces even for the controller's root user.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, expect, test } from 'vitest';

import { serviceContainer } from './support/lifecycle.ts';
import {
  executeEval,
  setupWaitingCanary,
  trialSandboxes,
  waitFor,
  watchExecution,
} from './support/runs.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

const docker = promisify(execFile);

let stack: Stack | undefined;

afterAll(async () => {
  await stack?.saveLogs();
  await stack?.dispose();
});

/** The controller's state is on the host, but on Linux only root may look inside it. */
const sealedCapture = async (container: string) => {
  const { stdout } = await docker('docker', [
    'exec',
    container,
    'sh',
    '-c',
    'find "$CONTROLLER_STATE_DIRECTORY" -path "*/capture/sealed/manifest.json"',
  ]);
  return stdout.trim() === '' ? undefined : true;
};

test('a controller restarted while saving evidence runs the trial again', async () => {
  stack = await startStack();
  const { account } = stack;
  expect((await addPlaceholderModelSecret(account)).code).toBe(0);
  const evaluation = await setupWaitingCanary(account);
  const execution = await executeEval(account, evaluation);
  await waitFor(
    'the agent to start',
    async () => (await trialSandboxes()).some(([run]) => run === execution) || undefined,
    600_000,
  );
  const storage = await serviceContainer(account.project, 'object-store');
  const controller = await serviceContainer(account.project, 'controller');
  await docker('docker', ['pause', storage]);
  try {
    await waitFor('the sealed capture', () => sealedCapture(controller), 600_000);
    await docker('docker', ['restart', controller]);
  } finally {
    await docker('docker', ['unpause', storage]);
  }
  const watched = await watchExecution(account, execution);
  expect(watched.envelope.data).toMatchObject({ execution: { status: 'completed' } });
});
