import { expect, test } from 'vitest';
import { startMetricsServer } from './telemetry.ts';

test('private metrics server handles asynchronous data and shuts down cleanly', async () => {
  const server = await startMetricsServer(() => Promise.resolve('ok\n'), 0);
  try {
    expect.assert(server.address && typeof server.address !== 'string');
    expect(server.address.address).toBe('127.0.0.1');
    const origin = `http://127.0.0.1:${String(server.address.port)}`;
    const response = await fetch(origin + '/metrics');
    expect({ status: response.status, body: await response.text() }).toStrictEqual({
      status: 200,
      body: 'ok\n',
    });
    expect((await fetch(origin + '/other')).status).toBe(404);
  } finally {
    await server.close();
  }
});

test('failed async metric collection returns an unhealthy scrape rather than HTTP 200', async () => {
  const server = await startMetricsServer(
    () => Promise.reject(new Error('private database detail')),
    0,
  );
  try {
    expect.assert(server.address && typeof server.address !== 'string');
    const response = await fetch(`http://127.0.0.1:${String(server.address.port)}/metrics`);
    expect({ status: response.status, body: await response.text() }).toStrictEqual({
      status: 503,
      body: '',
    });
  } finally {
    await server.close();
  }
});
