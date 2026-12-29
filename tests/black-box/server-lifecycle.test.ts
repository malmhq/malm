/**
 * Group 4 of #464: the lifecycle of a local Malm server, from `server up` to
 * `server down`, driven only through the CLI. Every server has its own
 * temporary home and Compose project, so none touches a developer's server.
 * A test may stop a container or delete a file to arrange a situation; it
 * checks only exit codes, envelopes, files and what Docker lists.
 *
 * Two installs run one after the other (the machine holds one server at a
 * time): a bare one for the install races, then the shared one for the rest,
 * whose tests run in order.
 */
import { execFile } from 'node:child_process';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, afterEach, describe, expect, test } from 'vitest';

import type { CliResult } from './support/cli.ts';
import { removeScratch, scratchDirectory } from './support/scratch.ts';
import { dataOf, malm, readApiKey, repoRoot, startMalm } from './support/cli.ts';
import {
  checkoutCopy,
  emptyServer,
  fileMode,
  newerCheckout,
  projectContainers,
  secondHomeTries,
  serverState,
  serviceContainer,
  waitForPhase,
} from './support/lifecycle.ts';
import {
  cancelExecution,
  dryRunEval,
  executeEval,
  leftoverContainers,
  serverLeftovers,
  setupCanary,
  setupDirectory,
  setupLongCanary,
  waitFor,
  watchExecution,
} from './support/runs.ts';
import type { Eval } from './support/runs.ts';
import {
  evalListSchema,
  initSchema,
  serverDownSchema,
  serverStateSchema,
  serverUpSchema,
  statusSchema,
  logLineSchema,
} from './support/shapes.schema.ts';
import { addPlaceholderModelSecret, freePort, startStack, tearDown } from './support/stack.ts';
import type { Stack } from './support/stack.ts';
const docker = promisify(execFile);

const installTimeoutMs = 1_500_000;

afterAll(async () => {
  await removeScratch();
});

const failure = (run: CliResult) => ({
  code: run.code,
  ok: run.envelope.ok,
  error: run.envelope.error?.code,
});

describe('no server is installed yet', () => {
  const server = emptyServer();

  afterAll(async () => {
    await tearDown(await server);
  });

  test('4.15 server up with Docker stopped says DOCKER_UNAVAILABLE and how to fix it', async () => {
    const machine = await server;
    // A socket nobody listens on is what a stopped Docker looks like to the CLI.
    const up = await malm(machine, ['server', 'up', '--port', String(await freePort())], {
      cwd: repoRoot,
      env: { DOCKER_HOST: 'unix:///nonexistent/malm-black-box/docker.sock' },
    });
    expect(failure(up)).toStrictEqual({ code: 1, ok: false, error: 'DOCKER_UNAVAILABLE' });
    expect(up.envelope.error?.hint).toContain('start it');
    // Docker's own reason: a stopped daemon and a denied socket need different fixes.
    expect(up.envelope.error?.message).toContain('/nonexistent/malm-black-box/docker.sock');
    expect((await serverState(machine)).state).toStrictEqual({ exists: false });
  });

  test('4.16 server up from a copy without Git says the source is not a checkout', async () => {
    const machine = await server;
    const source = await checkoutCopy();
    const up = await malm(machine, ['server', 'up', '--port', String(await freePort())], {
      cwd: source,
    });
    expect(failure(up)).toStrictEqual({ code: 1, ok: false, error: 'IMAGE_BUILD_FAILED' });
    expect(up.envelope.error?.message).toContain('not a Git checkout');
    expect(up.envelope.error?.hint).toContain('git clone');
    expect((await serverState(machine)).state).toStrictEqual({ exists: false });
  });

  test('4.17 server up refuses a public address that is not https and says why', async () => {
    const machine = await server;
    const up = await malm(machine, ['server', 'up', '--public-origin', 'http://malm.example.com'], {
      cwd: repoRoot,
    });
    expect(failure(up)).toStrictEqual({ code: 2, ok: false, error: 'ORIGIN_INVALID' });
    expect(up.envelope.error?.message).toContain('unencrypted');
    expect((await serverState(machine)).state).toStrictEqual({ exists: false });
  });

  test('4.5 server up on a port that is taken says PORT_IN_USE and names --port', async () => {
    const holder = createServer();
    await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve));
    try {
      const address = holder.address();
      const taken = typeof address === 'object' && address !== null ? address.port : 0;
      const machine = await server;
      const up = await malm(machine, ['server', 'up', '--port', String(taken)], {
        cwd: repoRoot,
      });
      expect(failure(up)).toStrictEqual({ code: 1, ok: false, error: 'PORT_IN_USE' });
      expect(up.envelope.error?.hint).toContain('--port');
      expect(await serverLeftovers(machine.project)).toStrictEqual([]);
    } finally {
      await new Promise((resolve) => holder.close(resolve));
    }
  });
});

