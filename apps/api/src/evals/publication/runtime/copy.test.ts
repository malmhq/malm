import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, expect, test, vi } from 'vitest';
import { createObjectStore } from '@malm/object-storage';
import { openDatabase } from '../../../database/connection.ts';

const org = '30000000-0000-4000-8000-000000000001';
const evaluation = '30000000-0000-4000-8000-000000000002';
const execution = '30000000-0000-4000-8000-000000000003';
const first = '30000000-0000-4000-8000-0000000000a1';
const second = '30000000-0000-4000-8000-0000000000a2';
const sha = (body: string) => createHash('sha256').update(body).digest('hex');
const bodies = {
  'report.html': '<p>report</p>',
  'results.json': '{"results":true}',
  'traces/t1.json': '{"trace":1}',
  'traces/t2.json': '{"trace":2}',
};
const manifest = {
  redaction_checked: true,
  files: Object.entries(bodies).map(([path, body]) => ({
    path,
    bytes: Buffer.byteLength(body),
    sha256: sha(body),
  })),
};

// The publications row and the object buckets, held in memory.
const row: {
  request_id: string;
  copy_state: string;
  copy_prefix: unknown;
  copy_revision: unknown;
} = {
  request_id: first,
  copy_state: 'pending',
  copy_prefix: null,
  copy_revision: null,
};
const objects = new Map<string, string>();
let duringCopy: (() => void) | undefined;

const dialect = new PgDialect();
const client = {
  execute: (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
    const { sql: text, params } = dialect.sqlToQuery(query);
    if (
      text.startsWith('UPDATE') &&
      params.at(-1) === row.request_id &&
      row.copy_state === 'pending'
    ) {
      row.copy_state = text.includes("'copied'") ? 'copied' : 'failed';
      if (row.copy_state === 'copied') {
        [row.copy_prefix, row.copy_revision] = params;
      }
    }
    return Promise.resolve({ rows: [] });
  },
};
vi.mock('../../../database/client.ts', () => ({
  inOrganization: (_pool: unknown, _principal: unknown, work: (c: typeof client) => unknown) =>
    work(client),
  inOrganizationWrite: (_pool: unknown, _principal: unknown, work: (c: typeof client) => unknown) =>
    work(client),
}));
vi.mock('../../results/controller-execution.ts', () => ({
  readControllerExecutionResultRow: () =>
    Promise.resolve({ prefix: 'private-prefix', ref: { sha256: 'b'.repeat(64) } }),
  readControllerExecutionCheckpoint: () => Promise.resolve(manifest),
}));

const { finishCopies } = await import('./copy.ts');

const store = createObjectStore({
  endpoint: 'http://127.0.0.1:1',
  region: 'test',
  accessKeyId: 'test',
  secretAccessKey: 'test',
});
vi.spyOn(store, 'readVerified').mockImplementation(({ key }) => {
  duringCopy?.();
  return Promise.resolve(Readable.from([objects.get(`private/${key}`) ?? '']));
});
const copy = () =>
  finishCopies(
    {
      apiPool: openDatabase('postgresql://unused@127.0.0.1:1/unused'),
      store,
      privateBucket: 'private',
      publicationBucket: 'public',
    },
    [{ org_id: org, evaluation_id: evaluation, execution_id: execution, request_id: first }],
  );

beforeEach(() => {
  Object.assign(row, {
    request_id: first,
    copy_state: 'pending',
    copy_prefix: null,
    copy_revision: null,
  });
  objects.clear();
  duringCopy = undefined;
  for (const body of Object.values(bodies)) {
    objects.set(`private/private-prefix/objects/${sha(body)}`, body);
  }
});

test('a newer request that arrives during the copy keeps its pending state', async () => {
  duringCopy = () => {
    row.request_id = second;
  };
  await copy();
  expect(row.copy_state).toBe('pending');
  expect(row.request_id).toBe(second);
});
