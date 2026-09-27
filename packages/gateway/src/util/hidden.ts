/**
 * No console window, ever — in one place, so no site can forget (D-54, D-26).
 *
 * This tree has now found the same bug three times. The first was nine spawn
 * sites setting `windowsHide` and a tenth that did not, which put a cmd window
 * on the desktop for the length of every chat. The second was the runner, whose
 * note in `buildSpawnOptions` explains why a console-less parent makes Windows
 * allocate a *new* console for a console child. The third was this: an audit
 * that grepped for `execFile(` and found every site except the one in
 * `speak.ts`, because there the function had been renamed —
 * `const run = promisify(execFile)` — and a grep for the original name cannot
 * see a call to `run`.
 *
 * That last one is the reason this module exists rather than a convention. A
 * convention is enforced by remembering; a shared constant is enforced by the
 * import, and `hidden-spawn.test.ts` fails if a launcher call anywhere in the
 * gateway does not carry it.
 *
 * ## Why it is not simply `windowsHide` inline
 *
 * Because the property is the *answer*, not the question. The question is "does
 * this put a window on the owner's screen", and the answer depends on whether
 * the parent has a console at all — which depends on how Cleopatra was started.
 * Naming it once means the reasoning lives somewhere a reader can find it.
 */

/** Spawn options that never draw a console. Spread into every launcher call. */
export const HIDDEN = {
  /**
   * `CREATE_NO_WINDOW` on Windows, ignored elsewhere.
   *
   * It creates a console for the child and gives it no window, which is the
   * important part: the child's *own* children inherit that invisible console
   * rather than each allocating a visible one of their own. A child spawned
   * with no console at all — which is what `detached` gives you — is the case
   * that produces a flash per grandchild.
   */
  windowsHide: true,
} as const;

/**
 * The same, for a child that must outlive this process.
 *
 * `detached` puts it in its own process group so a signal here misses it.
 * Paired with `windowsHide` deliberately: on Windows the two are not
 * alternatives, and `detached` alone is the configuration that flashes.
 */
export const HIDDEN_DETACHED = {
  ...HIDDEN,
  detached: true,
} as const;
