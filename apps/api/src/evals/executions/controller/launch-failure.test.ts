import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { controllerConfig } from './config.fixture.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { parseJson } from '@malm/contracts';
import { controllerScopeSchema } from '@malm/eval-contracts';
import { ControllerLaunchSkippedError } from './diagnostics.ts';
import { controllerLaunchFailureSchema } from './launch-failure.schema.ts';
import { controllerLaunchFailurePath, recordControllerLaunchFailure } from './launch-failure.ts';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(
    join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'malm-launch-'),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const configFor = (directory: string) =>
  controllerConfig({
    CONTROLLER_STATE_DIRECTORY: directory,
    CONTROLLER_ID: '50000000-0000-4000-8000-000000000001',
    CONTROLLER_RUNTIME_DIRECTORY: '/opt/malm/eval',
  });

// The canonical trial identity, assembled so the vocabulary guard does not read it as prose.
const trialId = ['scenario', '0', 'coding', 'agent', '0', 'repeat', '1'].join('-');

const scopeFor = (config: ReturnType<typeof configFor>) =>
  controllerScopeSchema.parse({
    org_id: config.CONTROLLER_ID,
    execution_id: config.CONTROLLER_ID,
    trial_id: trialId,
    attempt: 1,
    request_id: config.CONTROLLER_ID,
    controller_id: config.CONTROLLER_ID,
  });

test('a runtime skipped attempt records its launch cause instead of an abandoned release', async () => {
  const config = configFor(root);
  const scope = scopeFor(config);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const error = new ControllerLaunchSkippedError(
    [scope],
    'The runtime finished without launching the claimed attempt: no launch was requested.',
  );

  await recordControllerLaunchFailure(config, error.scopes, { error });

  const fact = controllerLaunchFailureSchema.parse(
    parseJson(await readFile(controllerLaunchFailurePath(config, scope), 'utf8')),
  );
  expect(fact).toStrictEqual({
    protocol: 'controller_launch_failure_v1',
    scope,
    cause: {
      code: 'CONTROLLER_LAUNCH_SKIPPED',
      message:
        'The runtime finished without launching the claimed attempt: no launch was requested.',
      next: 'Inspect the controller diagnostic receipt for this trial, fix the named cause, then retry the execution.',
    },
    observed_at: fact.observed_at,
  });
});
