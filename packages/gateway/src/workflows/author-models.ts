import type { LocalModel } from '../engines/local.js';
import type { Agent } from '../agent/agent.js';
import type { AuthorModel } from './author.js';

/**
 * The models that draft workflows (workflow author spec §7). Neither has a
 * tool: Claude runs on the `router` profile, whose tool list is empty and
 * which reads nothing untrusted; the local model is one request and one
 * answer, as the classifier is.
 */

/** Claude when signed in and the owner has not chosen local; the local model otherwise; null when neither is ready. */
export function chooseAuthorEngine(s: { mode: string; claudeReady: boolean; localReady: boolean }): 'claude' | 'local' | null {
  if (s.mode !== 'local' && s.claudeReady) return 'claude';
  return s.localReady ? 'local' : null;
}

/** Five minutes a round and room for a whole workflow; a thinking model wants both. */
const LOCAL_ROUND_MS = 5 * 60_000;
const LOCAL_DRAFT_TOKENS = 8_000;

export function localAuthorModel(local: Pick<LocalModel, 'complete'>): AuthorModel {
  return {
    engine: 'local',
    ask: ({ system, user, signal }) => local.complete({ system, user, maxTokens: LOCAL_DRAFT_TOKENS, timeoutMs: LOCAL_ROUND_MS, json: true, signal }),
  };
}

export function claudeAuthorModel(agent: Pick<Agent, 'turn' | 'stop'>, newTaskId: () => string): AuthorModel {
  return {
    engine: 'claude',
    async ask({ system, user, signal }) {
      const taskId = newTaskId();
      const onAbort = (): void => { agent.stop(taskId); };
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        const outcome = await agent.turn({
          prompt: `${system}\n\n---\n\n${user}`, source: 'workflow-author', sessionKey: `workflow-author:${taskId}`,
          jobProfile: 'workflow', taskId, profile: 'router', background: true,
        });
        if (!outcome.ok) throw new Error(outcome.error ?? 'Claude did not answer.');
        return outcome.text;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    },
  };
}
