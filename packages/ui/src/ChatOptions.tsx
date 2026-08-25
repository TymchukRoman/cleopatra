import { useEffect, useState, type ReactElement } from 'react';
import { runOptions as api, type RunOptionsCatalog, type RunOptionsChoice } from './api.js';
import { RestartButton } from './Service.js';

/**
 * Model, effort, engine, skills and tools — chosen by hand (issue 3).
 *
 * Collapsed by default and reading "Auto", because auto is the right answer
 * almost always: the local model classifies the message and routing picks a
 * tier. This exists for the times the owner already knows the answer and would
 * otherwise have to rephrase their question to get it.
 *
 * The catalog comes from the gateway rather than being listed here. An engine
 * that is not ready and a skill nobody has written must not be offered — a
 * picker whose entries fail is worse than a shorter picker. It is also the only
 * way the tool list can be honest, since which tools exist depends on the run
 * profile, and that is not known until the message is sent.
 *
 * The choice is a *request*. Narrowing is enforced on the server
 * (`router/run-options.ts`): the profile is the D-02 boundary, and nothing
 * arriving from this form can reach past it.
 */

/** Kept per conversation, so switching threads does not silently carry a choice. */
function storageKey(conversationId: string | null): string {
  return `cleo.chat.options.${conversationId ?? 'new'}`;
}

function load(conversationId: string | null): RunOptionsChoice {
  try {
    const raw = localStorage.getItem(storageKey(conversationId));
    return raw ? (JSON.parse(raw) as RunOptionsChoice) : {};
  } catch {
    // A private window, cleared site data, or a browser that throws on access.
    // A remembered dropdown is never worth failing a page load over.
    return {};
  }
}

function save(conversationId: string | null, choice: RunOptionsChoice): void {
  try {
    localStorage.setItem(storageKey(conversationId), JSON.stringify(choice));
  } catch { /* see load() */ }
}

/** How the collapsed row describes the current choice in one line. */
function summarise(choice: RunOptionsChoice, catalog: RunOptionsCatalog | null): string {
  const parts: string[] = [];
  if (choice.engine && choice.engine !== 'auto') {
    parts.push(catalog?.engines.find((e) => e.id === choice.engine)?.label ?? choice.engine);
  }
  if (choice.model && choice.model !== 'auto') {
    parts.push(catalog?.models.find((m) => m.id === choice.model)?.label ?? choice.model);
  }
  if (choice.effort && choice.effort !== 'auto') parts.push(`effort ${choice.effort}`);
  if (choice.skills?.length) parts.push(`${choice.skills.length} skill${choice.skills.length === 1 ? '' : 's'}`);
  if (choice.tools?.length) parts.push(`${choice.tools.length} tool${choice.tools.length === 1 ? '' : 's'}`);
  return parts.length === 0 ? 'Auto' : parts.join(' · ');
}

