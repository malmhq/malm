import { expect, test } from 'vitest';
import { sandboxProviderKeyRejected, sandboxProviderUnreachable } from './provider-errors.ts';

test('sandbox provider errors carry their code, message and cause', () => {
  const cause = new Error('socket closed');
  const unreachable = sandboxProviderUnreachable('The provider did not answer.', { cause });
  expect({
    code: unreachable.code,
    message: unreachable.message,
    cause: unreachable.cause,
  }).toStrictEqual({
    code: 'SANDBOX_PROVIDER_UNREACHABLE',
    message: 'The provider did not answer.',
    cause,
  });
  const rejected = sandboxProviderKeyRejected();
  expect({ code: rejected.code, message: rejected.message }).toStrictEqual({
    code: 'SANDBOX_PROVIDER_KEY_REJECTED',
    message: 'The sandbox provider rejected the organization’s sandbox key.',
  });
});
