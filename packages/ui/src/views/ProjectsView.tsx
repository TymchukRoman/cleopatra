import { useState, type ReactElement } from 'react';
import { projects as api } from '../api.js';
import { Loading, Empty, Failed, useResource } from '../views.js';
import { go } from '../nav.js';
import { ProjectPage } from './ProjectPage.js';

/**
 * Projects — the workspace (issue 6).
 *
 * Everything in this product was a flat list: links here, chats there,
 * repositories somewhere else, and the owner holding the join in their head. A
 * project is that join made real — one page with the work, the repositories it
 * touches, the links it keeps reaching for, what is known about it, and the
 * conversations had about it.
 *
 * This file is the list; `ProjectPage.tsx` is one project. They are separate
 * files because they are separate views, each with its own single gold action.
 */

function ProjectList(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function create(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!name.trim()) return;
    setProblem(null);
    try {
      const { project } = await api.create(name.trim());
      setName('');
      reload();
      go('projects', project.id);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;

  return (
    <>
      <form className="link-add" onSubmit={(e) => void create(e)}>
        <input className="clp-input" type="text" value={name} aria-label="Project name"
          placeholder="What are you working on?"
          onChange={(e) => setName(e.target.value)}
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!name.trim()}>
          Start a project
        </button>
      </form>
      {problem && <p className="clp-field__error">{problem}</p>}

      {data && data.projects.length === 0 && (
        <Empty title="No projects yet">
          A project is a workspace around one piece of work — the repositories it
          touches, the links you keep reaching for, what I have learned about it,
          and every conversation we have had about it, in one place.
        </Empty>
      )}

      <div className="project-grid">
        {data?.projects.map((project) => (
          <button
            type="button" className="clp-card project-card" key={project.id}
            onClick={() => go('projects', project.id)}
          >
            <span className="project-card__name">{project.name}</span>
            {project.summary && <span className="project-card__summary">{project.summary}</span>}
            {/* Labelled and in the app's own format. A bare `8/24/2026` says
                neither what happened then nor which of the two dates it is. */}
            <span className="project-card__meta">
              touched{' '}
              <span className="clp-num">
                {new Date(project.updatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
              </span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

export function ProjectsView({ id }: { id: string | null }): ReactElement {
  return id ? <ProjectPage id={id} /> : <ProjectList />;
}
