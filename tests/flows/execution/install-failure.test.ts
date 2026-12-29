import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evalConfigSchema } from '@malm/eval-contracts';
import { expect, onTestFinished, test, vi } from 'vitest';
import { localPreparationReplySchema } from '../../../apps/api/src/evals/executions/controller/preparation/local.schema.ts';
import { preparationUserCause } from '../../../apps/api/src/evals/executions/controller/preparation/refusals.ts';
import { candidate, config } from '../../../apps/evals/src/execution/rerun.fixture.ts';
import { executePreparationDocker } from '../../../apps/evals/src/preparation/docker/runner.ts';
import { checkInstallPlan } from '../../../apps/evals/src/preparation/install/install-check.ts';
import { PreparationPodError } from '../../../apps/evals/src/preparation/pod-mode.ts';

vi.mock('../../../apps/evals/src/preparation/docker/runner.ts', () => ({
  executePreparationDocker: vi.fn(),
}));

test('a failed setup command shows the end of its log, however long the log is', async () => {
  const noise = 'npm warn EBADENGINE Unsupported engine\n'.repeat(200);
  vi.mocked(executePreparationDocker).mockImplementation((args) =>
    args[0] === 'exec'
      ? Promise.reject(
          Object.assign(new Error('Command failed: docker exec'), {
            stdout: noise,
            stderr: 'seed.sh: line 42: psql: command not found',
          }),
        )
      : Promise.resolve({ stdout: '', stderr: '' }),
  );
  const directory = await mkdtemp(join(tmpdir(), 'install-failure-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const failure = await checkInstallPlan({
    config: evalConfigSchema.parse(config),
    runtime: candidate.runtime,
    plan: { script: 'false', sha256: 'a'.repeat(64), checked: false, commands: [], uploads: [] },
    directory,
    environment: {},
  }).catch((error: unknown) => error);
  expect.assert(failure instanceof PreparationPodError);
  // The child writes this reply; a reply the controller cannot parse loses the log.
  const reply = localPreparationReplySchema.parse({
    error: failure.code,
    message: failure.message,
  });
  const cause = preparationUserCause(reply.error, reply.message);
  expect({
    code: cause.code,
    opening: cause.message.slice(0, 72),
    ending: cause.message.slice(-69),
    next: cause.next,
  }).toStrictEqual({
    code: 'PREPARATION_INSTALL_FAILED',
    opening: 'PREPARATION_INSTALL_FAILED: Installing the interface failed in a sandbox',
    ending: 'seed.sh: line 42: psql: command not found Command failed: docker exec',
    next: 'Fix the source, upload or setup commands the install log names, then run malm eval setup again.',
  });
});
