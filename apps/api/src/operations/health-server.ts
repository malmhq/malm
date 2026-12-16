import { createServer } from 'node:http';

/** Serve GET /health/live and /health/ready on loopback for a process with no HTTP API. */
export const startHealthServer = async (port: number, ready: () => boolean) => {
  const server = createServer((request, response) => {
    const body =
      request.method !== 'GET'
        ? undefined
        : request.url === '/health/live'
          ? { status: 200, json: { status: 'alive' } }
          : request.url === '/health/ready'
            ? ready()
              ? { status: 200, json: { status: 'ready' } }
              : { status: 503, json: { status: 'not_ready' } }
            : undefined;
    response.writeHead(body?.status ?? 404, { 'content-type': 'application/json' });
    response.end(body ? JSON.stringify(body.json) : undefined);
  });
  server.maxConnections = 16;
  server.headersTimeout = 5000;
  server.requestTimeout = 5000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve, reject) =>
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
