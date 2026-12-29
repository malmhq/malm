import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { evalConfigSchema } from '@malm/eval-contracts';
import { expect, onTestFinished, test } from 'vitest';
import { localPreparationReplySchema } from '../../../apps/api/src/evals/executions/controller/preparation/local.schema.ts';
import { preparationUserCause } from '../../../apps/api/src/evals/executions/controller/preparation/refusals.ts';
import { config } from '../../../apps/evals/src/execution/rerun.fixture.ts';

const evals = resolve('apps/evals/src');

// Everything works except the install itself, which prints a long log and then its error.
const fakeDocker = `#!/bin/sh
case "$1" in
  image) echo sha256:${'a'.repeat(64)} ;;
  exec)
    for _ in $(seq 200); do echo 'npm warn EBADENGINE Unsupported engine'; done
    echo 'seed.sh: line 42: psql: command not found' >&2
    exit 1 ;;
esac
`;

/** Run the controller's own preparation child to its end and return what it wrote to stderr. */
const prepare = async (invocation: unknown) => {
  const directory = await mkdtemp(join(tmpdir(), 'install-failure-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'docker'), fakeDocker, { mode: 0o700 });
  // A release ships the recorder compiled; a source run needs a stand-in.
  const runtime = join(directory, 'runtime');
  for (const part of ['preparation', 'evidence/cli-recorder']) {
    await cp(join(evals, part), join(runtime, part), { recursive: true });
  }
  await writeFile(join(runtime, 'evidence/cli-recorder/cli-recorder.mjs'), '//');
  return new Promise<string>((done) => {
    const child = execFile(
      process.execPath,
      ['--import', 'tsx', join(evals, 'execution/children/preparation.ts')],
      {
        env: {
          PATH: `${directory}${delimiter}${process.env['PATH'] ?? ''}`,
          HOME: directory,
          MALM_HOME: directory,
          MALM_EVAL_RUNTIME_DIR: runtime,
        },
      },
      (_error, _stdout, stderr) => {
        done(stderr);
      },
    );
    child.stdin?.end(JSON.stringify(invocation));
  });
};

const ids = {
  org_id: randomUUID(),
  evaluation_id: randomUUID(),
  execution_id: randomUUID(),
  request_id: randomUUID(),
};
const root = `/var/lib/malm/work/orgs/${ids.org_id}/evaluations/${ids.evaluation_id}`;

test('a failed setup command shows the end of its log, however long the log is', async () => {
  const execution = `${root}/executions/${ids.execution_id}`;
  const stderr = await prepare({
    operation: 'prepare',
    request: {
      ...ids,
      input_directory: `${execution}/inputs`,
      preparation_directory: `${execution}/supervisor/preparations/${ids.request_id}`,
      input_sha256: 'a'.repeat(64),
      resources: {
        concurrency: 1,
        cpu_millis: 2000,
        memory_mib: 2048,
        disk_mib: 10240,
        pids: 512,
        timeout_seconds: 0,
      },
      config: evalConfigSchema.parse({
        ...config,
        evaluation_id: ids.evaluation_id,
        interface: { kind: 'cli', command: 'inventory' },
        setup: ['sh seed.sh'],
      }),
    },
  });
  // The child's last line is its reply; one the controller cannot parse loses the log.
  const reply = localPreparationReplySchema.parse(
    JSON.parse(stderr.trim().split('\n').at(-1) ?? ''),
  );
  const cause = preparationUserCause(reply.error, reply.message);
  expect({
    code: cause.code,
    opening: cause.message.slice(0, 72),
    ending: cause.message.trimEnd().slice(-41),
    next: cause.next,
  }).toStrictEqual({
    code: 'PREPARATION_INSTALL_FAILED',
    opening: 'PREPARATION_INSTALL_FAILED: Installing the interface failed in a sandbox',
    ending: 'seed.sh: line 42: psql: command not found',
    next: 'Fix the source, upload or setup commands the install log names, then run malm eval setup again.',
  });
});
