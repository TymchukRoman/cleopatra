import type { ReactElement, ReactNode } from 'react';

/**
 * UI icons (Design system: Lucide-compatible, 24px grid, 1.75 stroke, round caps).
 *
 * Hand-authored inline SVG rather than an icon package: the set is small, it
 * ships nothing at runtime, and it keeps the stroke weight consistent — a
 * borrowed icon at the wrong weight is the first thing that makes a considered
 * interface look assembled.
 *
 * Real JSX children, never `dangerouslySetInnerHTML`. The paths here are all
 * literals so it would be safe today, but this codebase's whole argument about
 * generated tools is that model-authored markup must never execute in a page
 * holding a live session — and an innerHTML helper in the icon layer is exactly
 * the thing that gets copied somewhere it matters.
 */

function Glyph({ children, size = 16 }: { children: ReactNode; size?: number | undefined }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export interface IconProps {
  size?: number;
}

/** Named for what it means, not what it looks like. */
export const Icon = {
  home: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1Z" /></Glyph>
  ),
  search: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </Glyph>
  ),
  /** The eye of Horus, plainly: watching is half of what she does. */
  eye: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />
      <circle cx="12" cy="12" r="2.8" />
    </Glyph>
  ),
  /** A codex — the Library's mark. Pages, not a screen. */
  book: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M4 4.5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4Z" />
      <path d="M20 4.5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6Z" />
    </Glyph>
  ),
  chat: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="M21 12a8 8 0 0 1-8 8H7l-4 3v-5.5A8 8 0 0 1 11 4h2a8 8 0 0 1 8 8Z" /></Glyph>
  ),
  seal: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <circle cx="12" cy="10" r="6" />
      <path d="M9 15.5V22l3-2 3 2v-6.5" />
    </Glyph>
  ),
  tools: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="M14.5 5.5a4 4 0 0 0 5 5L21 9v6a2 2 0 0 1-2 2H9l-4 4-2-2 4-4V5a2 2 0 0 1 2-2h6Z" /></Glyph>
  ),
  project: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></Glyph>
  ),
  /** A branch — a repository is the thing with a history you can walk back. */
  repo: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <circle cx="6.5" cy="5.5" r="2.5" />
      <circle cx="6.5" cy="18.5" r="2.5" />
      <circle cx="17.5" cy="9" r="2.5" />
      <path d="M6.5 8v8M9 9h4.5a4 4 0 0 1 4 4v0" />
    </Glyph>
  ),
  tasks: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="m3.5 6 1.5 1.5L8 4.5M3.5 17.5 5 19l3-3" />
    </Glyph>
  ),
  clock: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </Glyph>
  ),
  memory: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M12 5a3.5 3.5 0 0 0-6.5 1.8A3 3 0 0 0 5 12.6 3.2 3.2 0 0 0 8.5 18 3.5 3.5 0 0 0 12 20Z" />
      <path d="M12 5a3.5 3.5 0 0 1 6.5 1.8A3 3 0 0 1 19 12.6 3.2 3.2 0 0 1 15.5 18 3.5 3.5 0 0 1 12 20Z" />
    </Glyph>
  ),
  link: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M10 13a4 4 0 0 0 5.7.3l2.6-2.6a4 4 0 0 0-5.7-5.7L11.4 6.4" />
      <path d="M14 11a4 4 0 0 0-5.7-.3l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.2-1.2" />
    </Glyph>
  ),
  logs: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8Z" />
      <path d="M14 3v5h5M8.5 13h7M8.5 17h4" />
    </Glyph>
  ),
  gear: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />
    </Glyph>
  ),
  logout: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4" />
      <path d="M10 8 6 12l4 4M6 12h9" />
    </Glyph>
  ),
  plus: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="M12 5v14M5 12h14" /></Glyph>
  ),
  close: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="m6 6 12 12M18 6 6 18" /></Glyph>
  ),
  send: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="M4.5 12 20 4l-4 16-4.5-6.5L4.5 12Z" /></Glyph>
  ),
  download: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="M12 4v11M8 11l4 4 4-4M5 19h14" /></Glyph>
  ),
  sun: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.2 5.2l1.8 1.8M17 17l1.8 1.8M18.8 5.2 17 7M7 17l-1.8 1.8" />
    </Glyph>
  ),
  moon: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="M20 13.5A8 8 0 0 1 10.5 4a8 8 0 1 0 9.5 9.5Z" /></Glyph>
  ),
  monitor: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <rect x="3" y="4.5" width="18" height="12" rx="1.5" />
      <path d="M9 20.5h6M12 16.5v4" />
    </Glyph>
  ),
  refresh: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 4v4.5h-4.5" />
    </Glyph>
  ),
  check: ({ size }: IconProps = {}) => (
    <Glyph size={size}><path d="m5 12.5 4.5 4.5L19 7.5" /></Glyph>
  ),
  alert: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <path d="M12 8v5M12 16.5v.5" />
      <circle cx="12" cy="12" r="8.5" />
    </Glyph>
  ),
} as const;

export type IconName = keyof typeof Icon;
