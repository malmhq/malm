import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { expect, test, onTestFinished } from 'vitest';

import { assessWeb } from './index.ts';

type Reply = { status: number; body: string; contentType: string };

function respond(response: ServerResponse, reply: Reply): void {
  response.writeHead(reply.status, { 'content-type': reply.contentType });
  response.end(reply.body);
}

const markdownReply: Reply = { status: 200, body: '# Example', contentType: 'text/markdown' };
const jsonReply = (body: string): Reply => ({ status: 200, body, contentType: 'application/json' });
const homeHtml: Reply = {
  status: 200,
  body: '<html><head><title>Example</title><meta name="description" content="Example site"><link rel="stylesheet" href="/not-an-agent-resource.css"><link rel="ard" href="/ard.json"><link rel="alternate" type="text/markdown" href="/guide.md"><link rel="service-desc" href="/openapi.json"></head><body>Example</body></html>',
  contentType: 'text/html',
};

const routes: Record<string, Reply> = {
  '/header-mcp': jsonReply('{}'),
  '/robots.txt': {
    status: 200,
    body: 'User-agent: GPTBot\nAllow: /\n',
    contentType: 'text/plain',
  },
  '/ard.json': jsonReply('{"entries":[]}'),
  '/.well-known/ard.json': jsonReply('{"entries":[]}'),
  '/llms.txt': { ...markdownReply, body: '# Example\n\n[Guide](/guide.md)' },
  '/guide.md': markdownReply,
  '/pricing.md': markdownReply,
  '/auth.md': markdownReply,
  '/openapi.json': jsonReply('{}'),
  '/.well-known/api-catalog': jsonReply('{}'),
  '/.well-known/mcp': jsonReply('{}'),
  '/.well-known/agent-card.json': jsonReply('{}'),
};

function homeReply(request: IncomingMessage, response: ServerResponse): Reply {
  if (request.headers['accept'] === 'text/markdown' || request.headers['user-agent'] === 'GPTBot') {
    return markdownReply;
  }
  response.setHeader('link', '</header-mcp>; rel="mcp"');
  return homeHtml;
}

const notFound: Reply = { status: 404, body: 'Not found', contentType: 'text/plain' };

function requestHeaders(request: IncomingMessage): Record<string, string | undefined> {
  return {
    accept: request.headers['accept'],
    'user-agent': request.headers['user-agent'],
  };
}

test('assesses published agent resources through direct HTTP observations', async () => {
  const requests: Array<{ path: string; headers: Record<string, string | undefined> }> = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    requests.push({ path, headers: requestHeaders(request) });
    if (path === '/start') {
      response.writeHead(302, { location: '/home' });
      response.end();
      return;
    }
    respond(response, path === '/home' ? homeReply(request, response) : (routes[path] ?? notFound));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new TypeError('Test server address is unavailable');
  }
  const origin = `http://127.0.0.1:${String(address.port)}`;

  const report = await assessWeb(`${origin}/start`);
  const secondReport = await assessWeb(`${origin}/start`);

  expect(report.scope).toStrictEqual({
    source: 'local-http',
    cache: 'none',
    rendering: 'http-response-only',
    crawling: 'none',
  });
  expect(report.target).toStrictEqual({
    requested_url: `${origin}/start`,
    final_url: `${origin}/home`,
    origin,
  });
  expect(
    report.categories.map((category) => ({
      id: category.id,
      outcomes: category.checks.map((check) => [check.id, check.outcome]),
    })),
  ).toStrictEqual([
    {
      id: 'discoverability',
      outcomes: [
        ['robots-policy', 'pass'],
        ['ard-manifest', 'pass'],
        ['agent-guide', 'pass'],
        ['modular-agent-guide', 'pass'],
        ['pricing-documentation', 'pass'],
        ['authentication-documentation', 'pass'],
        ['openapi-specification', 'pass'],
        ['api-catalog', 'pass'],
        ['mcp-discovery', 'pass'],
        ['a2a-discovery', 'pass'],
      ],
    },
    {
      id: 'usability',
      outcomes: [
        ['page-response', 'pass'],
        ['page-title', 'pass'],
        ['page-description', 'pass'],
        ['declared-resource-retrieval', 'pass'],
        ['markdown-content-negotiation', 'pass'],
        ['bot-markdown-delivery', 'pass'],
      ],
    },
  ]);
  expect(report.summary).toStrictEqual({ pass: 16, fail: 0, advisory: 0, 'not-measured': 0 });
  expect(secondReport.summary).toStrictEqual(report.summary);
  expect(
    report.categories
      .find((category) => category.id === 'discoverability')
      ?.checks.find((check) => check.id === 'mcp-discovery')?.evidence,
  ).toStrictEqual([
    {
      kind: 'http-response',
      summary: 'MCP discovery response',
      url: `${origin}/header-mcp`,
      method: 'GET',
      request_headers: [
        { name: 'accept', value: '*/*' },
        { name: 'user-agent', value: 'malm-web-grade' },
      ],
      status: 200,
      content_type: 'application/json',
    },
  ]);
  expect(
    requests.filter((request) => request.path === '/home').map((request) => request.headers),
  ).toStrictEqual([
    { accept: '*/*', 'user-agent': 'malm-web-grade' },
    { accept: 'text/markdown', 'user-agent': 'malm-web-grade' },
    { accept: '*/*', 'user-agent': 'GPTBot' },
    { accept: '*/*', 'user-agent': 'malm-web-grade' },
    { accept: 'text/markdown', 'user-agent': 'malm-web-grade' },
    { accept: '*/*', 'user-agent': 'GPTBot' },
  ]);
});

test('does not follow a declared resource beyond the final origin', async () => {
  let externalRequests = 0;
  const external = createServer((_request, response) => {
    externalRequests += 1;
    respond(response, jsonReply('{}'));
  });
  await new Promise<void>((resolve) => external.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    external.close();
  });
  const externalAddress = external.address();
  if (!externalAddress || typeof externalAddress === 'string') {
    throw new TypeError('External test server address is unavailable');
  }
  const externalUrl = `http://127.0.0.1:${String(externalAddress.port)}/openapi.json`;

  const origin = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (path === '/resource') {
      response.writeHead(302, { location: externalUrl });
      response.end();
      return;
    }
    if (path !== '/') {
      respond(response, notFound);
      return;
    }
    respond(response, {
      status: 200,
      body: '<html><head><title>Example</title><meta name="description" content="Example site"><link rel="service-desc" href="/resource"></head></html>',
      contentType: 'text/html',
    });
  });
  await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    origin.close();
  });
  const address = origin.address();
  if (!address || typeof address === 'string') {
    throw new TypeError('Origin test server address is unavailable');
  }

  const report = await assessWeb(`http://127.0.0.1:${String(address.port)}/`);

  expect(externalRequests).toStrictEqual(0);
  expect(
    report.categories
      .find((category) => category.id === 'discoverability')
      ?.checks.find((check) => check.id === 'openapi-specification')?.outcome,
  ).toStrictEqual('advisory');
});
