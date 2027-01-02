import { chmod, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import {
  composeEnvFile,
  composeFile,
  composeSecretKeysFile,
} from '../../apps/cli/src/server/compose/project.ts';
import { readComposeEnv } from '../../apps/cli/src/server/compose/settings.ts';
import { serverUp } from '../../apps/cli/src/server/compose/up.ts';
import { readServerState, writeServerState } from '../../apps/cli/src/server/state.ts';
import {
  adminLine,
  dockerInfo,
  ghcr,
  packageRoot,
  readEnvFile,
  releaseDigests,
  runner,
  useComposeEnvironment,
} from './compose.fixture.ts';

useComposeEnvironment();

const probeReady = () => Promise.resolve(200);

const up = (options: { run: ReturnType<typeof runner>['run']; probe?: () => Promise<number> }) =>
  serverUp(
    {},
    {
      run: options.run,
      probe: options.probe ?? probeReady,
      portInUse: () => Promise.resolve(false),
      socket: { path: '/var/run/docker.sock', runtime: 'engine' as const },
      packageRoot,
      sleep: () => Promise.resolve(),
    },
  );

const respond =
  () =>
  (argv: string[]): { code?: number; stdout?: string; stderr?: string } =>
    dockerInfo(argv) ?? (argv.join(' ').includes('create-admin') ? { stdout: adminLine } : {});

describe('server up on Docker Compose', () => {
  test('reports missing Docker before it refuses a release candidate', async () => {
    await rm(join(packageRoot, 'server-images.json'));
    vi.stubGlobal('MALM_CLI_VERSION', '0.1.1-rc.1');
    const without = runner(() => ({ code: 1, stderr: 'Cannot connect to the Docker daemon' }));
    await expect(up({ run: without.run })).rejects.toMatchObject({ code: 'DOCKER_UNAVAILABLE' });

    await expect(up({ run: runner(respond()).run })).rejects.toMatchObject({
      code: 'SERVER_IMAGES_INVALID',
      message: 'Release candidate 0.1.1-rc.1 has no server images.',
    });
  });

  test('renders the project, starts it and records a ready server', async () => {
    const { calls, run } = runner(respond());
    const result = await up({ run });

    expect(result.origin).toBe('http://127.0.0.1:3100');
    expect(result.runtime).toBe('compose');
    expect(result.admin?.email).toBe('admin@malm.local');
    expect(result.admin?.password).toMatch(/^[A-Za-z0-9_-]{24}$/u);
    expect(calls.map((argv) => argv.slice(0, 3).join(' '))).toContain(
      'docker compose --project-name',
    );

    const env = await readEnvFile(composeEnvFile());
    expect(env['MALM_API_IMAGE']).toBe(releaseDigests.api);
    expect(env['MALM_CONTROLLER_IMAGE']).toBe(releaseDigests.controller);
    expect(env['MALM_CONTROLLER_ID']).toMatch(/^[0-9a-f-]{36}$/u);
    const migratorPassword = env['MALM_POSTGRES_MIGRATOR_PASSWORD'] ?? '';
    expect(env['MALM_MIGRATOR_DATABASE_URL']).toContain(
      `malm_migrator:${migratorPassword}@postgresql:5432/malm`,
    );

    const project = await readFile(composeFile(), 'utf8');
    expect(project).toContain('name: malm-server');
    const composeCalls = calls.filter((argv) => argv.slice(0, 2).join(' ') === 'docker compose');
    expect(composeCalls.every((argv) => argv.includes('malm-server'))).toBe(true);
    const record = await readServerState();
    expect(record).toMatchObject({
      runtime: 'compose',
      status: 'ready',
      port: 3100,
      admin: { email: 'admin@malm.local' },
      images: { api: releaseDigests.api },
    });
  });

  test('keeps the values and keys a previous run generated', async () => {
    const first = runner(respond());
    await up({ run: first.run });
    const before = await readEnvFile(composeEnvFile());
    const secretKeys = await readFile(composeSecretKeysFile(), 'utf8');

    // The retry starts from an unfinished record, so it runs the whole install again.
    const recorded = await readServerState();
    if (recorded?.runtime !== 'compose') {
      throw new Error('The test needs a recorded Compose server.');
    }
    await writeServerState({ ...recorded, status: 'in_progress' });
    await up({ run: runner(respond()).run });

    const after = await readEnvFile(composeEnvFile());
    expect(after['MALM_API_DATABASE_PASSWORD']).toBe(before['MALM_API_DATABASE_PASSWORD']);
    expect(after['MALM_BETTER_AUTH_SECRET']).toBe(before['MALM_BETTER_AUTH_SECRET']);
    expect(after['MALM_CONTROLLER_ID']).toBe(before['MALM_CONTROLLER_ID']);
    expect(await readFile(composeSecretKeysFile(), 'utf8')).toBe(secretKeys);
  });

  test('stops the running services before an upgrade migrates, and only then', async () => {
    const started = async () => {
      const { calls, run } = runner(respond());
      await up({ run });
      return calls
        .filter((argv) => argv.includes('up') || argv.includes('stop'))
        .map((argv) => argv.slice(argv.findIndex((word) => word === 'up' || word === 'stop')));
    };
    /** The record as a finished install left it, without an admin whose key `up` would verify. */
    const recordedReady = async (api: string) => {
      const recorded = await readServerState();
      if (recorded?.runtime !== 'compose') {
        throw new Error('The test needs a recorded Compose server.');
      }
      await writeServerState({
        ...recorded,
        admin: undefined,
        images: { controller: api, compute: api, ...recorded.images, api },
      });
    };
    const upOnly = ['up', '--detach', '--remove-orphans', '--quiet-pull'];
    const stop = ['stop', 'controller', 'api', 'report-publisher'];
    expect(await started()).toStrictEqual([upOnly]);
    await recordedReady(releaseDigests.api);
    expect(await started()).toStrictEqual([upOnly]);
    await recordedReady(ghcr('api', '9'));
    expect(await started()).toStrictEqual([stop, upOnly]);
  });

  test('writes the generated values and the key file owner-only', async () => {
    await up({ run: runner(respond()).run });
    expect((await stat(composeEnvFile())).mode & 0o777).toBe(0o600);
    expect((await stat(composeSecretKeysFile())).mode & 0o777).toBe(0o600);
    const env = await readComposeEnv();
    expect(env?.MALM_HOME).toBe(process.env['MALM_HOME']);
  });

  test('makes the sign-in folder owner-only before the containers mount over it', async () => {
    await up({ run: runner(respond()).run });
    const folder = join(process.env['MALM_HOME'] ?? '', 'credentials');
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
  });

  test('refuses compose values another user can read', async () => {
    await up({ run: runner(respond()).run });
    await chmod(composeEnvFile(), 0o644);
    await expect(up({ run: runner(respond()).run })).rejects.toMatchObject({
      code: 'SERVER_SECRETS_PERMISSIONS',
    });
  });

  test('refuses to replace the values of a recorded server that lost them', async () => {
    await up({ run: runner(respond()).run });
    await rm(composeEnvFile());
    await expect(up({ run: runner(respond()).run })).rejects.toMatchObject({
      code: 'SERVER_SECRETS_MISSING',
    });
  });

  test('refuses to replace a recorded server without its encryption key', async () => {
    await up({ run: runner(respond()).run });
    await rm(composeSecretKeysFile());
    await expect(up({ run: runner(respond()).run })).rejects.toMatchObject({
      code: 'SECRET_KEYS_MISSING',
    });
  });

  test('keeps the port the server recorded when --port is not passed', async () => {
    await serverUp(
      { port: 3200, portExplicit: true },
      {
        run: runner(respond()).run,
        probe: probeReady,
        portInUse: () => Promise.resolve(false),
        socket: { path: '/var/run/docker.sock', runtime: 'engine' as const },
        packageRoot,
        sleep: () => Promise.resolve(),
      },
    );
    const recorded = await readServerState();
    if (recorded?.runtime !== 'compose') {
      throw new Error('The test needs a recorded Compose server.');
    }
    await writeServerState({ ...recorded, status: 'in_progress' });
    const result = await serverUp(
      // What the command passes when the person did not name a port.
      { port: 3100, portExplicit: false },
      {
        run: runner(respond()).run,
        probe: probeReady,
        portInUse: () => Promise.resolve(false),
        socket: { path: '/var/run/docker.sock', runtime: 'engine' as const },
        packageRoot,
        sleep: () => Promise.resolve(),
      },
    );

    expect(result.port).toBe(3200);
    expect(result.origin).toBe('http://127.0.0.1:3200');
    expect((await readEnvFile(composeEnvFile()))['MALM_PORT']).toBe('3200');
  });

  const upWith = async (request: { publicOrigin?: string; publishAddress?: string }) => {
    const recorded = await readServerState();
    // An unfinished record runs the whole install again without asking a real API about the key.
    if (recorded) {
      await writeServerState({ ...recorded, status: 'in_progress' });
    }
    return serverUp(request, {
      run: runner(respond()).run,
      probe: probeReady,
      portInUse: () => Promise.resolve(false),
      socket: { path: '/var/run/docker.sock', runtime: 'engine' as const },
      packageRoot,
      sleep: () => Promise.resolve(),
    });
  };
  const addresses = async () => {
    const record = await readServerState();
    return {
      given: (await readEnvFile(composeEnvFile()))['MALM_ORIGIN'],
      local: record?.origin,
      public: record?.public_origin,
      callback: /SECRET_OAUTH_REDIRECT_URI: (.*)/u.exec(await readFile(composeFile(), 'utf8'))?.[1],
    };
  };

  test('gives out the public address, keeps it, and drops it for the local one', async () => {
    const local = 'http://127.0.0.1:3100';
    await upWith({});
    expect(await addresses()).toStrictEqual({
      given: local,
      local,
      public: undefined,
      callback: `${local}/v1/secrets/oauth/callback`,
    });

    const set = {
      given: 'https://malm.example.com',
      local,
      public: 'https://malm.example.com',
      // Written out, so a MALM_ORIGIN exported in the shell cannot change it.
      callback: 'https://malm.example.com/v1/secrets/oauth/callback',
    };
    const first = await upWith({ publicOrigin: 'https://malm.example.com/' });
    expect(first.origin).toBe(local);
    expect(await addresses()).toStrictEqual(set);
    await upWith({});
    expect(await addresses()).toStrictEqual(set);

    await upWith({ publicOrigin: local });
    expect(await addresses()).toStrictEqual({
      given: local,
      local,
      public: undefined,
      callback: `${local}/v1/secrets/oauth/callback`,
    });
  });

  const whyRefused: unknown = expect.stringContaining('https');

  test.each([
    'http://malm.example.com',
    'http://192.168.1.20:3100',
    'https://malm.example.com/app',
    'malm.example.com',
  ])('refuses the public address %s and writes nothing', async (publicOrigin) => {
    await expect(upWith({ publicOrigin })).rejects.toMatchObject({
      code: 'ORIGIN_INVALID',
      message: whyRefused,
    });
    expect(await readServerState()).toBeUndefined();
  });

  const published = async () =>
    (await readFile(composeFile(), 'utf8')).match(/- \S+:\$\{MALM_PORT\}:3100/gu);
  const loopback = '- 127.0.0.1:${MALM_PORT}:3100';

  test('allows the one-time sign-in only where no other machine can reach', async () => {
    const allowed = async (request: { publicOrigin?: string; publishAddress?: string }) => {
      await upWith(request);
      return /LOCAL_SIGN_IN: '(\d)'/u.exec(await readFile(composeFile(), 'utf8'))?.[1];
    };
    expect(await allowed({})).toBe('1');
    expect(await allowed({ publishAddress: '192.168.1.20' })).toBe('0');
    expect(await allowed({ publishAddress: '0.0.0.0' })).toBe('0');
    expect(await allowed({ publishAddress: '127.0.0.1' })).toBe('1');
    vi.stubEnv('TRUSTED_PROXY', '10.0.0.0/8');
    onTestFinished(() => void vi.unstubAllEnvs());
    expect(await allowed({})).toBe('0');
  });

  test('publishes on loopback alone unless told otherwise, and keeps the choice', async () => {
    await upWith({});
    expect(await published()).toStrictEqual([loopback]);

    const first = await upWith({ publishAddress: '192.168.1.20' });
    expect(first.warnings.join('\n')).toContain('without TLS');
    await upWith({});
    expect(await published()).toStrictEqual([loopback, '- 192.168.1.20:${MALM_PORT}:3100']);

    await upWith({ publishAddress: '0.0.0.0' });
    expect(await published()).toStrictEqual(['- 0.0.0.0:${MALM_PORT}:3100']);

    await upWith({ publishAddress: '127.0.0.1' });
    expect(await published()).toStrictEqual([loopback]);
    expect((await readServerState())?.publish_address).toBeUndefined();
  });

  test.each(['localhost', '::', '192.168.1.20:80', 'x\n      - 0.0.0.0'])(
    'refuses the publish address %j and writes nothing',
    async (publishAddress) => {
      await expect(upWith({ publishAddress })).rejects.toMatchObject({
        code: 'PUBLISH_ADDRESS_INVALID',
      });
      expect(await readServerState()).toBeUndefined();
    },
  );

  test('reports an API that never answers', async () => {
    await expect(
      up({ run: runner(respond()).run, probe: () => Promise.reject(new Error('refused')) }),
    ).rejects.toMatchObject({ code: 'COMPOSE_API_UNREACHABLE' });
  });
});
