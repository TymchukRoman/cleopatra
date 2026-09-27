import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
  type ReactElement, type ReactNode,
} from 'react';
import { Icon } from '../design/icons.js';
import { links } from '../api.js';
import { TagPicker, parseTags } from '../ui/TagPicker.js';
import { go } from '../nav.js';
import { IconAction, Tip } from '../ui/controls.js';
import {
  ENTITY_FORMS, FORM_GROUPS, formFor, initialValues, missing,
  type Field, type Values,
} from './forms.js';
import {
  parsePrompt, recast, TITLE_FIELD, type Proposal, type ProposalKind,
} from './parse.js';

/**
 * The one place anything gets made.
 *
 * Opened by the `+ New` button in the topbar, by `c` from anywhere, and by any
 * screen that wants to hand it a head start — the Links page opens it on the
 * link form, the palette opens it on a watch with the address already in.
 *
 * The shape is the one that works for this: a rail of things you can make down
 * the left, one form at a time on the right, and the whole thing in a modal so
 * no page has to give up a third of its height to a form that is used once a
 * day. The rail also answers a question no screen was answering — *what can I
 * make?* — which used to require visiting seven pages to find out.
 */

/* ── the way in ──────────────────────────────────────────────────────────── */

export interface CreateRequest {
  /** Which form to land on. Omitted, it opens on the free-text tab. */
  entity?: string;
  /** Fields to start filled in. */
  seed?: Values;
}

interface CreateApi {
  open: (request?: CreateRequest) => void;
  /**
   * Bumped every time something is made.
   *
   * A screen puts this in its `useResource` dependencies and reloads when the
   * modal creates something — a list still showing the old rows after you have
   * watched a row being added reads as a failure. A tick rather than an event
   * bus because there is one modal and the screens under it are cheap to
   * re-fetch; a subscription API here would be machinery for one integer.
   */
  created: number;
}

const CreateContext = createContext<CreateApi>({ open: () => {}, created: 0 });

export function useCreate(): CreateApi {
  return useContext(CreateContext);
}

/**
 * Held here rather than in each screen, so that one keystroke opens it from
 * everywhere and there is only ever one of it on the page.
 */
export function CreateProvider({ children }: { children: ReactNode }): ReactElement {
  const [request, setRequest] = useState<CreateRequest | null>(null);
  const [created, setCreated] = useState(0);
  const open = useCallback((next: CreateRequest = {}) => setRequest(next), []);
  const api = useMemo(() => ({ open, created }), [open, created]);

  return (
    <CreateContext.Provider value={api}>
      {children}
      {request && (
        <CreationManager
          request={request}
          onClose={() => setRequest(null)}
          onCreated={() => setCreated((n) => n + 1)}
        />
      )}
    </CreateContext.Provider>
  );
}

/* ── fields ──────────────────────────────────────────────────────────────── */

/**
 * The tags already in use, fetched once when a form asks for them.
 *
 * Suggestions are the entire reason the picker exists — without them the same
 * idea gets filed under three spellings — so a form with a tag field needs the
 * vocabulary. Kept module-level rather than in state: it is the same answer for
 * every form in the session, and re-fetching it each time the modal opens would
 * be a request for something that has not changed.
 */
let knownTags: string[] | null = null;

function useKnownTags(wanted: boolean): string[] {
  const [tags, setTags] = useState<string[]>(knownTags ?? []);
  useEffect(() => {
    if (!wanted || knownTags !== null) return;
    let live = true;
    void links.list()
      .then(({ links: all }) => {
        knownTags = [...new Set(all.flatMap((l) => l.tags ?? []))].sort();
        if (live) setTags(knownTags);
      })
      // No suggestions is a worse picker, not a broken one.
      .catch(() => { knownTags = []; });
    return () => { live = false; };
  }, [wanted]);
  return tags;
}