describe('an install that is interrupted', () => {
  const server = emptyServer();
  let port = 0;
  let first: ReturnType<typeof startMalm> | undefined;

  afterAll(async () => {
    // A test that failed before 4.3 must not leave the install running.
    first?.kill();
    await tearDown(await server);
  });

  test('4.4 a second server up while the first runs gets SERVER_MUTATION_BUSY', async () => {
    const machine = await server;
    port = await freePort();
    first = startMalm(machine, ['server', 'up', '--port', String(port)], { cwd: repoRoot });
    await waitForPhase(machine, 'in_progress');
    const second = await malm(machine, ['server', 'up', '--port', String(port)], {
      cwd: repoRoot,
    });
    expect(failure(second)).toStrictEqual({
      code: 1,
      ok: false,
      error: 'SERVER_MUTATION_BUSY',
    });
    expect(second.envelope.error?.hint).toContain('retry');
  });

  test('4.3 a killed server up can be run again and finishes', async () => {
    const machine = await server;
    expect.assert(first !== undefined);
    first.kill();
    expect(await first.finished()).toBeNull();
    // Premise: the kill left the install half done.
    expect((await serverState(machine)).state).toMatchObject({
      exists: true,
      phase: 'in_progress',
    });
    const again = await malm(machine, ['server', 'up', '--port', String(port)], {
      cwd: repoRoot,
      timeoutMs: installTimeoutMs,
    });
    const status = await serverState(machine);
    expect({
      code: again.code,
      state: status.state,
      reachable: status.api.reachable,
    }).toMatchObject({
      code: 0,
      state: { exists: true, phase: 'complete', port },
      reachable: true,
    });
  });
});

