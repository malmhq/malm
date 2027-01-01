/**
 * Two homes, one Compose project: the built CLI against real Docker. A small compose file stands in
 * for Malm's services, so each install takes seconds; the black-box flows cover the real images.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { cliPackageSchema } from '../../apps/cli/build.schema.ts';
import { malm } from '../black-box/support/cli.ts';
import { freePort } from '../black-box/support/stack.ts';
import { adminLine, releaseManifest } from './compose.fixture.ts';

// Opt in explicitly: needs Docker, the built CLI and a first-run image pull.
const skip = process.env['MALM_GRADING_CONTAINER_TEST'] !== '1';

const image =
  'mirror.gcr.io/library/node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb';
const execute = promisify(execFile);
const docker = async (...args: string[]) =>
  (await execute('docker', args, { timeout: 120_000 })).stdout.split('\n').filter(Boolean);

const cliRoot = fileURLToPath(new URL('../../apps/cli/', import.meta.url));
const mark = `malm-own-test-${randomUUID().slice(0, 8)}`;
const projects: string[] = [];
let scratch = '';

const idle = `{ image: '${image}', init: true, stop_grace_period: 0s, command: [sleep, '900'], environment: *own }`;
const composeFile = `name: malm-server
# As in the real file, every service holds a value its home generated, so another home replaces it.
x-own: &own
  OWN: \${MALM_POSTGRES_MIGRATOR_PASSWORD:?}
services:
  postgresql:
    image: '${image}'
    init: true
    stop_grace_period: 0s
    command: [sleep, '900']
    environment: *own
    volumes: ['postgresql-data:/data']
  object-store:
    image: '${image}'
    init: true
    stop_grace_period: 0s
    command: [sleep, '900']
    environment: *own
    volumes: ['object-store-data:/data']
  api:
    image: '${image}'
    init: true
    stop_grace_period: 0s
    working_dir: /srv
    command:
      - node
      - --eval
      - |
        const fs = require('node:fs');
        fs.mkdirSync('dist/auth/built-in', { recursive: true });
        fs.writeFileSync('dist/auth/built-in/admin.js', 'console.log(process.env.ADMIN_LINE)');
        const refuse = (_, reply) => reply.writeHead(401).end('{}');
        require('node:http').createServer(refuse).listen(3100);
    environment:
      <<: *own
      ADMIN_LINE: '${adminLine}'
    ports:
      - 127.0.0.1:\${MALM_PORT}:3100
  report-publisher: ${idle}
  controller: ${idle}
volumes:
  postgresql-data:
  object-store-data:
`;

/**
 * The real Docker, except: HOLD stops `up` at the command HOLD_AT names, and NO_MARK leaves the volumes to Compose, as the CLI did before it marked them.
 */
const pausingDocker = `#!/bin/sh
case "$*" in
  "$HOLD_AT"*) if [ -n "$HOLD" ]; then touch "$HOLD.waiting"; until [ -e "$HOLD" ]; do sleep 0.1; done; fi ;;
esac
case "$*" in
  "volume create"*) if [ -n "$NO_MARK" ]; then exit 0; fi ;;
esac
PATH="$REAL_PATH" exec docker "$@"
`;

beforeAll(async () => {
  if (skip) {
    return;
  }
  scratch = await mkdtemp(join(tmpdir(), 'malm-own-'));
  const { version } = cliPackageSchema.parse(
    JSON.parse(await readFile(join(cliRoot, 'package.json'), 'utf8')),
  );
  await cp(join(cliRoot, 'dist'), join(scratch, 'cli/dist'), { recursive: true });
  await cp(join(cliRoot, 'package.json'), join(scratch, 'cli/package.json'));
  await cp(join(cliRoot, 'infra'), join(scratch, 'cli/infra'), { recursive: true });
  await writeFile(join(scratch, 'cli/infra/compose/compose.yaml'), composeFile);
  await writeFile(
    join(scratch, 'cli/server-images.json'),
    JSON.stringify({ ...releaseManifest(), version }),
  );
  vi.stubEnv('MALM_BIN', join(scratch, 'cli/dist/index.js'));
  await mkdir(join(scratch, 'bin'));
  await writeFile(join(scratch, 'bin/docker'), pausingDocker, { mode: 0o755 });
});

const containersOf = (project: string) =>
  docker('ps', '--all', '--quiet', '--filter', `label=com.docker.compose.project=${project}`);

const removeContainers = async (project: string) => {
  await docker('rm', '--force', ...(await containersOf(project)));
};

