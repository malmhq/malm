import { expect, test } from 'vitest';
import { requireTrustedOrigin } from './web-app.ts';

const webApp = { origin: 'https://app.example.test', apiOrigin: 'https://api.example.test' };
const accepted = (origin: string | undefined, previewDomain?: string) => {
  try {
    requireTrustedOrigin('POST', origin, { ...webApp, previewDomain });
    return true;
  } catch {
    return false;
  }
};

test('previews are trusted only when a preview domain is set', () => {
  const preview = 'https://my-branch.preview.example.test';
  expect({ off: accepted(preview), on: accepted(preview, 'preview.example.test') }).toStrictEqual({
    off: false,
    on: true,
  });
});

test('only an https origin one label under the preview domain is a preview', () => {
  for (const origin of [
    undefined,
    'null',
    'http://a.preview.example.test',
    'https://preview.example.test',
    'https://a.b.preview.example.test',
    'https://a.preview.example.test:8443',
    'https://a.preview.example.test.evil.test',
    'https://evil.test/.preview.example.test',
    'https://a-preview.example.test',
    'https://a.previewxexample.test',
  ]) {
    expect({ origin, accepted: accepted(origin, 'preview.example.test') }).toStrictEqual({
      origin,
      accepted: false,
    });
  }
  expect(accepted(webApp.origin, 'preview.example.test')).toBe(true);
});
