import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { expect, test } from 'vitest';
import { secretValueForms, sameJson, sha256 } from '@malm/contracts';

test.each(['contracts', 'eval-contracts'])(
  '@malm/%s bundles for a browser with no Node built-in',
  async (name) => {
    const result = await build({
      entryPoints: [`packages/${name}/src/index.ts`],
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'esm',
      logLevel: 'silent',
    });
    expect(result.errors).toStrictEqual([]);
  },
);

test('sha256 matches node:crypto across padding boundaries', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100_000]) {
    const bytes = Uint8Array.from({ length }, (_, index) => (index * 31 + length) % 256);
    expect(sha256(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
  }
});

test('sameJson treats undefined as equal only to undefined', () => {
  expect(sameJson(undefined, undefined)).toBe(true);
  expect(sameJson(undefined, [])).toBe(false);
  expect(sameJson({ a: undefined }, {})).toBe(false);
  expect(sameJson([], {})).toBe(false);
  expect(sameJson({ a: [1], b: 'x' }, { b: 'x', a: [1] })).toBe(true);
  expect(sameJson([1, 2], [1, 2, 3])).toBe(false);
});

test('secretValueForms encodes Base64 like Buffer', () => {
  const value = 'pä?>~ü€ key/+=';
  expect(secretValueForms(value).slice(3)).toStrictEqual([
    Buffer.from(value).toString('base64'),
    Buffer.from(value).toString('base64url'),
  ]);
});
