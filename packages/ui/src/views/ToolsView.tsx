import { useState, type ReactElement } from 'react';
import { tools as api, endpoints as endpointsApi, skills as skillsApi } from '../api.js';
import { Loading, Empty, Failed, useResource, relative } from './shared.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';
import { go } from '../nav.js';
import { Icon } from '../design/icons.js';
import { useCreate } from '../create/CreationManager.js';
import { Clip, IconAction, InfoTip, Meta, PageHead, RowMenu } from '../ui/controls.js';

/**
 * Tools, skills and endpoints (D-43, D-49, D-72).
 *
 * Three lists answering one question: **what have I taught Cleo to reach?** A
 * tool is a program it can run, a skill is how it has been told to work, an
 * endpoint is an address it may call by name.
 *
 * ## What was wrong with it
 *
 * Each of the three carried its own inline form — four inputs and two buttons
 * for an endpoint, a twelve-row textarea for a skill, a composer for a tool —
 * all of them expanded in place, pushing the lists they belonged to off the
 * screen. The rows underneath then spelled every action out as a text button,
 * so a skill row read `research-memo · every run · Edit · Remove`.
 *
 * Registering an endpoint moves to the creation manager. The skill editor
 * becomes a panel rather than a form wedged above a list. The tool composer
 * stays here — a tool takes minutes to write and the page follows the activity
 * — but it is folded away until asked for.
 */

/* ── endpoints ───────────────────────────────────────────────────────────── */

/**
 * **By name, never by URL** — that is the whole control. A run names an
 * endpoint; it cannot pass an address. Nothing here attaches a credential
 * either: a response body is untrusted content whoever serves it, so an API
 * needing a key is served by a generated tool instead.
 */