function FormField({ field, value, onChange }: {
  field: Field; value: string; onChange: (v: string) => void;
}): ReactElement {
  const known = useKnownTags(field.kind === 'tags');
  const id = `cm-${field.name}`;
  const common = {
    id,
    className: 'clp-input',
    value,
    placeholder: field.placeholder,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };

  return (
    <label className={`clp-field cm-field${field.half ? ' cm-field--half' : ''}`}
           htmlFor={field.kind === 'tags' ? undefined : id}>
      <span className="clp-field__label">
        {field.label}
        {field.required && <span className="clp-field__req" aria-hidden="true"> *</span>}
      </span>

      {field.kind === 'tags' && (
        <TagPicker
          label=""
          value={parseTags(value)}
          known={known}
          placeholder={field.placeholder}
          onChange={(tags) => onChange(tags.join(', '))}
        />
      )}

      {field.kind === 'textarea' && <textarea {...common} rows={field.rows ?? 4} />}

      {field.kind === 'select' && (
        <select {...common}>
          {field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}

      {field.kind !== 'textarea' && field.kind !== 'select' && field.kind !== 'tags' && (
        <input
          {...common}
          type={
            field.kind === 'url' ? 'url'
              : field.kind === 'date' ? 'date'
                : field.kind === 'datetime' ? 'datetime-local'
                  : field.kind === 'number' ? 'number' : 'text'
          }
        />
      )}

      {field.hint && <span className="clp-field__hint">{field.hint}</span>}
    </label>
  );
}

/* ── the free-text tab ───────────────────────────────────────────────────── */

const KIND_LABEL: Record<ProposalKind, string> = {
  todo: 'To do', reminder: 'Reminder', link: 'Link', watch: 'Watch', note: 'Note',
};

/** A proposal that cannot be made yet — a reminder with nowhere to fire. */
function blocked(item: Proposal): boolean {
  return item.kind === 'reminder' && !(item.values.dueAt ?? '').trim();
}

function PromptTab({ onDone, onOpenForm }: {
  onDone: (made: number) => void;
  onOpenForm: (entity: string, seed: Values) => void;
}): ReactElement {
  const [text, setText] = useState('');
  const [items, setItems] = useState<Proposal[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function read(): void {
    const parsed = parsePrompt(text);
    setItems(parsed);
    setProblem(parsed.length === 0 ? 'Nothing in there to make.' : null);
  }

  function edit(id: string, patch: Partial<Proposal>): void {
    setItems((list) => list?.map((i) => (i.id === id ? { ...i, ...patch } : i)) ?? null);
  }

  function retitle(item: Proposal, title: string): void {
    edit(item.id, {
      title,
      values: { ...item.values, [TITLE_FIELD[item.kind]]: title },
    });
  }

  async function createAll(): Promise<void> {
    if (!items) return;
    setBusy(true);
    setProblem(null);
    let made = 0;
    try {
      for (const item of items) {
        if (blocked(item)) continue;
        const form = formFor(item.kind);
        if (!form) continue;
        await form.submit({ ...initialValues(form), ...item.values });
        made += 1;
      }
      onDone(made);
    } catch (err) {
      // Said, never swallowed: some of the rows may already exist, and a silent
      // failure halfway through a batch is the worst possible outcome here.
      setProblem(
        `${made} made, then it stopped: ${err instanceof Error ? err.message : String(err)}`,
      );
      setItems((list) => list?.slice(made) ?? null);
    } finally {
      setBusy(false);
    }
  }

  const makeable = items?.filter((i) => !blocked(i)).length ?? 0;

  return (
    <div className="cm-prompt">
      <label className="clp-field cm-field" htmlFor="cm-prompt">
        <span className="clp-field__label">Say it however you like</span>
        <textarea
          id="cm-prompt"
          className="clp-input"
          rows={items ? 3 : 7}
          value={text}
          autoFocus
          placeholder={'Renew the domain, urgent\nhttps://status.example.com — watch it\n'
            + 'Remind me to call the plumber tomorrow'}
          onChange={(e) => { setText(e.target.value); setItems(null); }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); read(); }
          }}
        />
        <span className="clp-field__hint">
          One thing per line. Nothing is made until you have looked at it.
        </span>
      </label>

      {!items && (
        <button
          type="button" className="clp-btn clp-btn--secondary clp-btn--md"
          disabled={!text.trim()} onClick={read}
        >
          Read it
        </button>
      )}

      {items && items.length > 0 && (
        <>
          <div className="cm-prompt__head clp-caps">
            {items.length} thing{items.length === 1 ? '' : 's'} — change anything that is wrong
          </div>
          <ul className="cm-prop">
            {items.map((item) => (
              <li className={`cm-prop__row${blocked(item) ? ' is-blocked' : ''}`} key={item.id}>
                <select
                  className="clp-input clp-input--sm cm-prop__kind"
                  value={item.kind}
                  aria-label={`What ${item.title} is`}
                  onChange={(e) => edit(item.id, recast(item, e.target.value as ProposalKind))}
                >
                  {(Object.keys(KIND_LABEL) as ProposalKind[]).map((k) => (
                    <option key={k} value={k}>{KIND_LABEL[k]}</option>
                  ))}
                </select>

                <div className="cm-prop__body">
                  <input
                    className="clp-input clp-input--sm"
                    value={item.title}
                    aria-label="What it says"
                    onChange={(e) => retitle(item, e.target.value)}
                  />
                  <span className="cm-prop__why">
                    {item.because}
                    {item.warning && <span className="cm-prop__warn"> · {item.warning}</span>}
                  </span>
                </div>

                {blocked(item) && (
                  <button
                    type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                    onClick={() => onOpenForm(item.kind, item.values)}
                  >
                    Set a time
                  </button>
                )}
                <IconAction
                  label="Drop this one" icon={Icon.close({ size: 15 })}
                  onSelect={() => setItems((l) => l?.filter((i) => i.id !== item.id) ?? null)}
                />
              </li>
            ))}
          </ul>
        </>
      )}

      {problem && <p className="clp-field__error">{problem}</p>}

      {items && items.length > 0 && (
        <div className="cm-foot">
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--md"
                  onClick={() => setItems(null)}>
            Back
          </button>
          <button
            type="button" className="clp-btn clp-btn--secondary clp-btn--md"
            disabled={busy || makeable === 0} onClick={() => void createAll()}
          >
            {busy ? 'Making…' : `Make ${makeable} thing${makeable === 1 ? '' : 's'}`}
          </button>
        </div>
      )}
    </div>
  );
}

