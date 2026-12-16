import { expect, test } from 'vitest';
import { orgAdminRequired, orgAuthRequired } from './auth-errors.ts';

const shape = (error: { status: number; code: string; message: string }) => ({
  status: error.status,
  code: error.code,
  message: error.message,
});

test('auth errors carry their status, code and canonical message', () => {
  expect(shape(orgAuthRequired())).toStrictEqual({
    status: 401,
    code: 'ORG_AUTH_REQUIRED',
    message: 'An organization API key is required.',
  });
  expect(shape(orgAdminRequired())).toStrictEqual({
    status: 403,
    code: 'ORG_ADMIN_REQUIRED',
    message: 'An organization admin must perform this action.',
  });
});

test('a site can name its own cause without changing status or code', () => {
  expect(shape(orgAuthRequired('Sign in to Malm.'))).toStrictEqual({
    status: 401,
    code: 'ORG_AUTH_REQUIRED',
    message: 'Sign in to Malm.',
  });
});
