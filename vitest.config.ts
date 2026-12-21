import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Needs Docker and a real server: run with `pnpm test:black-box`.
    exclude: [...configDefaults.exclude, 'tests/black-box/**'],
    include: [
      'oxlint.config.test.ts',
      'tests/**/*.test.ts',
      'apps/**/*.test.ts',
      'packages/**/*.test.ts',
      'infra/**/*.test.ts',
      'apps/**/*.browser.ts',
    ],
    setupFiles: ['./vitest.setup.ts'],
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['apps/*/src/**/*.ts', 'packages/*/src/**/*.ts'],
      // Test files are already excluded through test.include; this drops test support kept in src.
      exclude: ['**/tests/**', '**/fixtures/**', '**/*.fixture.ts', '**/*.fixture.schema.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
      // Non-regression floor based on the default CI suite; raise as coverage improves.
      thresholds: {
        lines: 55,
        statements: 55,
        functions: 53,
        branches: 42,
      },
    },
  },
});
