import { sandboxProfile } from '@malm/contracts';
import { expect, test } from 'vitest';
import { missingVariables } from './service.ts';

const e2b = sandboxProfile('e2b');

test('a plain value holds the one variable of a single-credential provider', () => {
  expect(missingVariables(e2b, 'e2b_key')).toStrictEqual([]);
});

test('a JSON secret lacking the variable names it as missing', () => {
  expect(missingVariables(e2b, '{"OTHER":"x"}')).toStrictEqual(['E2B_API_KEY']);
  expect(missingVariables(e2b, '{"E2B_API_KEY":"x"}')).toStrictEqual([]);
});

test('a provider that needs nothing is never missing a variable', () => {
  expect(missingVariables(sandboxProfile('docker'), '')).toStrictEqual([]);
});

test('a plain value that fails the credential shape holds nothing', () => {
  const slashinfra = sandboxProfile('slashinfra');
  expect(missingVariables(slashinfra, 'not-a-slashinfra-key')).toStrictEqual(['SI_API_KEY']);
});
