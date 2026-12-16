import { mkdtemp, rm } from 'node:fs/promises';
import { controllerConfig } from './config.fixture.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { InvariantError } from '@malm/contracts';
import { describeControllerFailure } from './diagnostics.ts';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(
    join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'malm-errors-'),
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

test('a launch failure keeps a stable code and one bounded control-stripped cause', () => {
  const config = configFor(root);
  const staging = Object.assign(
    new Error('Child input staging failed\n\u001b' + config.CONTROLLER_DATABASE_URL),
    { code: 'CHILD_STAGING_FAILED' },
  );
  expect(describeControllerFailure(config, staging)).toStrictEqual({
    code: 'CHILD_STAGING_FAILED',
    message: 'Child input staging failed [redacted]',
    next: 'Retry the execution. If it repeats, inspect the controller diagnostic receipt for this trial.',
  });
  expect(describeControllerFailure(config, new Error('x'.repeat(600))).message.length).toBe(512);
  expect(describeControllerFailure(config, new Error('unclassified'))).toStrictEqual({
    code: 'CONTROLLER_LAUNCH_FAILED',
    message: 'unclassified',
    next: 'Inspect the controller diagnostic receipt for this trial, fix the named cause, then retry the execution.',
  });
  expect(describeControllerFailure(config, new InvariantError('broken'))).toStrictEqual({
    code: 'CONTROLLER_LAUNCH_FAILED',
    message: 'broken',
    next: 'Inspect the controller diagnostic receipt for this trial, fix the named cause, then retry the execution.',
  });
});

test('a flag such as LOCAL_PLAN_SECRETS=1 does not redact every digit in a diagnostic', () => {
  const config = { ...configFor(root), LOCAL_PLAN_SECRETS: '1' as const };
  expect(describeControllerFailure(config, new Error('main.js:16492 failed')).message).toBe(
    'main.js:16492 failed',
  );
});
