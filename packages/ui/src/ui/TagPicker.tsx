import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import { Icon } from '../design/icons.js';

/**
 * Tags, as tags rather than as a comma-separated string.
 *
 * Every place tags were entered took `"infra, billing"` in a text box and split
 * it on the way out. That is fine to implement and bad to use: you cannot see
 * what you already have, you cannot remove one without editing a sentence, and
 * — the part that actually costs something — **you cannot see which tags exist
 * already**, so the same idea ends up filed under `infra`, `Infra` and
 * `infrastructure` and the filter that was the whole point stops working.
 *
 * So: existing tags are chips you can remove, typing filters the ones already
 * in use, and Enter takes the highlighted suggestion. Typing something new is
 * still allowed — a tag vocabulary you cannot add to is a taxonomy, and this is
 * one person's notes.
 *
 * ## Normalisation, and how much
 *
 * Trimmed, lowercased, inner whitespace collapsed. Not stemmed, not
 * de-pluralised: `invoice` and `invoices` are two tags, and a picker that
 * quietly merged them would be making a judgement about the owner's filing that
 * it is in no position to make. Lowercasing is the one case where the
 * alternative — two chips differing only in a capital — is never what anyone
 * meant.
 */

export function normaliseTag(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** A comma string in, clean tags out. Order kept, duplicates dropped. */
export function parseTags(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const tag = normaliseTag(part);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

export interface TagPickerProps {
  value: string[];
  onChange: (tags: string[]) => void;
  /** Everything already in use, for the suggestions. */
  known?: string[] | undefined;
  label?: string | undefined;
  placeholder?: string | undefined;
}

export function TagPicker({
  value, onChange, known = [], label = 'Tags', placeholder = 'Add a tag…',
}: TagPickerProps): ReactElement {
  const [draft, setDraft] = useState('');
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const id = useId();

  const suggestions = useMemo(() => {
    const needle = normaliseTag(draft);
    return known
      .filter((tag) => !value.includes(tag))
      .filter((tag) => (needle ? tag.includes(needle) : true))
      .slice(0, 8);
  }, [known, value, draft]);

  useEffect(() => { setActive(0); }, [draft]);

  useEffect(() => {
    if (!open) return;
    function away(e: MouseEvent): void {
      if (!host.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  function add(raw: string): void {
    const tag = normaliseTag(raw);
    // Silently ignoring a duplicate is right: pressing Enter twice on the same
    // suggestion should not be an error, it should be nothing.
    if (tag && !value.includes(tag)) onChange([...value, tag]);
    setDraft('');
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(suggestions[active] && draft ? suggestions[active]! : draft);
      return;
    }
    if (e.key === 'ArrowDown' && suggestions.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, suggestions.length - 1));
      return;
    }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); return; }
    if (e.key === 'Escape') { setOpen(false); return; }
    // Backspace on an empty box removes the last chip, which is what every
    // token field does and what the fingers already expect.
    if (e.key === 'Backspace' && draft === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  }

  return (
    <div className="tagpick" ref={host}>
      <span className="clp-field__label" id={`${id}-label`}>{label}</span>

      <div className="tagpick__box">
        {value.map((tag) => (
          <span className="clp-tag tagpick__chip" key={tag}>
            {tag}
            <button
              type="button" className="clp-tag__x"
              aria-label={`Remove ${tag}`}
              onClick={() => onChange(value.filter((t) => t !== tag))}
            >
              {Icon.close({ size: 12 })}
            </button>
          </span>
        ))}
        <input
          className="tagpick__input"
          value={draft}
          placeholder={value.length === 0 ? placeholder : ''}
          aria-labelledby={`${id}-label`}
          aria-autocomplete="list"
          aria-expanded={open && suggestions.length > 0}
          onChange={(e) => { setDraft(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            // A half-typed tag left in the box when focus moves would otherwise
            // be silently lost, which is the one thing a form must never do.
            if (draft.trim()) add(draft);
          }}
        />
      </div>

      {open && suggestions.length > 0 && (
        <ul className="tagpick__list" role="listbox" aria-label="Tags already in use">
          {suggestions.map((tag, i) => (
            <li key={tag}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                className={`tagpick__opt${i === active ? ' is-active' : ''}`}
                // `mousedown` rather than `click`: the input's blur fires first
                // and would commit the draft before the click ever landed.
                onMouseDown={(e) => { e.preventDefault(); add(tag); }}
              >
                {tag}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
