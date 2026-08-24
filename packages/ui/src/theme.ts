/**
 * Theme (Design system: obsidian is primary, papyrus is the light theme).
 *
 * Three states, not two. "Dark" and "light" are explicit choices that persist;
 * **system** is the default and follows the OS, live — a dashboard left open
 * overnight should turn dark when the machine does, not wait to be reloaded.
 *
 * Resolution happens before first paint (see `applyStoredTheme`, called from an
 * inline script in index.html). Doing it in React means one frame of the wrong
 * theme on every load, which on an obsidian-first app is a white flash in a dark
 * room — the single most noticeable bug a theme toggle can have.
 */

export type ThemeChoice = 'system' | 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';

const STORAGE_KEY = 'cleo.theme';

/**
 * Reading `localStorage` can throw outright — a private window, or a browser
 * configured to block site data. It is a preference, so failing to read one is
 * never a reason to fail to render.
 */
export function storedChoice(): ThemeChoice {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === 'dark' || raw === 'light' || raw === 'system' ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function systemTheme(): ResolvedTheme {
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function resolve(choice: ThemeChoice): ResolvedTheme {
  return choice === 'system' ? systemTheme() : choice;
}

/**
 * Writes the theme onto the root element.
 *
 * The design system keys its light palette off `[data-theme="light"]` and its
 * dark palette off bare `:root`, so dark is expressed by *removing* the
 * attribute rather than setting it to "dark".
 */
export function applyTheme(choice: ThemeChoice): ResolvedTheme {
  const resolved = resolve(choice);
  const root = document.documentElement;

  if (resolved === 'light') root.setAttribute('data-theme', 'light');
  else root.removeAttribute('data-theme');

  return resolved;
}

export function setTheme(choice: ThemeChoice): ResolvedTheme {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // The choice still applies for this session; it just will not be remembered.
  }
  return applyTheme(choice);
}

/**
 * Calls back when the OS theme changes, but only while the choice is `system`.
 * Returns an unsubscribe.
 */
export function watchSystem(onChange: (theme: ResolvedTheme) => void): () => void {
  const query = window.matchMedia?.('(prefers-color-scheme: light)');
  if (!query) return () => { /* nothing to watch */ };

  const handler = (): void => {
    if (storedChoice() !== 'system') return;
    onChange(applyTheme('system'));
  };
  query.addEventListener('change', handler);
  return () => query.removeEventListener('change', handler);
}

/** Run before first paint, from index.html. Never throws. */
export function applyStoredTheme(): void {
  try {
    applyTheme(storedChoice());
  } catch {
    // Leave the document's default (obsidian) in place.
  }
}
