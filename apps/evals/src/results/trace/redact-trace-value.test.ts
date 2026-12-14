import { expect, test } from 'vitest';
import { createTraceValueRedactor } from './redact-trace-value.ts';

test('redacts nested credentials without interpreting research text as URL parameters', () => {
  const content = `https://example.com/pricing\n${'api pricing and api capabilities '.repeat(700)}`;
  const redact = createTraceValueRedactor(['saved-test-value']);
  expect(
    JSON.parse(
      redact({
        content,
        nested: {
          api_key: 'private',
          access_token: 'private',
          authorization: 'private',
          pat: 'private',
        },
        values: ['saved-test-value'],
      }),
    ),
  ).toStrictEqual({
    content,
    nested: {
      api_key: '[REDACTED]',
      access_token: '[REDACTED]',
      authorization: '[REDACTED]',
      pat: '[REDACTED]',
    },
    values: ['[REDACTED]'],
  });
});

test('cookie and proxy authorization headers are redacted in saved traces', () => {
  const redact = createTraceValueRedactor(['saved-test-value']);
  expect(
    JSON.parse(
      redact({
        'set-cookie': 'session=private',
        'proxy-authorization': 'Bearer private',
        headers: { 'set-cookie': 'session=private', 'proxy-authorization': 'Bearer private' },
      }),
    ),
  ).toStrictEqual({
    'set-cookie': '[REDACTED]',
    'proxy-authorization': '[REDACTED]',
    headers: { 'set-cookie': '[REDACTED]', 'proxy-authorization': '[REDACTED]' },
  });
});
