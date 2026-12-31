import { expect, test } from 'vitest';
import { apiConfigSchema } from './config.schema.ts';
import { claudeClientSettings } from './secrets/claude-client.schema.ts';

const base = {
  DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:5432/unused',
  S3_ENDPOINT: 'http://127.0.0.1:9000',
  S3_ACCESS_KEY_ID: 'fixture',
  S3_SECRET_ACCESS_KEY: 'fixture',
  AUTH_DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:5432/auth',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'https://api.example.test',
};

test('the API refuses to start without the three built-in auth settings', () => {
  const config = apiConfigSchema.parse(base);
  expect(config.BETTER_AUTH_URL).toBe('https://api.example.test');
  for (const missing of ['AUTH_DATABASE_URL', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_URL'] as const) {
    for (const value of [undefined, '']) {
      const result = apiConfigSchema.safeParse({ ...base, [missing]: value });
      expect({
        success: result.success,
        paths: result.error?.issues.map((issue) => issue.path),
      }).toStrictEqual({ success: false, paths: [[missing]] });
    }
  }
});

test('MIN_CLI_VERSION accepts only an exact MAJOR.MINOR.PATCH version', () => {
  expect(apiConfigSchema.parse({ ...base, MIN_CLI_VERSION: '0.4.0' }).MIN_CLI_VERSION).toBe(
    '0.4.0',
  );
  expect(apiConfigSchema.parse({ ...base, MIN_CLI_VERSION: '' }).MIN_CLI_VERSION).toBeUndefined();
  for (const value of ['0.4', 'v0.4.0', '0.4.0-beta.1', 'latest', '04.0.0', '0.4.0.1']) {
    const result = apiConfigSchema.safeParse({ ...base, MIN_CLI_VERSION: value });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('MIN_CLI_VERSION');
    }
  }
});

const redirect = (uri: string, local: '0' | '1') =>
  apiConfigSchema.safeParse({
    ...base,
    SECRET_OAUTH_REDIRECT_URI: uri,
    LOCAL_PLAN_SECRETS: local,
  });
const callback = '/v1/secrets/oauth/callback';

test('the OAuth redirect may be loopback http on the local server only', () => {
  for (const host of ['127.0.0.1:3100', '[::1]:3100', 'localhost:3100']) {
    expect(redirect(`http://${host}${callback}`, '1').success).toBe(true);
    const hosted = redirect(`http://${host}${callback}`, '0');
    expect(hosted.error?.issues.map((issue) => issue.path)).toStrictEqual([
      ['SECRET_OAUTH_REDIRECT_URI'],
    ]);
  }
  expect(redirect(`https://api.example.test${callback}`, '0').success).toBe(true);
});

test('the OAuth redirect refuses non-loopback http even on the local server', () => {
  for (const uri of [
    `http://api.example.test${callback}`,
    `http://127.0.0.1.example.test${callback}`,
    `http://10.0.0.1${callback}`,
    `http://127.0.0.1:3100/other`,
  ]) {
    expect(redirect(uri, '1').success).toBe(false);
  }
});

test('REFUSED_SANDBOX_PROVIDERS is a list of known providers, empty by default', () => {
  const refused = (value: string | undefined) =>
    apiConfigSchema.safeParse({ ...base, REFUSED_SANDBOX_PROVIDERS: value });
  expect(refused(undefined).data?.REFUSED_SANDBOX_PROVIDERS).toStrictEqual([]);
  expect(refused('').data?.REFUSED_SANDBOX_PROVIDERS).toStrictEqual([]);
  expect(refused('docker, modal').data?.REFUSED_SANDBOX_PROVIDERS).toStrictEqual([
    'docker',
    'modal',
  ]);
  expect(refused('docker,nope').success).toBe(false);
});

test('TRUSTED_PROXY is a list of IPs or CIDR ranges, empty by default', () => {
  const proxy = (value: string | undefined) =>
    apiConfigSchema.safeParse({ ...base, TRUSTED_PROXY: value });
  expect(proxy(undefined).data?.TRUSTED_PROXY).toStrictEqual([]);
  expect(proxy('10.1.0.0, fd00::/8').data?.TRUSTED_PROXY).toStrictEqual(['10.1.0.0', 'fd00::/8']);
  for (const bad of ['true', '1', '10.0.0.0/99', 'proxy.internal']) {
    expect(proxy(bad).success).toBe(false);
  }
});

