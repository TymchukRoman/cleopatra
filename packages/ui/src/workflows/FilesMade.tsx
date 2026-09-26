import type { ReactElement } from 'react';
import type { Artifact } from '../api.js';
import { when } from '../views/shared.js';

/**
 * The files a workflow saved to the Library, on its page (owner report,
 * round 3): newest first, each opened on this PC the way the Library opens
 * it, and the Library a click away for the rest of what she keeps.
 */
function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FilesMade({ files, onOpen }: { files: Artifact[]; onOpen: (file: Artifact) => void }): ReactElement {
  if (files.length === 0) return <p className="wf-files__none">Nothing saved yet. Each run of its Library node adds here.</p>;
  return (
    <div className="wf-files">
      <ul className="wf-files__list" aria-label="Files it saved">
        {files.map((f) => (
          <li key={f.path} className="wf-files__item">
            <button type="button" className="wf-files__open" aria-label={`Open ${f.name}`} title="Opens on this PC" onClick={() => onOpen(f)}>
              <span className="wf-files__name">{f.name}</span>
              <span className="wf-files__meta">{size(f.bytes)} · {when(f.modifiedAt)}{f.describes ? ` · ${f.describes}` : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      <a className="wf-files__all" href="#/library">All of it in the Library</a>
    </div>
  );
}
