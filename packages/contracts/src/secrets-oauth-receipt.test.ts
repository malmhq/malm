import { expect, test } from 'vitest';
import { secretOAuthStartReceiptSchema } from './secrets.schema.ts';

const accepts = (authorization_url: string) =>
  secretOAuthStartReceiptSchema.safeParse({ status: 'pending', authorization_url }).success;

test('a sign-in link is https, or http on a loopback host only', () => {
  const urls = [
    'https://api.example.com/consent',
    'http://127.0.0.1:3100/consent',
    'http://localhost:3100/consent',
    'http://[::1]:3100/consent',
  ];
  expect(urls.filter((url) => !accepts(url))).toStrictEqual([]);
  const refused = [
    'http://api.example.com/consent',
    'http://192.168.1.5:3100/consent',
    'http://127.0.0.1.example.com/consent',
    'http://user:password@127.0.0.1/consent',
    'ftp://127.0.0.1/consent',
    'http://127.1/consent',
    'http://2130706433/consent',
    'http://127.0.0.1\\@evil.example/consent',
    'http://LOCALHOST/consent',
    'http://127.0.0.1/consent\u001B[2J',
  ];
  expect(refused.filter(accepts)).toStrictEqual([]);
});
