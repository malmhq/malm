/**
 * A controller restarted while it saves a finished trial's evidence. Before the capture is
 * applied the trial runs again; after it, the same attempt is released. Either way the run
 * completes. The sealed capture folder is read-only, which a Docker Desktop bind mount
 * enforces even for the controller's root user.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { serviceContainer } from './support/lifecycle.ts';
import {
  downloadEvidence,
  evidenceProblems,
  executeEval,
  setupCanary,
  setupWaitingCanary,
  trialSandboxes,
  waitFor,
  watchExecution,
} from './support/runs.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

const docker = promisify(execFile);

let stack: Stack | undefined;

beforeAll(async () => {
  stack = await startStack();
  expect((await addPlaceholderModelSecret(stack.account)).code).toBe(0);
});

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
  expect.assert(stack);
  const { account } = stack;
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

/** Run one statement on the server's own database and return the rows it prints. */
const query = async (container: string, statement: string) => {
  const { stdout } = await docker('docker', [
    'exec',
    container,
    'psql',
    '-U',
    'malm_migrator',
    '-d',
    'malm',
    '-v',
    'ON_ERROR_STOP=1',
    '-tAc',
    statement,
  ]);
  return stdout.trim();
};

test('a controller restarted between applying and releasing a capture keeps it', async () => {
  expect.assert(stack);
  const { account } = stack;
  const database = await serviceContainer(account.project, 'postgresql');
  const controller = await serviceContainer(account.project, 'controller');
  const evaluation = await setupCanary(account, 'claude-cli-npm');
  // The release is the one write refused, so the applied capture waits for it.
  await query(
    database,
    `CREATE FUNCTION public.hold_release() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN RAISE EXCEPTION 'release held by the test'; END $$;
     CREATE TRIGGER hold_release BEFORE UPDATE ON malm.attempts FOR EACH ROW
       WHEN (OLD.released_at IS NULL AND NEW.released_at IS NOT NULL)
       EXECUTE FUNCTION public.hold_release()`,
  );
  let execution: string;
  try {
    execution = await executeEval(account, evaluation);
    await waitFor(
      'the applied capture',
      async () =>
        (await query(
          database,
          `SELECT 1 FROM malm.attempts WHERE execution_id='${execution}'
             AND capture->>'state'='applied' AND released_at IS NULL`,
        )) === '1' || undefined,
      600_000,
    );
    await docker('docker', ['restart', controller]);
  } finally {
    await query(database, 'DROP TRIGGER hold_release ON malm.attempts');
  }
  const watched = await watchExecution(account, execution);
  expect(watched.envelope.data).toMatchObject({ execution: { status: 'completed' } });
  // The same attempt, not a second run of it, with all of its evidence.
  expect(
    await query(
      database,
      `SELECT attempt, status, capture->>'state', released_at IS NOT NULL
         FROM malm.attempts WHERE execution_id='${execution}'`,
    ),
  ).toBe('1|completed|applied|t');
  const { output } = await downloadEvidence(account, { evaluation, execution }, 'released');
  expect(await evidenceProblems(output)).toStrictEqual([]);
});
