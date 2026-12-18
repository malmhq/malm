import { sandboxProfile } from '@malm/contracts';
import { expect, test } from 'vitest';
import { missingVariables, secretHolders } from './holders.ts';

const e2b = sandboxProfile('e2b');
const selectedE2b = { provider: 'e2b', secret: 'e2b' };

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

test('a provider that takes no secret holds none, even when a stored secret would fit', () => {
  const stored = [{ name: 'e2b', text: 'e2b_key' }];
  expect(secretHolders(sandboxProfile('docker'), stored, selectedE2b)[0]).toBeUndefined();
  expect(secretHolders(e2b, stored, selectedE2b)[0]).toStrictEqual(stored[0]);
});

test('a plain secret selected for another provider is not the holder of e2b', () => {
  const stored = [{ name: 'e2b', text: 'e2b_key' }];
  const selectedSlashinfra = { provider: 'slashinfra', secret: 'e2b' };
  expect(secretHolders(e2b, stored, selectedSlashinfra)[0]).toBeUndefined();
});
