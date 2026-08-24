import { useState, type ReactElement } from 'react';
import { repos as api, NeedsRepository } from '../api.js';
import { Loading, Empty, Failed, useResource } from './shared.js';
import { go } from '../nav.js';

/**
 * Repositories — a list, and nothing else (issue 2, D-44).
 *
 * It used to be a list of accordions, each holding a task box and every run
 * that had ever happened in that folder. Two screens wearing one hat: the thing
 * you use to *find* a repository, and the thing you use to *work in* one. A row
 * that expands into a work surface means the work surface is always a few
 * hundred pixels tall and always has unrelated repositories above and below it.
 *
 * So this finds; `#/repos/<id>` works.
 *
 * What has not moved: a folder without a `.git` is not a dead end. It never
 * meant "bring me a cloned repository" — it takes a path — so the refusal comes
 * back as a question with a button on it.
 */

export function ReposView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const [root, setRoot] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** Set when the path is a folder that could become a repository. */
  const [offerInit, setOfferInit] = useState<string | null>(null);

  async function addRepo(initialise = false): Promise<void> {
    if (!root.trim()) return;
    setProblem(null);

    try {
      await api.add(root.trim(), undefined, initialise);
      setRoot('');
      setOfferInit(null);
      reload();
    } catch (err) {
      if (err instanceof NeedsRepository) {
        setProblem(err.message);
        // The refusal becomes a question the owner can answer with one click.
        setOfferInit(err.canInitialise ? root.trim() : null);
        return;
      }
      setOfferInit(null);
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * Said out loud, never swallowed.
   *
   * This button did nothing at all until recently — every no-body DELETE came
   * back 400 — and the failure went into an unhandled rejection where only the
   * console could see it. A refusal the owner cannot read is the same as no
   * response.
   */
  async function remove(id: string): Promise<void> {
    setProblem(null);
    try {
      await api.remove(id);
      reload();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;

  /** How much has happened in each folder, so the list says something. */
  const sessionsFor = (repoId: string): number =>
    (data?.workflows ?? []).filter((w) => w.repoId === repoId).length;

  return (
    <>
      <form className="link-add" onSubmit={(e) => { e.preventDefault(); void addRepo(); }}>
        <input className="clp-input" type="text" value={root} aria-label="Repository path"
          placeholder="A folder on this machine — C:\Users\you\Dev\thing"
          onChange={(e) => { setRoot(e.target.value); setOfferInit(null); }}
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!root.trim()}>
          Register
        </button>
      </form>

      {problem && <p className="clp-field__error">{problem}</p>}
      {offerInit && (
        <p className="repo-offer">
          <button
            type="button" className="clp-btn clp-btn--secondary clp-btn--sm"
            onClick={() => void addRepo(true)}
          >
            Make it a repository and register it
          </button>
          <span className="muted"> — runs `git init` in that folder, nothing else.</span>
        </p>
      )}

      {data && data.repos.length === 0 && (
        <Empty title="No repositories yet">
          Point me at a folder and I can put a crew on it — an evaluator decides
          who is needed, a planner splits the work when there is enough of it to
          split, coders write and a tester runs it. Nothing outside a registered
          folder is ever touched.
        </Empty>
      )}

      {data?.repos.map((repo) => {
        const count = sessionsFor(repo.id);
        return (
          <section className="clp-card repo-row" key={repo.id}>
            <button type="button" className="repo-row__open" onClick={() => go('repos', repo.id)}>
              <span className="repo-row__name">{repo.name}</span>
              <span className="repo-row__root clp-num">{repo.root}</span>
            </button>
            <span className="repo-row__sessions clp-num">
              {count === 0 ? 'no sessions' : `${count} session${count === 1 ? '' : 's'}`}
            </span>
            <button
              type="button" className="link-remove" aria-label={`Remove ${repo.name}`}
              onClick={() => void remove(repo.id)}
            >
              ×
            </button>
          </section>
        );
      })}
    </>
  );
}
