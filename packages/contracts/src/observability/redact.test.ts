import { expect, test } from 'vitest';
import { redactKnownValues, secretValueForms } from './redact.ts';

test('every form of every known secret is replaced, longest first, and an empty secret is ignored', () => {
  const short = 'synthetic-key';
  const long = `${short}-extended`;
  const text = [...secretValueForms('a/b+"c='), ...secretValueForms(long), short, 'plain'].join(
    ' ',
  );
  expect(redactKnownValues(text, [short, '', 'a/b+"c=', long], '[X]')).toBe(
    `${Array(5).fill('[X]').join(' ')} ${Array(5).fill('[X]').join(' ')} [X] plain`,
  );
});
