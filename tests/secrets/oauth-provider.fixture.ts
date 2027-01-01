import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { expect } from 'vitest';

export const issuer = 'https://login.example.com';
export const mcpOrigin = 'https://mcp.example.com';
export const resource = `${mcpOrigin}/mcp`;

const certificate = (directory: string) => {
  const key = join(directory, 'provider-key.pem');
  const ca = join(directory, 'provider-cert.pem');
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=*.example.com']
      .concat(['-addext', 'subjectAltName=DNS:login.example.com,DNS:mcp.example.com'])
      .concat(['-keyout', key, '-out', ca]),
    { stdio: 'ignore' },
  );
  return { key: readFileSync(key), cert: readFileSync(ca), ca };
};

type Answer = { status: number; body?: object; headers?: Record<string, string> };
const refused: Answer = { status: 400, body: { error: 'invalid_grant' } };

/** The authorization server and the MCP server it protects, as strict as OAuth 2.1 asks. */
const provider = () => {
  const redirects = new Map<string, string>();
  const codes = new Map<string, URLSearchParams>();
  const live = { access: '', refresh: '' };
  const issued: string[] = [];

  const register = (body: string): Answer => {
    const client: unknown = JSON.parse(body);
    // A plain-http loopback redirect is only valid for a native client (RFC 8252).
    expect(client).toMatchObject({
      application_type: 'native',
      token_endpoint_auth_method: 'none',
      redirect_uris: [expect.any(String)],
    });
    const id = randomUUID();
    redirects.set(id, /"redirect_uris":\["([^"]+)"\]/u.exec(body)?.[1] ?? '');
    return { status: 201, body: { client_id: id, token_endpoint_auth_method: 'none' } };
  };
  const authorize = (query: URLSearchParams): Answer => {
    const redirect = query.get('redirect_uri') ?? '';
    if (
      redirects.get(query.get('client_id') ?? '') !== redirect ||
      query.get('code_challenge_method') !== 'S256'
    ) {
      return refused;
    }
    const code = randomUUID();
    codes.set(code, query);
    issued.push(code);
    const location = new URL(redirect);
    location.searchParams.set('code', code);
    location.searchParams.set('state', query.get('state') ?? '');
    return { status: 302, headers: { location: location.href } };
  };
  const exchanges = (form: URLSearchParams) => {
    const code = form.get('code') ?? '';
    const asked = codes.get(code);
    codes.delete(code);
    if (!asked) {
      return false;
    }
    return (
      asked.get('client_id') === form.get('client_id') &&
      asked.get('redirect_uri') === form.get('redirect_uri') &&
      asked.get('code_challenge') ===
        createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url')
    );
  };
  const token = (form: URLSearchParams): Answer => {
    const isRefresh = form.get('grant_type') === 'refresh_token';
    if (isRefresh ? form.get('refresh_token') !== live.refresh : !exchanges(form)) {
      return refused;
    }
    live.access = `access-${randomUUID()}`;
    live.refresh = `refresh-${randomUUID()}`;
    issued.push(live.access, live.refresh);
    // The first token is too short for a trial, so the trial has to refresh it.
    const body = { access_token: live.access, refresh_token: live.refresh, token_type: 'Bearer' };
    return { status: 200, body: { ...body, expires_in: isRefresh ? 3600 : 60 } };
  };
  const mcp = (authorization: string | undefined): Answer =>
    authorization === `Bearer ${live.access}`
      ? { status: 200, body: { jsonrpc: '2.0', id: 1, result: { tools: [] } } }
      : { status: 401, headers: { 'www-authenticate': 'Bearer' } };
  const answer = async (request: IncomingMessage): Promise<Answer> => {
    const url = new URL(request.url ?? '/', `https://${request.headers.host ?? ''}`);
    const body = await text(request);
    const routes: Record<string, () => Answer> = {
      [resource]: () => mcp(request.headers.authorization),
      [`${mcpOrigin}/.well-known/oauth-protected-resource/mcp`]: () => ({
        status: 200,
        body: { resource, authorization_servers: [issuer] },
      }),
      [`${issuer}/.well-known/oauth-authorization-server`]: () => ({
        status: 200,
        body: {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          registration_endpoint: `${issuer}/register`,
          code_challenge_methods_supported: ['S256'],
        },
      }),
      [`${issuer}/register`]: () => register(body),
      [`${issuer}/authorize`]: () => authorize(url.searchParams),
      [`${issuer}/token`]: () => token(new URLSearchParams(body)),
    };
    return routes[url.origin + url.pathname]?.() ?? { status: 404 };
  };
  return { answer, issued };
};

/** Serves the fake provider on loopback; `oauth-provider.preload.ts` sends HTTPS calls to it. */
export const startOAuthProvider = async (directory: string) => {
  const { ca, ...tls } = certificate(directory);
  const { answer, issued } = provider();
  const server = createServer(tls, (request, response) => {
    void answer(request).then(
      ({ status, body, headers }) => {
        response.writeHead(status, { 'content-type': 'application/json', ...headers });
        response.end(body ? JSON.stringify(body) : undefined);
      },
      () => {
        response.writeHead(500).end();
      },
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  expect.assert(address && typeof address !== 'string');
  return {
    env: { FAKE_PROVIDER_PORT: String(address.port), FAKE_PROVIDER_CA: ca },
    /** Every code and token the provider gave out. */
    issued,
    close: () => new Promise((done) => server.close(done)),
  };
};