const removeVolumes = async (project: string) => {
  const filter = `label=com.docker.compose.project=${project}`;
  const volumes = await docker('volume', 'ls', '--quiet', '--filter', filter);
  if (volumes.length > 0) {
    await docker('volume', 'rm', ...volumes);
  }
};

afterAll(async () => {
  await Promise.all(
    projects.map(async (project) => {
      if ((await containersOf(project)).length > 0) {
        await removeContainers(project);
      }
      await removeVolumes(project);
      await docker('network', 'rm', `${project}_default`).catch(() => undefined);
    }),
  );
  if (scratch) {
    await rm(scratch, { recursive: true, force: true });
  }
}, 120_000);

/** A Compose project of this test's own, and the homes that reach for it. */
const newProject = () => {
  const project = `${mark}-${String(projects.length)}`;
  projects.push(project);
  const volume = `${project}_postgresql-data`;
  const ports = new Map<string, number>();
  return {
    project,
    home: (name: string) => join(scratch, `${project}-${name}`),
    /** `ok`, or the code the command failed with. */
    server: async (home: string, args: string[], env: NodeJS.ProcessEnv = {}) => {
      const chosen = ports.get(home) ?? (await freePort());
      ports.set(home, chosen);
      const port = args[0] === 'up' && args.length === 1 ? ['--port', String(chosen)] : [];
      const { envelope } = await malm(
        { home, project, origin: '', apiKey: null },
        ['server', ...args, ...port],
        {
          cwd: scratch,
          timeoutMs: 240_000,
          env: {
            PATH: `${join(scratch, 'bin')}:${process.env['PATH'] ?? ''}`,
            REAL_PATH: process.env['PATH'],
            // The tests run with an empty HOME, where Docker Desktop and OrbStack keep Compose.
            DOCKER_CONFIG: join(userInfo().homedir, '.docker'),
            ...env,
          },
        },
      );
      return envelope.ok ? 'ok' : envelope.error?.code;
    },
    store: (text: string) =>
      docker('exec', `${project}-postgresql-1`, 'sh', '-c', `echo ${text} > /data/stored`),
    /** What the database volume holds; `gone` when the volume was deleted. */
    stored: async () =>
      (await docker('volume', 'ls', '--quiet', '--filter', `name=^${volume}$`)).length === 0
        ? 'gone'
        : (
            await docker(
              'run',
              '--rm',
              '--volume',
              `${volume}:/data`,
              image,
              'sh',
              '-c',
              'cat /data/* 2>/dev/null || echo empty',
            )
          )[0],
  };
};

