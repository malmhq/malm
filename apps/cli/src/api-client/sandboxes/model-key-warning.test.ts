import { expect, test, vi } from 'vitest';

// A sandbox's header proxy is the one fact; swap the facts so a name check would answer wrongly.
vi.mock('@malm/contracts', async (importOriginal) => ({
  ...(await importOriginal()),
  sandboxHeaderProxy: { docker: true, e2b: false },
}));

const { modelKeyInSandboxWarning } = await import('./model-key-warning.ts');

test('the model key warning follows the sandbox header proxy, not its name', () => {
  expect(modelKeyInSandboxWarning('docker')).toBeNull();
  expect(modelKeyInSandboxWarning('e2b')).toContain('the trial can read the model key');
});