/* ── the modal ───────────────────────────────────────────────────────────── */

const PROMPT_TAB = '__prompt';

function CreationManager({ request, onClose, onCreated }: {
  request: CreateRequest;
  onClose: () => void;
  onCreated?: () => void;
}): ReactElement {
  const [mode, setMode] = useState(request.entity ?? PROMPT_TAB);
  const form = formFor(mode);
  const [values, setValues] = useState<Values>(
    () => (form ? initialValues(form, request.seed) : {}),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<{ what: string; where?: string } | null>(null);
  const [again, setAgain] = useState(false);
  /** What a trial fetch saw, before anything exists (D-62, D-68). */
  const [probing, setProbing] = useState(false);
  const [probed, setProbed] = useState<string | null>(null);

  async function tryIt(): Promise<void> {
    if (!form?.probe) return;
    setProbing(true);
    setProbed(null);
    try {
      setProbed(await form.probe.run(values));
    } finally {
      setProbing(false);
    }
  }

  // Switching what you are making starts a clean form. Carrying the old values
  // across looks clever and produces a watch whose address is a person's name.
  useEffect(() => {
    const next = formFor(mode);
    setValues(next ? initialValues(next, request.entity === mode ? request.seed : undefined) : {});
    setProblem(null);
    setMade(null);
    setProbed(null);
  }, [mode, request.entity, request.seed]);

  useEffect(() => {
    function escape(e: KeyboardEvent): void { if (e.key === 'Escape') onClose(); }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  const gaps = form ? missing(form, values) : [];

  async function submit(): Promise<void> {
    if (!form) return;
    setBusy(true);
    setProblem(null);
    try {
      await form.submit(values);
      onCreated?.();
      if (form.leaves && !again) {
        onClose();
      } else if (again) {
        setValues(initialValues(form));
        setMade({ what: form.label });
      } else if (form.destination) {
        setMade({ what: form.label, where: form.destination });
      } else {
        onClose();
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const groups = FORM_GROUPS
    .map((group) => ({ group, forms: ENTITY_FORMS.filter((f) => f.group === group) }))
    .filter((g) => g.forms.length > 0);

  return (
    <div className="clp-modal-scrim" onClick={onClose} role="presentation">
      <div
        className="cm" onClick={(e) => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-label="Make something"
      >
        <aside className="cm-rail" aria-label="What to make">
          <div className="cm-rail__head clp-caps">New</div>
          <button
            type="button"
            className={`cm-rail__item${mode === PROMPT_TAB ? ' is-on' : ''}`}
            onClick={() => setMode(PROMPT_TAB)}
          >
            {Icon.wand({ size: 16 })}
            <span>Just say it</span>
          </button>

          {groups.map(({ group, forms }) => (
            <div key={group}>
              <div className="cm-rail__group clp-caps">{group}</div>
              {forms.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`cm-rail__item${mode === f.id ? ' is-on' : ''}`}
                  onClick={() => setMode(f.id)}
                >
                  {f.icon()}
                  <span>{f.label}</span>
                </button>
              ))}
            </div>
          ))}
        </aside>

        <div className="cm-pane">
          <header className="cm-head">
            <div className="cm-head__what">
              <span className="cm-head__title">
                {form ? form.label : 'Just say it'}
              </span>
              <span className="cm-head__hint">
                {form ? form.hint : 'A line each. It reads them and you approve what it got.'}
              </span>
            </div>
            <IconAction label="Close" icon={Icon.close({ size: 16 })} onSelect={onClose} below />
          </header>

          <div className="cm-body">
            {made && (
              <div className="clp-alert clp-alert--ok cm-made" role="status">
                <span className="clp-alert__icon">{Icon.check({ size: 16 })}</span>
                <div className="clp-alert__body">
                  <div className="clp-alert__title">{made.what} made</div>
                  {made.where && (
                    <button
                      type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                      onClick={() => { go(made.where as never); onClose(); }}
                    >
                      Go and look
                    </button>
                  )}
                </div>
              </div>
            )}

            {mode === PROMPT_TAB && (
              <PromptTab
                onDone={(count) => {
                  onCreated?.();
                  setMade({ what: `${count} thing${count === 1 ? '' : 's'}` });
                }}
                onOpenForm={(entity, seed) => {
                  setMode(entity);
                  setValues((v) => ({ ...v, ...seed }));
                }}
              />
            )}

            {form && (
              <div className="cm-fields">
                {form.fields.map((field) => (
                  <FormField
                    key={field.name}
                    field={field}
                    value={values[field.name] ?? ''}
                    onChange={(v) => setValues((old) => ({ ...old, [field.name]: v }))}
                  />
                ))}
              </div>
            )}

            {/* Try it before committing to it (D-62, D-68). */}
            {form?.probe && (
              <div className="cm-probe">
                <button
                  type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                  disabled={probing || !form.probe.ready(values)}
                  onClick={() => void tryIt()}
                >
                  {probing ? 'Trying…' : form.probe.label}
                </button>
                {probed && <p className="cm-probe__said">{probed}</p>}
              </div>
            )}

            {problem && <p className="clp-field__error">{problem}</p>}
          </div>

          {form && (
            <footer className="cm-foot">
              <label className="clp-check cm-foot__again">
                <input
                  type="checkbox" checked={again}
                  onChange={(e) => setAgain(e.target.checked)}
                />
                <span className="clp-check__box" aria-hidden="true" />
                <span>Make another</span>
              </label>
              <span className="cm-foot__spacer" />
              <button type="button" className="clp-btn clp-btn--ghost clp-btn--md" onClick={onClose}>
                Cancel
              </button>
              {gaps.length > 0 ? (
                <Tip label={`Still needs: ${gaps.join(', ')}`} wide>
                  <button type="button" className="clp-btn clp-btn--secondary clp-btn--md" disabled>
                    Make it
                  </button>
                </Tip>
              ) : (
                <button
                  type="button" className="clp-btn clp-btn--secondary clp-btn--md"
                  disabled={busy} onClick={() => void submit()}
                >
                  {busy ? 'Making…' : 'Make it'}
                </button>
              )}
            </footer>
          )}
        </div>
      </div>
    </div>
  );
}