describe.skipIf(skip).concurrent('two homes on one Compose project', { timeout: 300_000 }, () => {
  test('a record that outlived its server gives no right to the volumes of the next one', async () => {
    const { project, home, server, store, stored } = newProject();
    expect(await server(home('a'), ['up'])).toBe('ok');
    await removeContainers(project);
    await removeVolumes(project);
    expect(await server(home('b'), ['up'])).toBe('ok');
    await store('from-b');
    await removeContainers(project);

    expect({
      down: await server(home('a'), ['down']),
      up: await server(home('a'), ['up']),
      reset: await server(home('a'), ['reset', '--yes']),
      stored: await stored(),
    }).toStrictEqual({
      down: 'PROJECT_IN_USE',
      up: 'PROJECT_IN_USE',
      reset: 'PROJECT_IN_USE',
      stored: 'from-b',
    });
    expect(await server(home('b'), ['up'])).toBe('ok');
    expect(await stored()).toBe('from-b');
  });

  test.each([
    // Where a source build spends minutes: after the first check, before the next.
    ['while the other still builds', 'info --format {{.OSType}}'],
    // After every check but the one that follows each `volume create`.
    ['at the same moment', 'volume create'],
  ])('of two first installs %s, the late one changes nothing', async (_when, holdAt) => {
    const { project, home, server, store, stored } = newProject();
    const hold = join(scratch, `${project}.hold`);
    const late = server(home('b'), ['up'], { HOLD: hold, HOLD_AT: holdAt });
    await expect
      .poll(() => readFile(`${hold}.waiting`, 'utf8').catch(() => 'no'), { timeout: 60_000 })
      .toBe('');
    expect(await server(home('a'), ['up'])).toBe('ok');
    await store('from-a');
    const before = await containersOf(project);
    await writeFile(hold, '');

    expect({
      up: await late,
      down: await server(home('b'), ['down']),
      containers: await containersOf(project),
      stored: await stored(),
    }).toStrictEqual({
      up: 'PROJECT_IN_USE',
      down: 'PROJECT_IN_USE',
      containers: before,
      stored: 'from-a',
    });
    expect(await server(home('a'), ['down'])).toBe('ok');
    expect(await stored()).toBe('gone');
  });

  test('a copied home does not own the volumes, and a symlink to the home does', async () => {
    const { project, home, server, store, stored } = newProject();
    expect(await server(home('a'), ['up'])).toBe('ok');
    await store('from-a');
    await removeContainers(project);
    await cp(home('a'), home('copy'), { recursive: true });
    expect({
      down: await server(home('copy'), ['down']),
      up: await server(home('copy'), ['up']),
      stored: await stored(),
    }).toStrictEqual({ down: 'PROJECT_IN_USE', up: 'PROJECT_IN_USE', stored: 'from-a' });

    await symlink(home('a'), home('link'));
    expect(await server(home('link'), ['down'])).toBe('ok');
    expect(await stored()).toBe('gone');
  });

  test('another home at the same path, as on a shared remote Docker, is another home', async () => {
    const { project, home, server, store, stored } = newProject();
    const other = newProject();
    expect(await server(home('a'), ['up'])).toBe('ok');
    await store('from-a');
    const before = await containersOf(project);
    await rename(home('a'), home('elsewhere'));
    // Nothing recorded here, beside running containers.
    expect(await server(home('a'), ['up', '--port', String(await freePort())])).toBe(
      'PROJECT_IN_USE',
    );
    expect(await server(home('a'), ['down'])).toBe('ok');
    // The same with an install of its own, so a record and an id.
    expect(await other.server(home('a'), ['up'])).toBe('ok');
    expect({
      up: await server(home('a'), ['up']),
      down: await server(home('a'), ['down']),
      downWithoutValues: await rm(join(home('a'), 'server/compose/malm.env')).then(() =>
        server(home('a'), ['down']),
      ),
      containers: await containersOf(project),
      stored: await stored(),
    }).toStrictEqual({
      up: 'PROJECT_IN_USE',
      down: 'PROJECT_IN_USE',
      downWithoutValues: 'COMPOSE_DOWN_FAILED',
      containers: before,
      stored: 'from-a',
    });
  });

  test('down deletes nothing for a home that lost its values, and a lost key does not stop it', async () => {
    const { project, home, server, store, stored } = newProject();
    expect(await server(home('a'), ['up'])).toBe('ok');
    await store('from-a');
    const values = join(home('a'), 'server/compose/malm.env');
    const record = join(home('a'), 'server/state.json');
    const [savedValues, savedRecord] = await Promise.all(
      [values, record].map((path) => readFile(path)),
    );

    await writeFile(values, 'MALM_PORT=3100\nnot a value\n');
    expect(await server(home('a'), ['down'])).toBe('COMPOSE_DOWN_FAILED');
    await rm(values);
    expect(await server(home('a'), ['down'])).toBe('COMPOSE_DOWN_FAILED');
    await removeContainers(project);
    await rm(record);
    expect(await server(home('a'), ['down'])).toBe('PROJECT_IN_USE');
    expect(await stored()).toBe('from-a');

    await writeFile(values, savedValues ?? '', { mode: 0o600 });
    await writeFile(record, savedRecord ?? '');
    await rm(join(home('a'), 'server/compose/secret-keys.json'));
    expect(await server(home('a'), ['down'])).toBe('ok');
    expect(await stored()).toBe('gone');
  });

  test('an old record without values cannot delete the unmarked volumes of another home', async () => {
    const { project, home, server, store, stored } = newProject();
    expect(await server(home('a'), ['up'], { NO_MARK: '1' })).toBe('ok');
    await removeContainers(project);
    await removeVolumes(project);
    expect(await server(home('b'), ['up'], { NO_MARK: '1' })).toBe('ok');
    await store('from-b');
    await removeContainers(project);
    await rm(join(home('a'), 'server/compose/malm.env'));
    expect(await server(home('a'), ['down'])).toBe('COMPOSE_DOWN_FAILED');
    expect(await stored()).toBe('from-b');
  });

  test('a server from before volumes named their owner keeps working for its home', async () => {
    const { project, home, server, store, stored } = newProject();
    expect(await server(home('a'), ['up'], { NO_MARK: '1' })).toBe('ok');
    await store('from-a');
    expect(await server(home('a'), ['up'])).toBe('ok');
    await removeContainers(project);
    expect(await server(home('b'), ['down'])).toBe('PROJECT_IN_USE');
    expect(await server(home('a'), ['up'])).toBe('ok');
    expect(await stored()).toBe('from-a');
    expect(await server(home('a'), ['down'])).toBe('ok');
    expect(await stored()).toBe('gone');
  });
});
