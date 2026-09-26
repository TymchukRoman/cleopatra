import { useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { Icon } from '../design/icons.js';
import { IconAction } from './controls.js';

/**
 * A task that interrupts the page (owner report, round 3), on the design
 * system's modal: a title, a Close, what it holds. Escape closes it, and a
 * press on the dimmed page around it; focus goes into it when it opens.
 */
export function Modal({ title, onClose, children, size = 'md' }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const escape = (e: KeyboardEvent): void => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', escape);
    box.current?.querySelector<HTMLElement>('textarea, input, select, button:not([aria-label="Close"])')?.focus();
    return () => document.removeEventListener('keydown', escape);
  }, []);
  return (
    <div className="clp-modal-scrim" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={`clp-modal${size === 'lg' ? ' clp-modal--lg' : size === 'sm' ? ' clp-modal--sm' : ''}`}
           role="dialog" aria-modal="true" aria-label={title}>
        <div className="clp-modal__head">
          <span className="clp-modal__title">{title}</span>
          <IconAction label="Close" icon={Icon.close({ size: 15 })} onSelect={onClose} below />
        </div>
        <div className="clp-modal__body">{children}</div>
      </div>
    </div>
  );
}
