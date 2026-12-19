import { expect, test } from 'vitest';
import { redactKnownValues } from './redact.ts';

test('every form of every known secret is replaced, longest first, and an empty secret is ignored', () => {
  const short = 'synthetic-key';
  const long = `${short}-extended`;
  // Hand-written raw, JSON, URL, Base64 and Base64url forms of 'a/b+"c=' and of `long`.
  const text = [
    'a/b+"c=',
    String.raw`a/b+\"c=`,
    'a%2Fb%2B%22c%3D',
    'YS9iKyJjPQ==',
    'YS9iKyJjPQ',
    long,
    'c3ludGhldGljLWtleS1leHRlbmRlZA==',
    'c3ludGhldGljLWtleS1leHRlbmRlZA',
    short,
    'plain',
  ].join(' ');
  expect(redactKnownValues(text, [short, '', 'a/b+"c=', long], '[X]')).toBe(
    `${Array(9).fill('[X]').join(' ')} plain`,
  );
});
