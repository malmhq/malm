import { expect, test } from 'vitest';
import { controllerSandboxRoute } from './selection.ts';

test('reviews and analysis run on the selected hosted provider whether or not it keeps the key out', () => {
  expect(controllerSandboxRoute('modal')).toStrictEqual({
    mode: 'local',
    provider: 'modal',
    headerProxy: false,
  });
  expect(controllerSandboxRoute('e2b')).toStrictEqual({
    mode: 'local',
    provider: 'e2b',
    headerProxy: true,
  });
  expect(controllerSandboxRoute('docker').provider).toBeNull();
});
