import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { expect, test } from 'vitest';
import { createObjectStore, ObjectStoreError } from './objects.ts';

const bucket = 'malm-tests';
const body = Buffer.from('sealed evidence');
const digest = createHash('sha256').update(body).digest('hex');
const stagingKey = `orgs/o/evaluations/e/executions/x/staging/trials/t/0/${digest}/1/result.json`;
const sealedKey = `orgs/o/evaluations/e/executions/x/trials/t/0/${digest}/1/result.json`;
const reference = { bucket, key: sealedKey, bytes: body.byteLength, sha256: digest };

type FakeS3State = {
  objects: Map<string, Buffer>;
  gets: Map<string, number>;
  puts: Array<{ key: string; ifNoneMatch: string | undefined }>;
  onGet: (key: string, attempt: number) => 'reset' | 'corrupt' | undefined;
};
type FakeS3Exchange = { request: IncomingMessage; response: ServerResponse; key: string };

const handleFakePut = (state: FakeS3State, exchange: FakeS3Exchange, chunks: Buffer[]) => {
  const { request, response, key } = exchange;
  state.puts.push({ key, ifNoneMatch: request.headers['if-none-match'] });
  if (request.headers['if-none-match'] === '*' && state.objects.has(key)) {
    response.writeHead(412, { 'content-type': 'application/xml' });
    response.end('<Error><Code>PreconditionFailed</Code><Message>exists</Message></Error>');
    return;
  }
  state.objects.set(key, Buffer.concat(chunks));
  response.writeHead(200);
  response.end();
};

const handleFakeGet = (state: FakeS3State, exchange: FakeS3Exchange) => {
  const { request, response, key } = exchange;
  const attempt = (state.gets.get(key) ?? 0) + 1;
  state.gets.set(key, attempt);
  const action = state.onGet(key, attempt);
  if (action === 'reset') {
    request.socket.destroy();
    return;
  }
  const stored = state.objects.get(key);
  if (!stored) {
    response.writeHead(404, { 'content-type': 'application/xml' });
    response.end('<Error><Code>NoSuchKey</Code><Message>missing</Message></Error>');
    return;
  }
  const payload = action === 'corrupt' ? Buffer.from(stored.map((byte) => byte ^ 0xff)) : stored;
  response.writeHead(200, { 'content-length': String(payload.byteLength) });
  response.end(payload);
};

const startFakeS3 = async (onGet: FakeS3State['onGet']) => {
  const state: FakeS3State = {
    objects: new Map<string, Buffer>([
      [stagingKey, body],
      [sealedKey, body],
    ]),
    gets: new Map<string, number>(),
    puts: [],
    onGet,
  };
  const { gets, puts } = state;
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    const key = decodeURIComponent(path.slice(bucket.length + 2));
    const exchange = { request, response, key };
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      if (request.method === 'PUT') {
        handleFakePut(state, exchange, chunks);
      } else if (request.method === 'GET') {
        handleFakeGet(state, exchange);
      } else {
        response.writeHead(405);
        response.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Fake S3 did not bind a TCP port.');
  }
  const store = createObjectStore({
    endpoint: `http://127.0.0.1:${String(address.port)}`,
    region: 'test',
    accessKeyId: 'test',
    secretAccessKey: 'test',
  });
  return {
    store,
    gets,
    puts,
    close: async () => {
      store.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        }),
      );
    },
  };
};

test('duplicate seal retries the verification GET once after a connection reset', async () => {
  const fake = await startFakeS3((key, attempt) =>
    key === sealedKey && attempt === 1 ? 'reset' : undefined,
  );
  try {
    await expect(fake.store.seal(reference, stagingKey)).resolves.toStrictEqual(reference);
    expect(fake.gets.get(sealedKey)).toBe(2);
    expect(fake.puts).toStrictEqual([{ key: sealedKey, ifNoneMatch: '*' }]);
  } finally {
    await fake.close();
  }
});

test('duplicate seal keeps the unavailable category after one failed retry', async () => {
  const fake = await startFakeS3((key) => (key === sealedKey ? 'reset' : undefined));
  try {
    let error: unknown;
    try {
      await fake.store.seal(reference, stagingKey);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ObjectStoreError);
    expect(error).toMatchObject({ code: 'object_store_unavailable' });
    expect(fake.gets.get(sealedKey)).toBe(2);
  } finally {
    await fake.close();
  }
});

test('duplicate seal does not retry a verification mismatch', async () => {
  const fake = await startFakeS3((key, attempt) =>
    key === sealedKey && attempt === 1 ? 'corrupt' : undefined,
  );
  try {
    let error: unknown;
    try {
      await fake.store.seal(reference, stagingKey);
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: 'object_conflict' });
    expect(fake.gets.get(sealedKey)).toBe(1);
  } finally {
    await fake.close();
  }
});

test('staged cleanup refuses every key outside the staged prefix', async () => {
  const stagedKey = `staged/${'a'.repeat(40)}/1-1/api-image.tar.gz`;
  const fake = await startFakeS3(() => undefined);
  try {
    await expect(fake.store.listPrefix({ bucket, prefix: 'releases/' })).rejects.toMatchObject({
      code: 'object_conflict',
    });
    await expect(fake.store.listPrefix({ bucket, prefix: 'staged' })).rejects.toMatchObject({
      code: 'object_conflict',
    });
    await expect(
      fake.store.deleteObjects({ bucket, keys: ['releases/product/last-ready.json'] }),
    ).rejects.toMatchObject({ code: 'object_conflict' });
    await expect(
      fake.store.deleteObjects({ bucket, keys: [`staged/${'a'.repeat(40)}/../releases/x`] }),
    ).rejects.toMatchObject({ code: 'object_conflict' });
    await expect(
      fake.store.deleteObjects({
        bucket,
        keys: Array.from({ length: 1001 }, (_, index) => `${stagedKey}/${String(index)}`),
      }),
    ).rejects.toMatchObject({ code: 'object_conflict' });
    await expect(fake.store.deleteObjects({ bucket, keys: [] })).resolves.toBeUndefined();
  } finally {
    await fake.close();
  }
});
