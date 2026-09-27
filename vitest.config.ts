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
    /**
     * Longer than the 5s default, because of what this suite actually tests
     * (D-65, generalising D-63).
     *
     * A great deal of it boots a real gateway, hashes with argon2id — which is
     * *meant* to be expensive (D-34) — starts Docker containers, or launches a
     * browser. Under `npm test` those run alongside each other, so cases that
     * pass alone in two seconds cross five under load and fail as timeouts
     * that read like broken features. That happened three times in two days,
     * each one sending someone to look at the wrong code.
     *
     * D-63 set the budget per test, which was right for one file and does not
     * scale: the next slow test inherits the wrong default again. This is the
     * same rule applied where it belongs — the fast unit tests are unaffected,
     * because a fast test does not notice a generous ceiling.
     */
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