function Endpoints(): ReactElement {
  const create = useCreate();
  const listed = useResource(() => endpointsApi.list(), [create.created]);
  const [removing, setRemoving] = useState<string | null>(null);
  const registered = listed.data?.endpoints ?? [];

  async function drop(name: string): Promise<void> {
    setRemoving(name);
    try {
      await endpointsApi.remove(name);
      listed.reload();
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section className="tool-sec">
      <header className="tool-sec__head">
        <h3 className="tool-sec__title">Endpoints</h3>
        <InfoTip label="What an endpoint is">
          An address Cleo may call. It reaches these by name and never by
          address, which is what stops a page talking it into calling something
          you did not register. No credentials: a response body is untrusted
          content whoever serves it, so an API needing a key is served by a
          generated tool instead.
        </InfoTip>
        <span className="tool-sec__spacer" />
        <IconAction
          label="Register an endpoint" icon={Icon.plus({ size: 16 })}
          onSelect={() => create.open({ entity: 'endpoint' })}
        />
      </header>

      {registered.length === 0 ? (
        <p className="tool-sec__none">None registered.</p>
      ) : (
        <ul className="rows">
          {registered.map((endpoint) => (
            <li className="row" key={endpoint.name}>
              <div className="row__main">
                <span className="row__title clp-num"><Clip>{endpoint.name}</Clip></span>
                <span className="row__sub">
                  <Clip>{endpoint.description || endpoint.url}</Clip>
                </span>
              </div>
              <div className="row__meta">
                <Meta tone="quiet">{endpoint.method}</Meta>
                {/* Whether it still answers (D-62). Shown only when the answer
                    is no — `null` means never checked, which is every endpoint
                    older than the weekly sweep, and marking those would be
                    noise. */}
                {endpoint.reachable === false && <Meta tone="danger">does not answer</Meta>}
                <Meta tone="quiet" num>{relative(endpoint.createdAt)}</Meta>
              </div>
              <div className="row__acts">
                <RowMenu
                  label={`Actions for ${endpoint.name}`}
                  items={[{
                    // Removing one (D-62). The route has been there since D-49
                    // and the only way to reach it was a terminal.
                    label: removing === endpoint.name ? 'Removing…' : 'Remove',
                    icon: Icon.trash({ size: 15 }), danger: true,
                    disabled: removing === endpoint.name,
                    onSelect: () => void drop(endpoint.name),
                  }]}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ── skills ──────────────────────────────────────────────────────────────── */

const TEMPLATE = [
  '---',
  'applies-to: ',
  '---',
  '',
  'Write the playbook here — how you want this kind of work done.',
].join('\n');

/**
 * Playbooks the owner has written (D-72).
 *
 * The editor is a plain textarea over the raw file, frontmatter included.
 * Anything cleverer would be a form over a format that is deliberately a
 * document, and a skill you cannot see the whole of is a skill you cannot check
 * — which is the entire reason skills are not installed from anywhere
 * (Concerns §8). That is also why this one form did not move to the creation
 * manager: it is an editor, not a form, and it is used to revise far more often
 * than to create.
 */
function Skills(): ReactElement {
  const listed = useResource(() => skillsApi.list());
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const taught = listed.data?.skills ?? [];

  function edit(skill: { name: string; raw: string } | null): void {
    setProblem(null);
    setEditing(skill ? skill.name : '');
    setName(skill?.name ?? '');
    setDraft(skill?.raw ?? TEMPLATE);
  }

  async function save(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      await skillsApi.save(name, draft);
      setEditing(null);
      listed.reload();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function drop(skillName: string): Promise<void> {
    await skillsApi.remove(skillName).catch(() => {});
    listed.reload();
  }

  return (
    <section className="tool-sec">
      <header className="tool-sec__head">
        <h3 className="tool-sec__title">Skills</h3>
        <InfoTip label="What a skill is">
          A page of markdown saying how you want a kind of work done — Cleo loads
          it into the runs it applies to. Yours only: nothing is ever installed
          from anywhere.
        </InfoTip>
        <span className="tool-sec__spacer" />
        <IconAction
          label="Write a skill" icon={Icon.plus({ size: 16 })}
          onSelect={() => (editing === null ? edit(null) : setEditing(null))}
        />
      </header>

      {editing !== null && (
        <div className="skill-edit">
          <label className="clp-field" htmlFor="skill-name">
            <span className="clp-field__label">Called</span>
            <input id="skill-name" className="clp-input" value={name}
                   placeholder="research-memo" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="clp-field" htmlFor="skill-body">
            <span className="clp-field__label">The playbook</span>
            <textarea id="skill-body" className="clp-input skill-edit__body" value={draft}
                      rows={14} onChange={(e) => setDraft(e.target.value)} />
          </label>
          {problem && <p className="clp-field__error">{problem}</p>}
          <div className="skill-edit__foot">
            <span className="skill-edit__spacer" />
            <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                    onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="button" className="clp-btn clp-btn--secondary clp-btn--md"
                    disabled={busy || !name.trim() || !draft.trim()} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )}

      {taught.length === 0 && editing === null ? (
        <p className="tool-sec__none">None written.</p>
      ) : (
        <ul className="rows">
          {taught.map((skill) => (
            <li className="row" key={skill.name}>
              <div className="row__main">
                <span className="row__title clp-num"><Clip>{skill.name}</Clip></span>
                <span className="row__sub">
                  <Clip>
                    {skill.appliesTo.length === 0 ? 'every run' : skill.appliesTo.join(', ')}
                  </Clip>
                </span>
              </div>
              <div className="row__meta">
                {skill.profile && <Meta tone="quiet">{skill.profile} only</Meta>}
              </div>
              <div className="row__acts">
                <IconAction label="Edit" icon={Icon.edit({ size: 15 })}
                            onSelect={() => edit(skill)} />
                <RowMenu
                  label={`Actions for ${skill.name}`}
                  items={[{
                    label: 'Remove', icon: Icon.trash({ size: 15 }), danger: true,
                    onSelect: () => void drop(skill.name),
                  }]}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ── the page ────────────────────────────────────────────────────────────── */

export function ToolsView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const { runningOfKind, byId } = useActivities();
  const [composing, setComposing] = useState(false);
  const [request, setRequest] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  useActivityOutcome(pending, (activity) => {
    reload();
    // `ref` is the tool's name — go straight to it, so a four-minute wait ends
    // on the thing that was waited for rather than on a list to search.
    if (activity.state === 'done' && activity.ref) go('tools', activity.ref);
  });

  /** Generations still going, whichever tab or session started them. */
  const generating = runningOfKind('tool.generate');

  async function create(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!request.trim()) return;
    setProblem(null);
    try {
      const { activity } = await api.create(request.trim());
      setPending(activity.id);
      setRequest('');
      setComposing(false);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function drop(name: string): Promise<void> {
    await api.remove(name).catch(() => {});
    reload();
  }

  return (
    <>
      <PageHead
        title="Tools"
        info={
          <>
            Small repeatable programs, written once on request. Each runs
            sandboxed with no network and uses no model, so running one costs
            nothing — and Cleo can run them itself.
          </>
        }
      >
        <IconAction
          label={composing ? 'Never mind' : 'Describe a new tool'}
          icon={composing ? Icon.close({ size: 16 }) : Icon.plus({ size: 16 })}
          on={composing}
          onSelect={() => setComposing((v) => !v)}
        />
      </PageHead>

      {/* Folded away until asked for. Generation runs in the background (issue
          8): the exact bug reported was hitting "Add tool" and reloading before
          it finished, and the work died with the socket. The page follows an
          activity, so closing the tab is a thing you are allowed to do. */}
      {composing && (
        <form className="tool-add" onSubmit={(e) => void create(e)}>
          <textarea className="clp-input"
            value={request} rows={2} autoFocus aria-label="What should the tool do?"
            placeholder="Describe a tool — “remove rows from a CSV where the name field is empty”"
            onChange={(e) => setRequest(e.target.value)}
          />
          <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit"
                  disabled={!request.trim()}>
            Write it
          </button>
        </form>
      )}
      {problem && <p className="clp-field__error">{problem}</p>}

      {/* What is being written now, and how the one this page asked for ended.
          The full history belongs on Home, not above the form. */}
      {generating.map((a) => <ActivityLine activity={a} key={a.id} />)}
      {pending && byId(pending)?.state !== 'running' && <ActivityLine activity={byId(pending)} />}

      {loading && <Loading />}
      {error && <Failed reason={error} />}

      {data && data.tools.length === 0 && !loading && generating.length === 0 && (
        <Empty
          title="No tools yet"
          mark="was"
          action={{ label: 'Describe one', onSelect: () => setComposing(true) }}
        >
          Something small and repeatable, written once and kept.
        </Empty>
      )}

      {data && data.tools.length > 0 && (
        <ul className="rows">
          {data.tools.map((tool) => (
            <li className="row" key={tool.id}>
              <button type="button" className="row__open row__main"
                      onClick={() => go('tools', tool.name)}>
                <span className="row__title"><Clip>{tool.name}</Clip></span>
                <span className="row__sub"><Clip>{tool.description}</Clip></span>
              </button>
              <div className="row__meta">
                <Meta tone="quiet">{tool.language}</Meta>
                <Meta tone="quiet" num>
                  {tool.inputs.length === 0
                    ? 'no inputs'
                    : `${tool.inputs.length} input${tool.inputs.length === 1 ? '' : 's'}`}
                </Meta>
              </div>
              <div className="row__acts">
                <RowMenu
                  label={`Actions for ${tool.name}`}
                  items={[
                    { label: 'Open', icon: Icon.tools({ size: 15 }),
                      onSelect: () => go('tools', tool.name) },
                    { label: 'Delete', icon: Icon.trash({ size: 15 }), danger: true,
                      separated: true, onSelect: () => void drop(tool.name) },
                  ]}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <Skills />
      <Endpoints />
    </>
  );
}
