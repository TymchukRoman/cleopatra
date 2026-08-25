import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    /**
     * `.tsx` as well as `.ts`.
     *
     * A component test needs JSX, and a suite that silently cannot see a test
     * file is worse than one that fails — `markdown.test.tsx` reported "no test
     * files found" and would have sat unrun indefinitely.
     */
    include: ['packages/*/test/**/*.test.ts?(x)', 'tests/**/*.test.ts?(x)'],
    environment: 'node',
  },
});
