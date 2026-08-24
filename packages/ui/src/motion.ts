/**
 * The motion switch (Design §12, D-19 §2).
 *
 * `prefers-reduced-motion` is honoured on its own and always was — that is a
 * media query in `app.css` and it is not optional. This is the in-app override
 * the design requirements ask for by name, for the two cases the media query
 * cannot cover: wanting less motion than the machine is set to without changing
 * the machine, and wanting the full thing on a machine set to reduce.
 *
 * Same three-state shape as the theme, and for the same reason: "follow the
 * system" has to be a real, selectable state rather than the absence of a
 * choice, or there is no way back to it once something else is picked.
 *
 * Implemented as an attribute on the root element rather than a class, so the
 * CSS reads the same way `data-theme` does.
 */

export type MotionChoice = 'system' | 'full' | 'reduced';

const KEY = 'cleo-motion';

export function motionPreference(): MotionChoice {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored === 'full' || stored === 'reduced') return stored;
  } catch { /* a private window throws on access, and that is not an error here */ }
  return 'system';
}

export function applyMotion(choice: MotionChoice): void {
  const root = document.documentElement;
  // Absent for `system`, so the media query is the only thing deciding — an
  // attribute saying "system" would still need CSS to un-say it.
  if (choice === 'system') root.removeAttribute('data-motion');
  else root.setAttribute('data-motion', choice);
}

export function setMotionPreference(choice: MotionChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch { /* the choice still applies for this session */ }
  applyMotion(choice);
}
