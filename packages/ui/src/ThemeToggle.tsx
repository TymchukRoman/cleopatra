import { useEffect, useState, type ReactElement } from 'react';
import { Icon } from './design/icons.js';
import { storedChoice, setTheme, watchSystem, type ThemeChoice } from './theme.js';

/**
 * Three states, not a switch.
 *
 * A two-state toggle has to pick a default, and picking one throws away the
 * answer the operating system already knows. System is the default here and is
 * live — a dashboard left open overnight follows the machine into dark.
 *
 * Rendered as a segmented control rather than a cycling button, because a
 * cycling button cannot show you which of three states you are in without being
 * pressed, which is the one thing a settings control must never require.
 */

const OPTIONS: { id: ThemeChoice; label: string; icon: () => ReactElement }[] = [
  { id: 'system', label: 'System', icon: Icon.monitor },
  { id: 'light', label: 'Light', icon: Icon.sun },
  { id: 'dark', label: 'Dark', icon: Icon.moon },
];

export function ThemeToggle(): ReactElement {
  const [choice, setChoice] = useState<ThemeChoice>(() => storedChoice());

  // Only fires while the choice is `system`; the module owns that rule.
  useEffect(() => watchSystem(() => setChoice('system')), []);

  return (
    <div className="clp-tabs clp-tabs--contained" role="group" aria-label="Theme">
      {OPTIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          className="clp-tab"
          aria-pressed={choice === option.id}
          data-active={choice === option.id}
          title={option.label}
          onClick={() => { setTheme(option.id); setChoice(option.id); }}
        >
          {option.icon()}
          <span className="theme-toggle__label">{option.label}</span>
        </button>
      ))}
    </div>
  );
}
