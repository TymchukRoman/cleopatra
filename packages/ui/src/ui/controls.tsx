import {
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type ReactElement, type ReactNode, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../design/icons.js';
import { placeTip } from './tip-place.js';
import './tip.css';

/**
 * The controls a dense list needs, which this app had and never used.
 *
 * The design system ships `.clp-tip`, `.clp-iconbtn` and `.clp-menu` — a
 * tooltip, an icon button and an overflow menu. Not one of them appeared
 * anywhere in the product. Every list row therefore spelled each of its actions
 * out as a text button, and the rows that had five of them ("Keep", "Branch",
 * "Pin", "Never mind", "×") were unreadable at a glance and unusable at a
 * narrow width.
 *
 * The rule these encode, which is the standard one and is followed everywhere
 * from here on:
 *
 * > **One row, at most two inline actions, and everything else behind `⋯`.**
 * > An inline action has to earn its width by being frequent *and* by showing
 * > state. Everything else is a menu item, where it costs nothing.
 *
 * The corollary matters as much: an icon with no accessible name is not a
 * control, it is a rebus. `IconAction` takes one `label` and uses it as the
 * tooltip *and* the accessible name, so they can never drift apart — which is
 * how a tooltip ends up describing a button that does something else.
 *
 * `RowMenu` is the one deliberate exception, and for a reason worth stating: its
 * bubble says what the button does (“More actions”) while its name says which
 * row it belongs to (“Actions for the boiler quote”). Those answer different
 * questions, so both are true and neither can go stale — and the alternative
 * put a nowrap bubble the width of a row title against the right edge of the
 * window, where half of it was off-screen.
 */

/* ── tooltip ─────────────────────────────────────────────────────────────── */

export interface TipProps {
  /** The text shown on hover and read to assistive technology. */
  label: ReactNode;
  children: ReactNode;
  /** Below the trigger instead of above — for anything near the top edge. */
  below?: boolean | undefined;
  /** Let the bubble wrap. For a sentence rather than a verb. */
  wide?: boolean | undefined;
  className?: string | undefined;
}

/**
 * A tooltip that is *described by*, never *labelled by*.
 *
 * The distinction is the whole accessibility story of this component. A tooltip
 * on a button that already says "Delete" is a description; a tooltip on a
 * button showing only a bin glyph is the name. `IconAction` below supplies the
 * name separately, so this stays purely descriptive and nothing is announced
 * twice.
 */
/**
 * The bubble while it shows: drawn over everything, at the side of its
 * control that has room (owner report, round 3). Drawn inside the page, a
 * bubble near the top of a screen went under the top bar, on every screen.
 */
function Floating({ host, below, wide, pinned, id, children }: {
  host: RefObject<HTMLElement | null>; below?: boolean | undefined; wide?: boolean | undefined;
  pinned?: boolean | undefined; id?: string | undefined; children: ReactNode;
}): ReactElement {
  const bubble = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; side: string } | null>(null);
  useLayoutEffect(() => {
    const place = (): void => {
      const h = host.current?.getBoundingClientRect();
      const b = bubble.current?.getBoundingClientRect();
      if (!h || !b) return;
      const bar = document.querySelector('.clp-topbar')?.getBoundingClientRect().bottom ?? 0;
      setAt(placeTip(h, b, { width: window.innerWidth, height: window.innerHeight, ceiling: bar + 4 }, below ? 'bottom' : 'top'));
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [host, below]);
  return createPortal(
    <span ref={bubble} role="tooltip" id={id} data-side={at?.side}
          className={`clp-tip__bubble is-floating${wide ? ' is-wide' : ''}${pinned ? ' is-pinned' : ''}${at ? ' is-placed' : ''}`}
          style={at ? { left: at.left, top: at.top } : undefined}>
      {children}
    </span>,
    document.body,
  );
}

export function Tip({ label, children, below, wide, className }: TipProps): ReactElement {
  const host = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <span ref={host}
          className={`clp-tip${below ? ' clp-tip--bottom' : ''}${wide ? ' clp-tip--wide' : ''}${className ? ` ${className}` : ''}`}
          onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      {children}
      {open
        ? <Floating host={host} below={below} wide={wide}>{label}</Floating>
        : <span className="clp-tip__bubble" role="tooltip">{label}</span>}
    </span>
  );
}

/**
 * The paragraph that used to sit above the list.
 *
 * Every screen in this product opened with two or three lines explaining what
 * it was for. Read once, then read past forever, and between them they pushed
 * the actual content below the fold on a laptop. The explanation is worth
 * keeping and is not worth the height, which is exactly what a tooltip is for.
 *
 * Not a `title` attribute: those take about a second to appear, cannot be
 * reached from the keyboard, and are invisible on touch. This one opens on
 * hover, on focus, and on click — the last so it works on a tablet at all.
 */
export function InfoTip({ children, label = 'What this screen is for' }: {
  children: ReactNode;
  label?: string | undefined;
}): ReactElement {
  const id = useId();
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const host = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!pinned) return;
    function away(e: MouseEvent): void {
      const target = e.target as Node;
      // The pinned bubble is drawn outside this element now; a press inside it is not "away".
      if (!host.current?.contains(target) && !document.getElementById(id)?.contains(target)) setPinned(false);
    }
    function escape(e: KeyboardEvent): void {
      if (e.key === 'Escape') setPinned(false);
    }
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [pinned]);

  return (
    <span
      ref={host}
      className={`clp-tip clp-tip--bottom clp-tip--wide info-tip${pinned ? ' is-open' : ''}`}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)} onBlur={() => setHovered(false)}
    >
      <button
        type="button"
        className="clp-iconbtn clp-iconbtn--sm clp-iconbtn--ghost info-tip__btn"
        aria-label={label}
        aria-describedby={id}
        aria-expanded={pinned}
        onClick={() => setPinned((v) => !v)}
      >
        {Icon.info({ size: 15 })}
      </button>
      {pinned || hovered
        ? <Floating host={host} below wide pinned={pinned} id={id}>{children}</Floating>
        : <span className="clp-tip__bubble" role="tooltip" id={id}>{children}</span>}
    </span>
  );
}

