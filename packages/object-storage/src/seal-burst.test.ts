import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { expect, onTestFinished, test } from 'vitest';
import { createObjectStore } from './objects.ts';

const bucket = 'malm-tests';
// Large enough that a read stays open until it is consumed, small enough to share the client pool.
const body = Buffer.alloc(1024 ** 2, 'e');
const digest = createHash('sha256').update(body).digest('hex');

/** Every staged object holds the same bytes; a sealed one is kept once written. */
const startFakeS3 = async () => {
  const sealed = new Set<string>();
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    request.resume();
    request.on('end', () => {
      if (request.method === 'PUT') {
        sealed.add(path);
        response.writeHead(200);
        response.end();
        return;
      }
      response.writeHead(200, { 'content-length': String(body.byteLength) });
      response.end(body);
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
  onTestFinished(() => {
    store.close();
    server.closeAllConnections();
    server.close();
  });
  return { store, sealed };
};

test('more seals at once than the client has connections all finish', async () => {
  const { store, sealed } = await startFakeS3();
  await Promise.all(
    Array.from({ length: 128 }, (_, index) =>
      store.seal(
        { bucket, key: `objects/${String(index)}`, bytes: body.byteLength, sha256: digest },
        `staging/${String(index)}`,
      ),
    ),
  );
  expect(sealed.size).toBe(128);
}, 30_000);