describe('a running server', () => {
  let stack: Stack;
  let started = false;
  let evaluation: Eval;
  let keyBefore = '';

  const home = () => stack.account.home;
  const up = (...args: string[]) =>
    malm(stack.account, ['server', 'up', ...args], {
      cwd: repoRoot,
      env: stack.modelEnv,
      timeoutMs: installTimeoutMs,
    });

  afterEach(async ({ task }) => {
    if (started && task.result?.state === 'fail') {
      await stack.saveLogs();
    }
  });

  afterAll(async () => {
    if (started) {
      await stack.dispose();
    }
  });

  const apiBindings = async () => {
    const api = await serviceContainer(stack.account.project, 'api');
    const { stdout } = await docker('docker', ['port', api, '3100/tcp']);
    return stdout.trim().split('\n');
  };

  const apiEnv = async (name: string) => {
    const api = await serviceContainer(stack.account.project, 'api');
    const { stdout } = await docker('docker', ['exec', api, 'printenv', name]);
    return stdout.trim();
  };

  test('4.1 server up on a clean machine installs, creates the admin and keeps its keys owner-only', async () => {
    stack = await startStack();
    started = true;
    const status = await serverState(stack.account);
    const password = (await readFile(join(home(), 'server', 'admin-password'), 'utf8')).trim();
    keyBefore = await readFile(join(home(), 'server', 'api-key'), 'utf8');
    expect({
      up: stack.up.code,
      state: status.state,
      reachable: status.api.reachable,
      keyMode: await fileMode(join(home(), 'server', 'api-key')),
      passwordMode: await fileMode(join(home(), 'server', 'admin-password')),
      passwordInOutput: stack.up.stdout.includes(password) || stack.up.stderr.includes(password),
    }).toMatchObject({
      up: 0,
      state: { exists: true, phase: 'complete', port: stack.port },
      reachable: true,
      keyMode: '600',
      passwordMode: '600',
      passwordInOutput: false,
    });
    expect(dataOf(serverUpSchema, stack.up).admin?.email).toMatch(/@/u);
    // Nothing asked for more, so the port is on loopback alone.
    expect(await apiBindings()).toStrictEqual([`127.0.0.1:${String(stack.port)}`]);
    // Saved now, on the fresh install, for the reset tests to look for later.
    evaluation = await setupCanary(stack.account, 'claude-cli-npm');
  });

  test('4.2 server up again keeps the port, the admin and the data', async () => {
    const database = await serviceContainer(stack.account.project, 'postgresql');
    const objects = await serviceContainer(stack.account.project, 'object-store');
    const again = await up();
    expect({
      code: again.code,
      port: dataOf(serverUpSchema, again).port,
      admin: dataOf(serverUpSchema, again).admin,
      keyUnchanged: (await readFile(join(home(), 'server', 'api-key'), 'utf8')) === keyBefore,
      // Same key, still accepted: the stored admin and organization survived.
      keyAccepted: (await malm(stack.account, ['eval', 'list'])).envelope.ok,
      database: await serviceContainer(stack.account.project, 'postgresql'),
      objects: await serviceContainer(stack.account.project, 'object-store'),
    }).toStrictEqual({
      code: 0,
      port: stack.port,
      admin: null,
      keyUnchanged: true,
      keyAccepted: true,
      database,
      objects,
    });
  });

  test('4.22 a second home cannot take over, delete or reset the running server', async () => {
    const before = await projectContainers(stack.account.project);
    const codes = await secondHomeTries(stack.account, stack.modelEnv);
    expect(codes).toStrictEqual(new Set(['PROJECT_IN_USE']));
    expect(await projectContainers(stack.account.project)).toStrictEqual(before);
  });

  test('4.20 a new starter runs on the plan login that its own review step saves here', async () => {
    // A person on this machine: no API key and no --api-origin, only what `server up` saved.
    const person = { ...stack.account, apiKey: null };
    const directory = await scratchDirectory('malm-black-box-starter-local-');
    const init = await malm(person, ['eval', 'setup', '--init'], { cwd: directory });
    const step = /save the login with malm (.+? claude-plan),/u.exec(
      dataOf(initSchema, init).review[1] ?? '',
    )?.[1];
    expect(step).toContain(`--api-origin http://127.0.0.1:${String(stack.port)} `);

    const saved = await malm(person, [...(step ?? '').split(' '), '--from-env'], {
      cwd: directory,
      // A placeholder in the token's shape; no real login is read.
      env: { CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-${'placeholder'.repeat(8)}` },
    });
    expect({ code: saved.code, ok: saved.envelope.ok }).toStrictEqual({ code: 0, ok: true });

    const file = join(directory, 'eval.json');
    const draft = await readFile(file, 'utf8');
    await writeFile(
      file,
      draft.replace('Replace this prompt', 'Do').replace('"your-tool"', '"search"'),
    );
    const { run, data } = await dryRunEval(person, await setupDirectory(person, directory));
    expect({ code: run.code, dryRun: data.dry_run }).toStrictEqual({ code: 0, dryRun: true });
  });

  test('4.21 the printed setup-token step saves the plan on the shared server it came from', async () => {
    // A colleague's machine: a home of its own, so nothing but flags points at this server.
    const colleague = {
      ...stack.account,
      home: await scratchDirectory('malm-black-box-colleague-'),
      apiKey: null,
    };
    const env = {
      MALM_API_KEY: stack.account.apiKey ?? '',
      // A placeholder in the token's shape; no real login is read.
      CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-${'placeholder'.repeat(8)}`,
    };
    const shared = ['--api-origin', stack.account.origin, '--allow-loopback-http'];
    const asked = await malm(colleague, [...shared, 'ai-providers', 'add', 'claude-plan'], { env });
    const step = /run malm (.+? --from-env)\./u.exec(asked.envelope.error?.hint ?? '')?.[1];
    expect(step).toContain(`--api-origin ${stack.account.origin} `);

    const followed = await malm(colleague, (step ?? '').split(' '), { env });
    expect({ code: followed.code, ok: followed.envelope.ok }).toStrictEqual({ code: 0, ok: true });
  });

  test('4.18 a public address changes what the server gives out, not where this machine reaches it', async () => {
    const local = `http://127.0.0.1:${String(stack.port)}`;
    const givenOut = () => apiEnv('BETTER_AUTH_URL');
    expect(await givenOut()).toBe(local);

    const set = await up('--public-origin', 'https://malm.example.com');
    const status = await serverState(stack.account);
    expect({
      code: set.code,
      givenOut: await givenOut(),
      reachable: status.api.reachable,
      keyAccepted: (await malm(stack.account, ['eval', 'list'])).envelope.ok,
    }).toStrictEqual({
      code: 0,
      givenOut: 'https://malm.example.com',
      reachable: true,
      keyAccepted: true,
    });

    expect((await up('--public-origin', local)).code).toBe(0);
    expect(await givenOut()).toBe(local);
  });

  test('4.19 server up publishes beyond loopback only when asked, and passes TRUSTED_PROXY', async () => {
    const loopback = `127.0.0.1:${String(stack.port)}`;
    const set = await malm(stack.account, ['server', 'up', '--publish-address', '0.0.0.0'], {
      cwd: repoRoot,
      env: { ...stack.modelEnv, TRUSTED_PROXY: '10.0.0.5' },
      timeoutMs: installTimeoutMs,
    });
    expect({
      code: set.code,
      bindings: await apiBindings(),
      trustedProxy: await apiEnv('TRUSTED_PROXY'),
      keyAccepted: (await malm(stack.account, ['eval', 'list'])).envelope.ok,
    }).toStrictEqual({
      code: 0,
      bindings: [`0.0.0.0:${String(stack.port)}`],
      trustedProxy: '10.0.0.5',
      keyAccepted: true,
    });

    expect((await up('--publish-address', '127.0.0.1')).code).toBe(0);
    expect({
      bindings: await apiBindings(),
      trustedProxy: await apiEnv('TRUSTED_PROXY'),
    }).toStrictEqual({ bindings: [loopback], trustedProxy: '' });
  });

  test('4.6 server up --port on a different port than the running server says PORT_MISMATCH', async () => {
    const other = await freePort();
    const mismatch = await up('--port', String(other));
    expect(failure(mismatch)).toStrictEqual({ code: 1, ok: false, error: 'PORT_MISMATCH' });
    expect(mismatch.envelope.error?.hint).toContain('server down');
    // No second server: the first still answers on its own port.
    expect((await serverState(stack.account)).api.reachable).toBe(true);
  });

  test('4.8 server logs api --tail 20 prints at most 20 lines of the service log', async () => {
    const logLines = async (tail: string) => {
      const logs = await malm(stack.account, ['server', 'logs', 'api', '--tail', tail]);
      expect({ code: logs.code, ok: logs.envelope.ok }).toStrictEqual({ code: 0, ok: true });
      return logs.progress.map((event) => logLineSchema.parse(event).line);
    };
    const lines = await logLines('20');
    expect(lines.length > 0 && lines.length <= 20).toBe(true);
    expect(lines.every((line) => line.includes('api-1'))).toBe(true);
    // Positive control: --tail is what limits the output.
    expect(await logLines('1')).toHaveLength(1);
  });

  test('4.7 with the api container stopped, server status exits 1 and the API is unreachable', async () => {
    const api = await serviceContainer(stack.account.project, 'api');
    await docker('docker', ['stop', api]);
    try {
      const status = await malm(stack.account, ['server', 'status']);
      expect({
        code: status.code,
        reachable: dataOf(serverStateSchema, status).api.reachable,
      }).toStrictEqual({ code: 1, reachable: false });
    } finally {
      await docker('docker', ['start', api]);
    }
    await waitFor(
      'the API to answer again',
      async () => ((await serverState(stack.account)).api.reachable ? true : undefined),
      120_000,
    );
  });

  test('4.9 server up with a newer build ends the execution it stranded and says why', async ({
    onTestFailed,
  }) => {
    const source = await newerCheckout();
    await addPlaceholderModelSecret(stack.account);
    const execution = await executeEval(stack.account, await setupLongCanary(stack.account));
    // `server down` does not stop a trial, so a failed test must not leave this long one running.
    onTestFailed(async () => {
      await cancelExecution(stack.account, execution);
    });
    // A trial container exists only while the trial runs: it is also what the upgrade must clean up.
    await waitFor('a trial container', async () =>
      (await leftoverContainers()).length > 0 ? true : undefined,
    );
    const controller = await serviceContainer(stack.account.project, 'controller');
    const upgraded = await up('--source', source);
    const watch = await watchExecution(stack.account, execution, { timeoutSeconds: 180 });
    const shown = dataOf(statusSchema, await malm(stack.account, ['execution', 'show', execution]));
    expect({
      up: upgraded.code,
      controllerReplaced:
        (await serviceContainer(stack.account.project, 'controller')) !== controller,
      watch: watch.code,
      status: shown.status,
      stage: shown.stage,
      trials: shown.stages.trials,
      failure: shown.failure,
      containers: await leftoverContainers(),
    }).toStrictEqual({
      up: 0,
      controllerReplaced: true,
      watch: 3,
      status: 'failed',
      stage: 'done',
      trials: { state: 'failed', done: 0, total: 1, failed: 1 },
      failure: {
        stage: 'trials',
        code: 'CONTROLLER_RELEASE_REPLACED',
        message:
          'The server was upgraded while this execution ran, so the new controller stopped its work and ended it.',
        next: 'Run the evaluation again.',
      },
      containers: [],
    });
  });

  test('4.10 server up recovers after the compose files are deleted', async () => {
    const compose = join(home(), 'server', 'compose');
    for (const name of ['compose.yaml', 'database-roles.sql', 'postgres-init']) {
      await rm(join(compose, name), { recursive: true, force: true });
    }
    const repaired = await up();
    const status = await serverState(stack.account);
    expect({
      code: repaired.code,
      phase: status.state.exists ? status.state.phase : null,
      reachable: status.api.reachable,
      composeFile: (await stat(join(compose, 'compose.yaml'))).isFile(),
    }).toStrictEqual({ code: 0, phase: 'complete', reachable: true, composeFile: true });
  });

  test('4.13 server reset without a terminal and without --yes is refused and deletes nothing', async () => {
    const key = await readFile(join(home(), 'server', 'api-key'), 'utf8');
    const refused = await malm(stack.account, ['server', 'reset'], { cwd: repoRoot });
    expect(failure(refused)).toStrictEqual({
      code: 1,
      ok: false,
      error: 'RESET_CONFIRMATION_REQUIRED',
    });
    expect(refused.envelope.error?.hint).toContain('--yes');
    expect({
      keyUnchanged: (await readFile(join(home(), 'server', 'api-key'), 'utf8')) === key,
      evaluation: (await malm(stack.account, ['eval', 'show', '--evaluation', evaluation.id]))
        .envelope.ok,
      reachable: (await serverState(stack.account)).api.reachable,
    }).toStrictEqual({ keyUnchanged: true, evaluation: true, reachable: true });
  });

  test('4.14 server reset --yes keeps the port, drops the old evaluations and comes back ready', async () => {
    const key = await readFile(join(home(), 'server', 'api-key'), 'utf8');
    const database = await serviceContainer(stack.account.project, 'postgresql');
    const reset = await malm(stack.account, ['server', 'reset', '--yes'], {
      cwd: repoRoot,
      env: stack.modelEnv,
      timeoutMs: installTimeoutMs,
    });
    const fresh = { ...stack.account, apiKey: await readApiKey(home()) };
    const status = await serverState(fresh);
    const old = await malm(fresh, ['eval', 'show', '--evaluation', evaluation.id]);
    const password = (await readFile(join(home(), 'server', 'admin-password'), 'utf8')).trim();
    expect({
      code: reset.code,
      port: dataOf(serverUpSchema, reset).port,
      newOrganization: fresh.apiKey !== key.trim(),
      // The data is gone because the database was rebuilt, not only because the key changed.
      databaseRecreated: (await serviceContainer(stack.account.project, 'postgresql')) !== database,
      passwordInOutput: reset.stdout.includes(password) || reset.stderr.includes(password),
      evaluations: dataOf(evalListSchema, await malm(fresh, ['eval', 'list'])).items,
      old: failure(old).error,
      reachable: status.api.reachable,
      phase: status.state.exists ? status.state.phase : null,
    }).toStrictEqual({
      code: 0,
      port: stack.port,
      newOrganization: true,
      databaseRecreated: true,
      passwordInOutput: false,
      evaluations: [],
      old: 'NOT_FOUND',
      reachable: true,
      phase: 'complete',
    });
  });

  test('4.11 server down removes containers, volumes and the local profile but keeps the rest of the home', async () => {
    const marker = join(home(), 'keep-me.txt');
    await writeFile(marker, 'kept');
    // Positive control: the filter finds the server's containers before they are removed.
    expect((await serverLeftovers(stack.account.project)).length).toBeGreaterThan(0);
    const down = await malm(stack.account, ['server', 'down'], { timeoutMs: 300_000 });
    expect({
      code: down.code,
      removed: dataOf(serverDownSchema, down).removed,
      profileRemoved: dataOf(serverDownSchema, down).profile_removed,
      leftovers: await serverLeftovers(stack.account.project),
      marker: await readFile(marker, 'utf8'),
      keyFile: await stat(join(home(), 'server', 'api-key')).catch(() => null),
      state: (await serverState({ ...stack.account, apiKey: null })).state,
    }).toStrictEqual({
      code: 0,
      removed: true,
      profileRemoved: true,
      leftovers: [],
      marker: 'kept',
      keyFile: null,
      state: { exists: false },
    });
  });

  test('4.12 server down again is a clean no-op', async () => {
    const again = await malm(stack.account, ['server', 'down'], { timeoutMs: 300_000 });
    expect({
      code: again.code,
      removed: dataOf(serverDownSchema, again).removed,
      profileRemoved: dataOf(serverDownSchema, again).profile_removed,
      leftovers: await serverLeftovers(stack.account.project),
    }).toStrictEqual({ code: 0, removed: false, profileRemoved: false, leftovers: [] });
  });
});
