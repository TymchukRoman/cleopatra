import type { ReactElement } from 'react';

/**
 * Egyptian motif glyphs (1.5px stroke, drawn in gold).
 *
 * **Decorative accents only** — empty states, brand panels, premium frames. The
 * design system is explicit that these are never functional UI icons, and the
 * distinction is doing real work: a sun that sometimes means "daytime" and
 * sometimes means "click here" teaches people to click suns.
 *
 * Kept apart from `icons.tsx` for that reason, at a lighter stroke and a
 * different size, so the two sets never look interchangeable.
 */

function Motif({ children, size = 24 }: { children: React.ReactNode; size?: number | undefined }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export interface MotifProps {
  size?: number;
}

/** The sun over the Nile — Cleopatra's own mark, and her resting state. */
export function Sun({ size }: MotifProps = {}): ReactElement {
  return (
    <Motif size={size}>
      <circle cx="12" cy="10" r="5" />
      <circle cx="12" cy="10" r="1.6" fill="currentColor" stroke="none" />
      <path d="M4 18.5 Q12 22.5 20 18.5" />
    </Motif>
  );
}

/** The eye — watching. Used where Cleopatra is observing rather than acting. */
export function Eye({ size }: MotifProps = {}): ReactElement {
  return (
    <Motif size={size}>
      <path d="M3 12C6 8.5 9 7 12 7s6 1.5 9 5c-3 3.5-6 5-9 5s-6-1.5-9-5Z" />
      <circle cx="12" cy="12" r="2.4" />
      <path d="M9.5 17.5 8 21" />
    </Motif>
  );
}

/** The lotus — growth, and what she has learned. */
export function Lotus({ size }: MotifProps = {}): ReactElement {
  return (
    <Motif size={size}>
      <path d="M12 20c0-4 2.5-7 6-8-1 4-3 6.5-6 8Z" />
      <path d="M12 20c0-4-2.5-7-6-8 1 4 3 6.5 6 8Z" />
      <path d="M12 20V9" />
      <path d="M12 9c-1.6-1.8-1.6-4.4 0-6 1.6 1.6 1.6 4.2 0 6Z" />
    </Motif>
  );
}

/** The pylon — a gateway, and the silhouette the Cleopatra frame is cut from. */
export function Pylon({ size }: MotifProps = {}): ReactElement {
  return (
    <Motif size={size}>
      <path d="M5 20V8l3-3h8l3 3v12" />
      <path d="M5 20h14M9.5 20v-6h5v6" />
    </Motif>
  );
}
