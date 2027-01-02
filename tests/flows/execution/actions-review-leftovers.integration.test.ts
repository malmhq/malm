import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { toJsonValue } from '@malm/contracts';
import { controllerExecutionActionSchema, controllerSavedIdentity } from '@malm/eval-contracts';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import {
  requeueFailedAction,
  requeueOwnJobs,
} from '../../../apps/api/src/evals/executions/controller/requeue-pass.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, evaluation, id, org, useActionsSuite } from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

// Opt in explicitly: needs Docker and a first-run image pull.
const skipDocker = process.env['MALM_GRADING_CONTAINER_TEST'] !== '1';

const image =
  'mirror.gcr.io/library/node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb';
const execute = promisify(execFile);
/** Labels everything this test starts, so its cleanup can reach nothing else on the daemon. */
const server = `malm-leftovers-${randomUUID()}`;
const filter = ['--filter', `label=com.malm.server=${server}`];

const docker = async (...args: string[]) =>
  (await execute('docker', args, { timeout: 120_000 })).stdout.split('\n').filter(Boolean);
const containers = () => docker('ps', '--all', '--format', '{{.Names}}', ...filter);
const networks = () => docker('network', 'ls', '--format', '{{.Name}}', ...filter);
const kinds = (names: string[]) =>
  names.map((name) => name.replace(/-[\da-f]{8}-[\da-f-]{27}$/u, '')).sort();

const kill = async (child: ChildProcess) => {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
};

const rethrow = (error: unknown) => {
  throw error;
};

/** Runs the real reviewer launch in its own process, as the controller's review child does. */
const reviewChild = `
const { executeReview } = await import(process.argv[1]);
await executeReview(JSON.parse(process.argv[2]));
`;

