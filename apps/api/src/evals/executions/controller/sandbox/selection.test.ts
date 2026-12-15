import { expect, test, vi } from 'vitest';

// The profile's header proxy fact is the only thing the route may read.
vi.mock('./provider-profile.ts', () => ({
  sandboxProviderProfile: (name: string) => ({ headerProxy: name === 'docker' }),
}));

const { controllerSandboxRoute } = await import('./selection.ts');

test('a sandbox with a header proxy runs its review in the provider', () => {
  expect(controllerSandboxRoute('docker')).toStrictEqual({
    mode: 'local',
    provider: 'docker',
    headerProxy: true,
  });
});

test('a sandbox with no header proxy keeps its review local, whatever its name', () => {
  expect(controllerSandboxRoute('e2b')).toStrictEqual({
    mode: 'local',
    provider: null,
    headerProxy: false,
  });
});
