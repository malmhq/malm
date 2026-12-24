import type * as Files from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { toJsonValue } from '@malm/contracts';
import { inputManifestSchema } from '@malm/eval-contracts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';

/**
 * Staging writes under a fixed root-owned directory. The test moves that root into a
 * temporary directory and stubs only the reported owner.
 */
const sandbox = vi.hoisted(() => ({ root: '' }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const files = await importOriginal<typeof Files>();
  const moved = (path: unknown) => {
    const text = String(path);
    return text === '/var' || text.startsWith('/var/lib') ? sandbox.root + text : text;
  };
  const rootOwned = <Stats extends object>(stats: Stats) => Object.assign(stats, { uid: 0 });
  return {
    ...files,
    mkdir: (path: string, options: Parameters<typeof Files.mkdir>[1]) =>
      files.mkdir(moved(path), options),
    lstat: async (path: string) => rootOwned(await files.lstat(moved(path))),
    link: (from: string, to: string) => files.link(moved(from), moved(to)),
    unlink: (path: string) => files.unlink(moved(path)),
    readFile: (path: string) => files.readFile(moved(path)),
    open: async (path: string, flags?: string | number, mode?: number) => {
      const handle = await files.open(moved(path), flags, mode);
      const inspect = handle.stat.bind(handle);
      return Object.assign(handle, { stat: async () => rootOwned(await inspect()) });
    },
  };
});
import { stageControllerInputs } from '../../../apps/api/src/evals/executions/controller/preparation/inputs.ts';

const bucket = 'inputs';
const hash = (body: Buffer) => createHash('sha256').update(body).digest('hex');
let s3: Awaited<ReturnType<typeof startFakeS3>>;

beforeAll(async () => {
  sandbox.root = await realpath(await mkdtemp(join(tmpdir(), 'malm-inputs-')));
  const files = await vi.importActual<typeof Files>('node:fs/promises');
  await files.mkdir(`${sandbox.root}/var/lib/malm/work`, { recursive: true, mode: 0o700 });
  s3 = await startFakeS3(bucket);
});
afterAll(async () => {
  await s3.close();
  await rm(sandbox.root, { recursive: true, force: true });
});

test('a preparation retry accepts an already staged input larger than 8 MiB', async () => {
  const scope = {
    org_id: randomUUID(),
    evaluation_id: randomUUID(),
    execution_id: randomUUID(),
    request_id: randomUUID(),
    controller_id: randomUUID(),
    action_revision: 1,
  };
  const upload = randomUUID();
  const prefix = `orgs/${scope.org_id}/evaluations/${scope.evaluation_id}/inputs/${upload}`;
  const body = Buffer.alloc(9 * 1024 ** 2, 7);
  const file = { path: 'tool.bin', bytes: body.length, sha256: hash(body) };
  const key = `${prefix}/files/0-${file.sha256}`;
  await s3.store.replace({ bucket, key, ...file }, Readable.from([body]));
  const manifest = await s3.store.putJson(
    { bucket, key: `${prefix}/manifest.json` },
    toJsonValue({
      schema_version: 1,
      org_id: scope.org_id,
      evaluation_id: scope.evaluation_id,
      revision: 1,
      upload_id: upload,
      files: [{ ...file, key }],
    }),
  );
  const source = {
    bucket,
    ref: { key: manifest.key, sha256: manifest.sha256, bytes: manifest.bytes, revision: 1 },
    signal: new AbortController().signal,
  };

  const directory = await stageControllerInputs(s3.store, scope, source);
  await expect(stageControllerInputs(s3.store, scope, source)).resolves.toBe(directory);
  const staged = await readFile(join(directory, file.path));
  expect([staged.length, hash(staged)]).toStrictEqual([file.bytes, file.sha256]);
});

const pick = ({ org_id, evaluation_id }: { org_id: string; evaluation_id: string }) => ({
  org_id,
  evaluation_id,
});

/** A run manifest whose one file was sealed by the named organization and evaluation. */
const runManifestOf = async (owner: { org_id: string; evaluation_id: string } | undefined) => {
  const scope = {
    org_id: randomUUID(),
    evaluation_id: randomUUID(),
    execution_id: randomUUID(),
    request_id: randomUUID(),
    controller_id: randomUUID(),
    action_revision: 1,
  };
  const { org_id, evaluation_id } = owner ?? scope;
  const body = Buffer.from('packed');
  const file = { path: 'tool.tgz', bytes: body.length, sha256: hash(body) };
  const elsewhere = `orgs/${org_id}/evaluations/${evaluation_id}/inputs/${randomUUID()}`;
  const key = `${elsewhere}/files/0-${file.sha256}`;
  await s3.store.replace({ bucket, key, ...file }, Readable.from([body]));
  const id = randomUUID();
  const manifest = await s3.store.putJson(
    {
      bucket,
      key: `orgs/${scope.org_id}/evaluations/${scope.evaluation_id}/inputs/${id}/manifest.json`,
    },
    toJsonValue({
      schema_version: 1,
      org_id: scope.org_id,
      evaluation_id: scope.evaluation_id,
      revision: 1,
      upload_id: id,
      files: [{ ...file, key }],
    }),
  );
  const ref = { key: manifest.key, sha256: manifest.sha256, bytes: manifest.bytes, revision: 1 };
  return { scope, source: { bucket, ref, signal: new AbortController().signal } };
};

test('a run manifest may name a file another upload of the same evaluation sealed', async () => {
  const { scope, source } = await runManifestOf(undefined);
  const directory = await stageControllerInputs(s3.store, scope, source);
  await expect(readFile(join(directory, 'tool.tgz'))).resolves.toStrictEqual(Buffer.from('packed'));
});

test.each([
  {
    name: 'another organization',
    owner: (_org: string, evaluation: string) => [randomUUID(), evaluation],
  },
  { name: 'another evaluation', owner: (org: string) => [org, randomUUID()] },
])('a run manifest naming a file of $name is refused', async ({ owner }) => {
  const { scope, source } = await runManifestOf(undefined);
  const [org = '', evaluation = ''] = owner(scope.org_id, scope.evaluation_id);
  const foreign = await runManifestOf({ org_id: org, evaluation_id: evaluation });
  // Keep this run's identity; take only the manifest that names the foreign file.
  const manifest = await s3.store.readJson(
    { bucket, key: foreign.source.ref.key },
    inputManifestSchema,
  );
  const id = randomUUID();
  const forged = await s3.store.putJson(
    {
      bucket,
      key: `orgs/${scope.org_id}/evaluations/${scope.evaluation_id}/inputs/${id}/manifest.json`,
    },
    toJsonValue({ ...manifest, ...pick(scope), upload_id: id }),
  );
  const ref = { key: forged.key, sha256: forged.sha256, bytes: forged.bytes, revision: 1 };
  await expect(stageControllerInputs(s3.store, scope, { ...source, ref })).rejects.toThrow(
    'Frozen input ownership differs from the execution.',
  );
});
