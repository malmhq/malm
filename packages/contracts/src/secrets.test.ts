import { expect, test } from 'vitest';
import { planLoginSecrets } from './secrets.ts';

const accessToken = 'access-token-sentinel-' + 'a'.repeat(40);
const idToken = 'id-token-sentinel-' + 'i'.repeat(40);
const refreshToken = 'refresh-token-sentinel-' + 'r'.repeat(40);
const accountId = 'account-id-sentinel';
// The shape the Codex login file has, with its short metadata.
const chatgptLogin = JSON.stringify({
  auth_mode: 'chatgpt',
  OPENAI_API_KEY: null,
  tokens: {
    id_token: idToken,
    access_token: accessToken,
    refresh_token: refreshToken,
    account_id: accountId,
  },
  last_refresh: '2026-12-15T12:00:00.000Z',
});

test('a ChatGPT login is registered whole and by credential field, never by its labels', () => {
  expect(planLoginSecrets(chatgptLogin + '\n').toSorted()).toStrictEqual(
    [chatgptLogin, idToken, accessToken, refreshToken, accountId].toSorted(),
  );
});

test('an empty refresh token is not registered', () => {
  const login = JSON.stringify({
    auth_mode: 'chatgpt',
    tokens: { access_token: accessToken, refresh_token: '' },
  });
  expect(planLoginSecrets(login)).toStrictEqual([login, accessToken]);
});

test('a Claude login is the token itself', () => {
  expect(planLoginSecrets('sk-ant-oat01-' + 'c'.repeat(40) + '\n')).toStrictEqual([
    'sk-ant-oat01-' + 'c'.repeat(40),
  ]);
});

test('an OpenCode login file is registered whole and by line, so the bare token is covered', () => {
  const token = 'go-token-sentinel-' + 'g'.repeat(30);
  expect(planLoginSecrets(token + '\nwrk_workspace-sentinel\n').toSorted()).toStrictEqual(
    [token + '\nwrk_workspace-sentinel', token, 'wrk_workspace-sentinel'].toSorted(),
  );
});
