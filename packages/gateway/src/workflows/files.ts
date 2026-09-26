import { join } from 'node:path';
import { WORKFLOW_NAME } from '@cleo/shared';
import { listArtifacts, type Artifact } from '../library/library.js';

/**
 * What a workflow saved to the Library, for its page (owner report, round 3):
 * its own folder, newest first, by the path the Library knows each file by,
 * so the page can open one the way the Library does.
 */
export function workflowFiles(workspace: string, name: string, limit = 200): Artifact[] {
  if (!WORKFLOW_NAME.test(name)) return [];
  const dir = join(workspace, 'workflows', name);
  // Only the workflow's folder: the other roots point where nothing is.
  return listArtifacts({ workspace: dir, toolRuns: join(dir, '.none') }, limit)
    .map((a) => ({ ...a, path: `workflows/${name}/${a.path}`, source: 'workspace' as const }));
}
