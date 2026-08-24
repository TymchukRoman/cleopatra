import { useState, type ReactElement } from 'react';
import {
  projects as api, links as linksApi, conversations as chatApi,
  type ProjectFact,
} from '../api.js';
import { Loading, Failed, useResource } from './shared.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';
import { go } from '../nav.js';

/**
 * One project's page (issue 6).
 *
 * Its own file rather than a second export from the list, because it is a second
 * *view*: it gets its own gold-filled primary action, and the design contract
 * counts those per screen. Two screens in one file is how a file ends up with
 * two primaries and the budget stops meaning anything.
 *
 * Everything on it arrives in one request. Five round trips to draw one screen
 * is how a page ends up showing four of its five sections and a spinner.
 */

const FACT_KINDS = ['note', 'decision', 'spec', 'contact', 'metric', 'risk'] as const;

function Facts({ projectId, facts, onChanged }: {
  projectId: string; facts: ProjectFact[]; onChanged: () => void;
}): ReactElement {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<string>('note');

  async function add(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!title.trim()) return;
    await api.remember(projectId, { kind, title: title.trim(), body: body.trim() });
    setTitle('');
    setBody('');
    onChanged();
  }

  return (
    <section className="clp-card">
      <h3 className="clp-caps section-title">What is known</h3>

      {facts.length === 0 && (
        <p className="muted">
          Nothing written down yet. Decisions, specifications, the name of the
          person who owns the DNS — anything you would otherwise have to remember.
        </p>
      )}

      <ul className="fact-list">
        {facts.map((fact) => (
          <li key={fact.id}>
            <span className="clp-badge clp-badge--soft" data-state={fact.kind}>{fact.kind}</span>
            <div className="fact-body">
              <strong>{fact.title}</strong>
              {fact.body && <p>{fact.body}</p>}
              {/* Provenance, always. "She believes" and "you told her" carry
                  very different weight when something turns out to be wrong. */}
              <span className="clp-num fact-source">
                {fact.source === 'owner' ? 'you' : 'Cleopatra'}
              </span>
            </div>
            <button
              type="button" className="link-remove" aria-label={`Forget ${fact.title}`}
              onClick={() => void api.forget(projectId, fact.id).then(onChanged)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>

      <form className="fact-add" onSubmit={(e) => void add(e)}>
        <select className="clp-input" value={kind} aria-label="Kind"
          onChange={(e) => setKind(e.target.value)}
        >
          {FACT_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <input className="clp-input" type="text" value={title} aria-label="Title"
          placeholder="Deploy target" onChange={(e) => setTitle(e.target.value)}
        />
        <input className="clp-input" type="text" value={body} aria-label="Detail"
          placeholder="Vercel, europe-west" onChange={(e) => setBody(e.target.value)}
        />
        <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit" disabled={!title.trim()}>
          Write it down
        </button>
      </form>
    </section>
  );
}

export function ProjectPage({ id }: { id: string }): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.page(id), [id]);
  const { runningOfKind, byId } = useActivities();
  const [url, setUrl] = useState('');
  const [linkActivity, setLinkActivity] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useActivityOutcome(linkActivity, () => reload());

  async function addLink(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!url.trim()) return;
    setProblem(null);
    try {
      const { activity } = await linksApi.add(url.trim(), undefined, id);
      setLinkActivity(activity.id);
      setUrl('');
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function startChat(): Promise<void> {
    const { conversation } = await chatApi.create(id);
    go('chat', conversation.id);
  }

  if (loading) return <Loading rows={6} />;
  if (error) return <Failed reason={error} />;
  if (!data) return <Failed reason="That project is gone." />;

  const attached = new Set(data.repos.map((r) => r.id));
  const attachable = data.availableRepos.filter((r) => !attached.has(r.id));

  return (
    <div className="project-page">
      <header className="project-page__head">
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => go('projects')}>
          ← All projects
        </button>
        <h2>{data.project.name}</h2>
        {data.project.summary && <p className="muted">{data.project.summary}</p>}
        <button className="clp-btn clp-btn--primary clp-btn--md" type="button" onClick={() => void startChat()}>
          Talk about it
        </button>
      </header>

      <div className="project-page__grid">
        {/* Two columns of stacked cards. As a plain grid every card sat in a row
            of its own height, so the short Repositories card left a hole beside
            the tall Links one. */}
        <div className="project-page__col">
        <section className="clp-card">
          <h3 className="clp-caps section-title">Repositories</h3>
          {data.repos.length === 0 && (
            <p className="muted">
              No code attached yet. Register a folder under Repos and it can be
              attached here.
            </p>
          )}
          <ul className="repo-list">
            {data.repos.map((repo) => (
              <li key={repo.id}>
                <strong>{repo.name}</strong>
                <span className="clp-num">{repo.root}</span>
                <button
                  type="button" className="link-remove" aria-label={`Detach ${repo.name}`}
                  onClick={() => void api.detachRepo(id, repo.id).then(reload)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>

          {attachable.length > 0 && (
            <select
              className="clp-input" value="" aria-label="Attach a repository"
              onChange={(e) => {
                if (e.target.value) void api.attachRepo(id, e.target.value).then(reload);
              }}
            >
              <option value="">Attach a repository…</option>
              {attachable.map((repo) => <option key={repo.id} value={repo.id}>{repo.name}</option>)}
            </select>
          )}
        </section>

        <Facts projectId={id} facts={data.facts} onChanged={reload} />
        </div>

        <div className="project-page__col">
        <section className="clp-card">
          <h3 className="clp-caps section-title">Links</h3>
          <form className="link-add" onSubmit={(e) => void addLink(e)}>
            <input className="clp-input" type="url" value={url} aria-label="Link URL"
              placeholder="Paste a link" onChange={(e) => setUrl(e.target.value)}
            />
            <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit" disabled={!url.trim()}>
              Add
            </button>
          </form>
          {problem && <p className="clp-field__error">{problem}</p>}
          {runningOfKind('link.add')
            .filter((a) => a.projectId === id)
            .map((a) => <ActivityLine activity={a} key={a.id} />)}
          {linkActivity && byId(linkActivity)?.state !== 'running' && (
            <ActivityLine activity={byId(linkActivity)} />
          )}

          <ul className="link-list">
            {data.links.map((link) => (
              <li key={link.id}>
                <a href={link.url} target="_blank" rel="noreferrer noopener">
                  {link.label ?? link.title}
                </a>
                <span className="link-service">{link.service}</span>
                <button
                  type="button" className="link-remove" aria-label={`Remove ${link.title}`}
                  onClick={() => void linksApi.remove(link.id).then(reload)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="clp-card">
          <h3 className="clp-caps section-title">Conversations</h3>
          {data.conversations.length === 0 && (
            <p className="muted">Nothing said about this yet.</p>
          )}
          <ul className="conversation-list">
            {data.conversations.map((conversation) => (
              <li key={conversation.id}>
                <button type="button" onClick={() => go('chat', conversation.id)}>
                  {conversation.title}
                </button>
                <span className="clp-num">
                  {conversation.messages} message{conversation.messages === 1 ? '' : 's'}
                </span>
              </li>
            ))}
          </ul>
        </section>
        </div>
      </div>
    </div>
  );
}