test('Google and GitHub sign-in are optional, and each pair is set together or not at all', () => {
  const unset = apiConfigSchema.parse(base);
  expect({
    google: unset.GOOGLE_CLIENT_ID,
    github: unset.GITHUB_CLIENT_ID,
  }).toStrictEqual({ google: undefined, github: undefined });
  expect(
    apiConfigSchema.safeParse({ ...base, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' })
      .success,
  ).toBe(true);
  expect(
    apiConfigSchema.safeParse({ ...base, GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '' }).success,
  ).toBe(true);
  for (const [set, missing] of [
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    ['GOOGLE_CLIENT_SECRET', 'GOOGLE_CLIENT_ID'],
    ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
    ['GITHUB_CLIENT_SECRET', 'GITHUB_CLIENT_ID'],
  ] as const) {
    const result = apiConfigSchema.safeParse({ ...base, [set]: 'value' });
    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([[missing]]);
  }
});

test('WEB_APP_ORIGIN is unset, or an https origin on a subdomain of the API parent domain', () => {
  const origin = (value: string) => apiConfigSchema.safeParse({ ...base, WEB_APP_ORIGIN: value });
  expect(origin('').data?.WEB_APP_ORIGIN).toBeUndefined();
  expect(origin('https://app.example.test').data?.WEB_APP_ORIGIN).toBe('https://app.example.test');
  for (const value of [
    'http://app.example.test',
    'https://app.example.test/path',
    'https://app.example.test/',
    'https://app.other.test',
    'https://example.test',
    'https://app.example.test.evil.test',
  ]) {
    expect(origin(value).error?.issues.map((issue) => issue.path)).toStrictEqual([
      ['WEB_APP_ORIGIN'],
    ]);
  }
});

test('WEB_APP_PREVIEW_DOMAIN needs a web app origin and a host under the API parent domain', () => {
  const issues = (values: Record<string, string>) =>
    apiConfigSchema.safeParse({ ...base, ...values }).error?.issues.map((issue) => issue.path);
  const app = { WEB_APP_ORIGIN: 'https://app.example.test' };
  expect(issues({ ...app, WEB_APP_PREVIEW_DOMAIN: 'preview.example.test' })).toBeUndefined();
  expect(issues({ WEB_APP_PREVIEW_DOMAIN: '' })).toBeUndefined();
  for (const values of [
    { WEB_APP_PREVIEW_DOMAIN: 'preview.example.test' },
    { ...app, WEB_APP_PREVIEW_DOMAIN: 'example.test' },
    { ...app, WEB_APP_PREVIEW_DOMAIN: 'preview.other.test' },
    { ...app, WEB_APP_PREVIEW_DOMAIN: '*.example.test' },
    { ...app, WEB_APP_PREVIEW_DOMAIN: 'Preview.example.test' },
    { ...app, WEB_APP_PREVIEW_DOMAIN: 'https://preview.example.test' },
  ]) {
    expect(issues(values)).toStrictEqual([['WEB_APP_PREVIEW_DOMAIN']]);
  }
});

const claudePlan = {
  CLAUDE_PLAN_CLIENT_ID: 'fake-client',
  CLAUDE_PLAN_SCOPE: 'fake-scope',
  CLAUDE_PLAN_DEVICE_AUTHORIZATION_URL: 'https://claude.test/device/code',
  CLAUDE_PLAN_TOKEN_URL: 'https://claude.test/token',
  CLAUDE_PLAN_VERIFICATION_ORIGIN: 'https://claude.test',
};

test('Claude plan sign-in is off with no setting, on with all five, and refused otherwise', () => {
  expect(claudeClientSettings(apiConfigSchema.parse(base))).toBeUndefined();
  expect(claudeClientSettings(apiConfigSchema.parse({ ...base, ...claudePlan }))).toStrictEqual({
    clientId: 'fake-client',
    scope: 'fake-scope',
    deviceAuthorizationUrl: 'https://claude.test/device/code',
    tokenUrl: 'https://claude.test/token',
    verificationOrigin: 'https://claude.test',
  });
  const refused = (change: Record<string, string>) =>
    apiConfigSchema.safeParse({ ...base, ...claudePlan, ...change }).error;
  for (const [name, value] of [
    ['CLAUDE_PLAN_CLIENT_ID', ''],
    ['CLAUDE_PLAN_DEVICE_AUTHORIZATION_URL', 'http://secret.test/device'],
    ['CLAUDE_PLAN_TOKEN_URL', 'not-a-secret-url'],
    ['CLAUDE_PLAN_VERIFICATION_ORIGIN', 'https://secret.test/path'],
    ['CLAUDE_PLAN_VERIFICATION_ORIGIN', 'http://secret.test'],
  ] as const) {
    const error = refused({ [name]: value });
    expect(error?.issues.map((issue) => issue.path)).toStrictEqual([[name]]);
    expect(error?.message).toContain(name);
    expect(error?.message).not.toContain('secret');
  }
});
