import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { EvaluationError } from './execution/errors.ts';
import { readWorkflowEnvironment } from './workflow-environment.ts';

test('an unreadable .env reports the workflow directory as its path', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-env-'));
  onTestFinished(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  await symlink('/etc/hosts', join(directory, '.env'));
  const error = await readWorkflowEnvironment(directory, {}).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(EvaluationError);
  expect(error instanceof EvaluationError ? error.detail : undefined).toMatchObject({
    code: 'EVAL_ENVIRONMENT_FILE_UNREADABLE',
    context: { path: directory },
  });
});