describe.skipIf(!dbUrl)('a controller killed during a local review', () => {
  const suite = useActionsSuite();
  let directory = '';
  let bin = '';
  const children: ChildProcess[] = [];

  beforeAll(async () => {
    directory = await realpath(await mkdtemp(join(tmpdir(), 'malm-leftovers-')));
    bin = join(directory, 'bin');
  });

  afterAll(async () => {
    if (!skipDocker) {
      await removeContainers();
    }
    await rm(directory, { recursive: true, force: true });
  }, 120_000);

  const removeContainers = async () => {
    await Promise.all(children.map(kill));
    const left = await containers();
    if (left.length) {
      await docker('rm', '--force', ...left);
    }
    const leftNetworks = await networks();
    if (leftNetworks.length) {
      await docker('network', 'rm', ...leftNetworks);
    }
  };

  const writeCommands = async () => {
    await mkdir(bin);
    const { stdout } = await execute('which', ['docker']);
    // The reviewer and its proxy sleep instead of running Python, so no reviewer image is built.
    await writeFile(
      join(bin, 'docker'),
      `#!/usr/bin/env bash
args=()
for arg in "$@"; do
  if [ "$arg" = python ]; then args+=(sleep 600); break; fi
  args+=("$arg")
done
exec ${stdout.trim()} "\${args[@]}"
`,
    );
    // The controller gives its helpers a fixed PATH and HOME, which a laptop's Docker may not use.
    await writeFile(
      join(bin, 'python'),
      `#!/usr/bin/env bash
export PATH="${process.env['PATH'] ?? ''}" HOME="${process.env['HOME'] ?? ''}"
exec python3 "$@"
`,
    );
    await chmod(join(bin, 'docker'), 0o700);
    await chmod(join(bin, 'python'), 0o700);
  };

  /** Starts one review and returns its process once the reviewer runs beside its proxy. */
  const startReview = async (execution: string, work: string) => {
    const before = (await containers()).length;
    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '--eval',
        reviewChild,
        resolve('apps/evals/src/execution/review/execute-review.ts'),
        JSON.stringify({
          executionId: execution,
          reviewer: {
            harness: 'codex',
            model: 'openai/fixture',
            host: 'openai',
            auth: { kind: 'api-key', key_env: 'FIXTURE_KEY' },
          },
          runtime: { image_id: image, client_version: 'fixture', rewardkit_version: '0.2.3' },
          snapshot: directory,
          credential: 'fixture-unused-key',
          prompt: 'Fixture only',
          schema: { type: 'object' },
          scratchRoot: join(work, 'review-scratch'),
        }),
      ],
      {
        env: {
          ...process.env,
          PATH: `${bin}:${process.env['PATH'] ?? ''}`,
          MALM_SERVER_PROJECT: server,
        },
        stdio: ['ignore', 'inherit', 'inherit'],
      },
    );
    children.push(child);
    await vi.waitFor(
      async () => {
        const running = await docker('ps', '--format', '{{.Names}}', ...filter);
        expect(running).toHaveLength(before + 2);
      },
      { timeout: 240_000, interval: 500 },
    );
    return child;
  };

  /** An execution whose saved review this controller holds. */
  const claimedReview = async (number: number) => {
    const execution = id(number),
      request = id(number + 100);
    await suite.insertExecution({ execution, request, status: 'running' });
    const action = controllerExecutionActionSchema.parse({
      protocol: 'controller_execution_action_v1',
      scope: {
        org_id: org,
        evaluation_id: evaluation,
        execution_id: execution,
        request_id: request,
        controller_id: controller,
        action_revision: 1,
      },
      phase: 'saved',
      state: 'claimed',
      artifact_sha256: 'c'.repeat(64),
      resources: {
        concurrency: 1,
        cpu_millis: 500,
        memory_mib: 768,
        disk_mib: 128,
        pids: 192,
        timeout_seconds: 0,
      },
    });
    await suite.admin.execute(
      sql`UPDATE malm.execution_states SET action=${toJsonValue(action)}::jsonb WHERE execution_id=${execution}::uuid`,
    );
    return { execution, action };
  };

  test.skipIf(skipDocker)(
    'removes the reviewer, its proxy and its network on restart, and no other review',
    async () => {
      await writeCommands();
      const { execution, action } = await claimedReview(80);
      const runtime = join(directory, 'runtime');
      const harbor = join(runtime, 'dist/eval-runtime/execution/harbor');
      await mkdir(dirname(harbor), { recursive: true });
      await symlink(resolve('apps/evals/src/execution/harbor'), harbor);
      const state = join(directory, 'state');
      const config = controllerConfig({
        CONTROLLER_ID: controller,
        CONTROLLER_STATE_DIRECTORY: state,
        CONTROLLER_RUNTIME_DIRECTORY: runtime,
        CONTROLLER_PYTHON: join(bin, 'python'),
      });
      const saved = join(state, 'saved');
      const own = join(saved, controllerSavedIdentity(action).id);

      // Another review of the same execution, in its own work directory, is running and healthy.
      await startReview(execution, join(saved, 'another-review'));
      const healthyContainers = await containers();
      const healthyNetworks = await networks();
      await kill(await startReview(execution, join(own, 'trial')));
      expect({
        containers: kinds(await containers()),
        networks: kinds(await networks()),
      }).toStrictEqual({
        containers: ['malm-review-proxy', 'malm-review-proxy', 'malm-reviewer', 'malm-reviewer'],
        networks: ['malm-review', 'malm-review'],
      });

      await requeueOwnJobs(
        controllerLoop({ config, pool: suite.controllerDb, store: suite.store }, rethrow),
      );

      expect({
        containers: await containers(),
        running: (await docker('ps', '--format', '{{.Names}}', ...filter)).length,
        networks: await networks(),
        work: await readdir(saved),
      }).toStrictEqual({
        containers: healthyContainers,
        running: 2,
        networks: healthyNetworks,
        work: ['another-review'],
      });
    },
    600_000,
  );

  test('queues the review again when Docker does not answer', async () => {
    const { execution, action } = await claimedReview(81);
    const state = join(directory, 'unanswered');
    const work = join(state, 'saved', controllerSavedIdentity(action).id);
    await mkdir(join(work, 'trial/review-scratch', `malm-review-attempt-${randomUUID()}-abc123`), {
      recursive: true,
    });
    const config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: state,
      // The helper that asks Docker fails, as it does while the daemon is down.
      CONTROLLER_PYTHON: '/usr/bin/false',
    });

    // The first try succeeds: a leftover container is no reason to hold the job back.
    const requeued = await requeueFailedAction(
      controllerLoop({ config, pool: suite.controllerDb, store: suite.store }, rethrow),
      { org_id: org, execution_id: execution, trial_id: null },
      action.scope,
    );

    const { rows } = await suite.admin.execute(
      sql`SELECT e.status,s.action FROM malm.executions e
        JOIN malm.execution_states s ON s.execution_id=e.id WHERE e.id=${execution}::uuid`,
    );
    expect({ requeued, rows }).toStrictEqual({
      requeued: true,
      rows: [{ status: 'queued', action: null }],
    });
  });
});
