import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { claudeOauthTokenPattern } from '@malm/eval-contracts';
import { readClaudeContainerToken } from './container-token.ts';

const token = `sk-ant-oat01-${'a'.repeat(80)}-container-token-sentinel`;

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'malm-claude-token-'));
  vi.stubEnv('MALM_HOME', home);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

test('a hidden TTY token handles backspace without echoing the value', async () => {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: vi.fn(),
  });
  const read = readClaudeContainerToken(stdin, 'malm ai-providers add claude-plan');
  stdin.write(`${token}\u007f${token.slice(-1)}\r`);
  expect(await read).toStrictEqual(token);
  expect(stdin.setRawMode).toHaveBeenNthCalledWith(1, true);
  expect(stdin.setRawMode).toHaveBeenLastCalledWith(false);
});

test('Ctrl-C cancels without saving', async () => {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: vi.fn(),
  });
  const read = readClaudeContainerToken(stdin, 'malm ai-providers add claude-plan');
  stdin.write(`${token}\u0003`);
  await expect(read).rejects.toMatchObject({
    code: 'AI_PROVIDER_CANCELLED',
  });
});

test('Escape is not a cancel key', async () => {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: vi.fn(),
  });
  const read = readClaudeContainerToken(stdin, 'malm ai-providers add claude-plan');
  stdin.write(`${token}\u001b\r`);
  expect(await read).toStrictEqual(token);
});

test('Ctrl-D on empty input cancels without saving', async () => {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: vi.fn(),
  });
  const read = readClaudeContainerToken(stdin, 'malm ai-providers add claude-plan');
  stdin.write('\u0004');
  await expect(read).rejects.toMatchObject({
    code: 'AI_PROVIDER_CANCELLED',
  });
});

test('bracketed paste markers are not part of the token', async () => {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: vi.fn(),
  });
  const read = readClaudeContainerToken(stdin, 'malm ai-providers add claude-plan');
  stdin.write(`\u001b[200~${token}\u001b[201~\r`);
  expect(await read).toStrictEqual(token);
});

test('a paste marker split across chunks is ignored', async () => {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: vi.fn(),
  });
  const read = readClaudeContainerToken(stdin, 'malm ai-providers add claude-plan');
  stdin.write('\u001b[20');
  stdin.write(`0~${token}`);
  stdin.write('\u001b[201~\r');
  expect(await read).toStrictEqual(token);
});

test.each([
  { name: 'an API key', value: 'sk-ant-api03-anthropic-api-key-sentinel' },
  { name: 'a short value', value: 'sk-ant-oat01' },
  { name: 'a value with whitespace', value: 'sk-ant-oat01-visible token sentinel' },
  { name: 'an empty value', value: '' },
])('$name is not a Claude setup token', ({ value }) => {
  expect(claudeOauthTokenPattern.test(value)).toBe(false);
});