/* ── icon button ─────────────────────────────────────────────────────────── */

export interface IconActionProps {
  /** The verb. Becomes both the accessible name and the tooltip. */
  label: string;
  icon: ReactElement;
  onSelect: () => void;
  disabled?: boolean | undefined;
  /** On when the action reflects a state — a pin that is pinned. */
  on?: boolean | undefined;
  danger?: boolean | undefined;
  below?: boolean | undefined;
}

export function IconAction({
  label, icon, onSelect, disabled, on, danger, below,
}: IconActionProps): ReactElement {
  return (
    <Tip label={label} below={below}>
      <button
        type="button"
        className={`clp-iconbtn clp-iconbtn--sm clp-iconbtn--ghost row-act${on ? ' is-on' : ''}${danger ? ' is-danger' : ''}`}
        aria-label={label}
        aria-pressed={on === undefined ? undefined : on}
        disabled={disabled}
        onClick={onSelect}
      >
        {icon}
      </button>
    </Tip>
  );
}

/* ── overflow menu ───────────────────────────────────────────────────────── */

export interface MenuItem {
  label: string;
  icon?: ReactElement | undefined;
  onSelect: () => void;
  danger?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Draws a rule above this item — for separating destructive from routine. */
  separated?: boolean | undefined;
}

/**
 * The `⋯` at the end of a row.
 *
 * Opens on click, closes on Escape, on a click anywhere else, and on choosing
 * something. Arrow keys move between items, because a menu you can open from
 * the keyboard and not navigate is worse than no menu.
 *
 * **It flips up near the bottom of the window.** A menu that opens downward on
 * the last row of a list opens into nothing, and the rows at the bottom of a
 * list are exactly the ones people are usually acting on.
 */