export function ChatOptions({ conversationId, onChange }: {
  conversationId: string | null;
  onChange: (choice: RunOptionsChoice) => void;
}): ReactElement {
  const [catalog, setCatalog] = useState<RunOptionsCatalog | null>(null);
  /**
   * Why there are no choices, when there are none.
   *
   * This used to be `.catch(() => setCatalog(null))` and the panel simply did
   * not render — reported as "model picker shows zero options", with nothing on
   * screen to say the endpoint had 404'd because the service was older than the
   * page. A picker that cannot explain itself is worse than no picker.
   */
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [choice, setChoice] = useState<RunOptionsChoice>(() => load(conversationId));
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void api.get()
      .then((c) => { setCatalog(c); setUnavailable(null); })
      .catch((err: unknown) => {
        setCatalog(null);
        setUnavailable(err instanceof Error ? err.message : String(err));
      });
  }, []);

  // Switching conversations loads that thread's choice rather than carrying the
  // last one over — an effort of `max` silently following you into small talk is
  // a surprise the owner pays for.
  useEffect(() => {
    const restored = load(conversationId);
    setChoice(restored);
    onChange(restored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  function update(patch: Partial<RunOptionsChoice>): void {
    const next = { ...choice, ...patch };
    // An explicit "auto" is the absence of a choice, not a value to send.
    for (const key of ['engine', 'model', 'effort'] as const) {
      if (next[key] === 'auto') delete next[key];
    }
    for (const key of ['skills', 'tools'] as const) {
      if (next[key]?.length === 0) delete next[key];
    }
    setChoice(next);
    save(conversationId, next);
    onChange(next);
  }

  function toggle(list: 'skills' | 'tools', name: string): void {
    const current = choice[list] ?? [];
    update({
      [list]: current.includes(name)
        ? current.filter((n) => n !== name)
        : [...current, name],
    });
  }

  const local = choice.engine === 'local';
  const models = local ? catalog?.localModels ?? [] : catalog?.models ?? [];
  // Every tool any profile can reach. Which ones apply depends on where the
  // message lands, so the picker offers the union and the server intersects.
  const allTools = [...new Set((catalog?.tools ?? []).flatMap((t) => t.names))].sort();

  return (
    <div className="chat-options">
      <button
        type="button" className="chat-options__toggle" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="chat-options__summary">{summarise(choice, catalog)}</span>
      </button>

      {open && !catalog && (
        <div className="chat-options__panel">
          <p className="chat-options__hint">
            I could not read what is available{unavailable ? `: ${unavailable}` : ''}.
            Auto still works, so you can carry on talking. If this started after an
            update, the service is probably still running the older build.
          </p>
          <RestartButton label="Restart the service" variant="ghost" />
        </div>
      )}

      {open && catalog && (
        <div className="chat-options__panel">
          <label className="chat-options__field">
            <span>Engine</span>
            <select className="clp-input" value={choice.engine ?? 'auto'}
              onChange={(e) => update({ engine: e.target.value, model: 'auto' })}>
              {catalog.engines.map((engine) => (
                <option key={engine.id} value={engine.id} disabled={engine.state !== 'ready'}>
                  {engine.label}{engine.state === 'ready' ? '' : ` — ${engine.state}`}
                </option>
              ))}
            </select>
          </label>

          <label className="chat-options__field">
            <span>Model</span>
            <select className="clp-input" value={choice.model ?? 'auto'}
              onChange={(e) => update({ model: e.target.value })}>
              {/* The local engine has exactly one, and saying so beats offering
                  a choice of one that looks like a mistake. */}
              {models.map((model) => (
                <option key={model.id} value={model.id}>{model.label}</option>
              ))}
            </select>
          </label>

          <label className="chat-options__field">
            <span>Effort</span>
            <select className="clp-input" value={choice.effort ?? 'auto'}
              onChange={(e) => update({ effort: e.target.value })}>
              {catalog.efforts.map((effort) => (
                <option key={effort.id} value={effort.id}>{effort.label}</option>
              ))}
            </select>
          </label>

          {catalog.skills.length > 0 && (
            <fieldset className="chat-options__set">
              <legend>Playbooks</legend>
              <p className="chat-options__hint">
                None chosen means the ones that apply. Choosing narrows to these.
              </p>
              {catalog.skills.map((skill) => (
                <label className="chat-options__check" key={skill.name}>
                  <input type="checkbox" checked={choice.skills?.includes(skill.name) ?? false}
                    onChange={() => toggle('skills', skill.name)} />
                  <span>{skill.name}</span>
                </label>
              ))}
            </fieldset>
          )}

          {allTools.length > 0 && (
            <fieldset className="chat-options__set">
              <legend>Tools</legend>
              <p className="chat-options__hint">
                None chosen means everything this run is allowed. Choosing can only
                take tools away, never add them.
              </p>
              {allTools.map((name) => (
                <label className="chat-options__check" key={name}>
                  <input type="checkbox" checked={choice.tools?.includes(name) ?? false}
                    onChange={() => toggle('tools', name)} />
                  <span className="clp-num">{name.replace(/^mcp__cleo__/, '')}</span>
                </label>
              ))}
            </fieldset>
          )}

          {Object.keys(choice).length > 0 && (
            <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
              onClick={() => { setChoice({}); save(conversationId, {}); onChange({}); }}>
              Back to auto
            </button>
          )}
        </div>
      )}
    </div>
  );
}
