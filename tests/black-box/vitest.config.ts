import { defineConfig } from 'vitest/config';

// Black-box flows start a real Malm server and run real trials, so they are
// slow and share one Docker host: one file at a time, minutes per test.
export default defineConfig({
  test: {
    include: ['tests/black-box/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 1_800_000,
    hookTimeout: 1_800_000,
  },
});
