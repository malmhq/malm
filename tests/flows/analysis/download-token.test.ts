import { once } from 'node:events';
import { createServer } from 'node:http';
import { sha256 } from '@malm/contracts';
import { expect, test } from 'vitest';
import { artifactBytes } from '../../../apps/cli/src/api-client/evals/results/transfer.ts';
import { registerKeyRefresh } from '../../../apps/cli/src/api-client/key-refresh.ts';

test('a file download renews a spent access token', async () => {
  const content = 'evidence';
  const sent: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    sent.push(request.headers.authorization);
    if (request.headers.authorization === 'Bearer new') {
      response.writeHead(200, {
        'Content-Length': String(content.length),
        'X-Content-SHA256': sha256(Buffer.from(content)),
      });
      response.end(content);
    } else {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          error: {
            code: 'ORG_CLI_TOKEN_INVALID',
            message: 'Sign in again.',
            retryable: false,
            request_id: 'req-1',
            hint: 'Sign in again.',
          },
        }),
      );
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    expect.assert(address && typeof address !== 'string');
    registerKeyRefresh('oauth:old', () => Promise.resolve('oauth:new'));
    const chunks: Uint8Array[] = [];
    await artifactBytes(
      { origin: `http://127.0.0.1:${String(address.port)}`, key: 'oauth:old' },
      {
        path: '/v1/file',
        expected: { path: 'file', bytes: content.length, sha256: sha256(Buffer.from(content)) },
        consume: (chunk) => {
          chunks.push(chunk);
          return Promise.resolve();
        },
        signal: new AbortController().signal,
      },
    );
    expect(Buffer.concat(chunks).toString()).toBe(content);
    expect(sent).toStrictEqual(['Bearer old', 'Bearer new']);
  } finally {
    server.close();
  }
});
