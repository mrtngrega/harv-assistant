import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['apps/**/*.test.ts', 'packages/**/*.test.ts'],
    // Some start a real process (git, PowerShell); with every check running at once 5 s was too short.
    testTimeout: 15_000,
  },
});