export function RowMenu({ items, label = 'More actions' }: {
  items: MenuItem[];
  label?: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    function away(e: MouseEvent): void {
      if (!host.current?.contains(e.target as Node)) close();
    }
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open, close]);

  /**
   * Decide which way to open *after* the panel exists.
   *
   * Its height depends on how many items this particular row has, so there is
   * nothing to measure until it is rendered. One layout read, once per open.
   */
  useEffect(() => {
    if (!open || !panel.current) return;
    const box = panel.current.getBoundingClientRect();
    const trigger = host.current?.getBoundingClientRect();
    setUp(box.bottom > window.innerHeight - 8 && (trigger?.top ?? 0) > box.height);
    setActive(0);
  }, [open]);

  const enabled = items.filter((i) => !i.disabled);

  function onKeyDown(e: React.KeyboardEvent): void {
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, enabled.length - 1));
    }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    if (e.key === 'Enter' || e.key === ' ') {
      const item = enabled[active];
      if (item) { e.preventDefault(); item.onSelect(); close(); }
    }
  }

  return (
    <span className="clp-menu row-menu" ref={host} onKeyDown={onKeyDown}>
      {/*
        * The tooltip says what the button does; the accessible name says which
        * row it belongs to.
        *
        * Both are true and neither can drift, because they answer different
        * questions. Showing the row name in the bubble instead produced
        * “Actions for Book the boiler service by 4 March” hanging off the right
        * edge of the window — the bubble is `nowrap`, and this button is always
        * the last thing on the row.
        */}
      <Tip label="More actions">
        <button
          type="button"
          className="clp-iconbtn clp-iconbtn--sm clp-iconbtn--ghost row-act"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {Icon.more({ size: 16 })}
        </button>
      </Tip>

      {open && (
        <div
          ref={panel}
          className={`clp-menu__panel clp-menu__panel--right${up ? ' is-up' : ''}`}
          role="menu"
        >
          {items.map((item, i) => (
            <span key={item.label}>
              {item.separated && i > 0 && <span className="clp-menu__div" role="none" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                className={`clp-menu__item${item.danger ? ' is-danger' : ''}${enabled.indexOf(item) === active ? ' is-active' : ''}`}
                onClick={() => { item.onSelect(); close(); }}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            </span>
          ))}
        </div>
      )}
    </span>
  );
}

/* ── row furniture ───────────────────────────────────────────────────────── */

/**
 * One piece of metadata on a row: a due date, a language, a cost.
 *
 * A chip rather than a sentence. The rows in this product used to read
 * "should · overdue 3d ago · 25m", three values in three different typefaces
 * with a middot doing the work of a layout.
 */
export function Meta({ children, tone, title, num }: {
  children: ReactNode;
  tone?: 'warn' | 'danger' | 'ok' | 'quiet' | undefined;
  title?: string | undefined;
  /** Tabular figures — for anything the eye compares down a column. */
  num?: boolean | undefined;
}): ReactElement {
  return (
    <span
      className={`row-meta${tone ? ` row-meta--${tone}` : ''}${num ? ' clp-num' : ''}`}
      title={title}
    >
      {children}
    </span>
  );
}

/**
 * Text that gets an ellipsis rather than a second line.
 *
 * The `title` is the fallback that makes truncation honest: a row is allowed to
 * hide the end of a sentence only if there is a way to read it. Set
 * `full` when the visible text is already the whole of it.
 */
export function Clip({ children, full }: {
  children: string; full?: boolean | undefined;
}): ReactElement {
  return <span className="clip" title={full ? undefined : children}>{children}</span>;
}

/* ── page furniture ──────────────────────────────────────────────────────── */

/**
 * The header every screen now opens with.
 *
 * It replaces the two-or-three-line paragraph each one used to start with.
 * Those paragraphs were read once and read past forever, and between them they
 * pushed the actual content of the page below the fold on a laptop — which is
 * the opposite of what an explanation is for.
 *
 * The explanation is not deleted. It moves behind the `ⓘ`, where it is one
 * hover away for the first visit and costs nothing on the four hundredth.
 */
export function PageHead({ title, info, children }: {
  title: string;
  /** The paragraph that used to be printed here. */
  info?: ReactNode | undefined;
  /** Buttons — the one thing this page makes, a refresh, a filter. */
  children?: ReactNode | undefined;
}): ReactElement {
  return (
    <header className="page-head">
      <h2 className="page-head__title">{title}</h2>
      {info && <InfoTip label={`What ${title} is for`}>{info}</InfoTip>}
      <span className="page-head__spacer" />
      {children && <div className="page-head__tools">{children}</div>}
    </header>
  );
}

/**
 * A small set of mutually exclusive filters, as one control.
 *
 * Used instead of the pattern this app kept reaching for — a second list under
 * a "Show 4 finished" button. Two lists on one screen means two places to look
 * for a row, and the second one is always the one you want.
 */
export function Segmented<T extends string>({ value, options, onSelect, label }: {
  value: T;
  options: { value: T; label: string; count?: number | undefined }[];
  onSelect: (value: T) => void;
  label: string;
}): ReactElement {
  return (
    <div className="clp-tabs clp-tabs--contained" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          className={`clp-tab${o.value === value ? ' is-active' : ''}`}
          onClick={() => onSelect(o.value)}
        >
          {o.label}
          {o.count !== undefined && <span className="clp-num seg-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
