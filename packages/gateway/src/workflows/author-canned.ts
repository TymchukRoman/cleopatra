import type { AuthorModel } from './author.js';

/**
 * A model that answers the same way every time, for the preview gateway and
 * the browser suites (CLEOPATRA_AUTHOR_CANNED=1): a draft appears in seconds,
 * nothing reaches a real model, and nothing leaves the machine. A new
 * workflow is the chart example; a change makes the schedule Mondays at 09:00.
 */
const CHART = 'https://rss.marketingtools.apple.com/api/v2/us/music/most-played/10/songs.json';

export function cannedAuthorModel(): AuthorModel {
  return {
    engine: 'local',
    async ask({ user }) {
      const marker = 'The workflow as it is now:\n';
      const at = user.indexOf(marker);
      if (at >= 0) {
        const end = user.indexOf('\n\nWhat the owner wants changed:', at);
        const current = JSON.parse(user.slice(at + marker.length, end)) as { nodes: { kind: string; params: Record<string, unknown> }[] };
        const nodes = current.nodes.map((n) => (n.kind === 'start' ? { ...n, params: { trigger: { kind: 'schedule', expression: '0 9 * * 1' } } } : n));
        return JSON.stringify({ workflow: { ...current, nodes }, assumptions: ['Mondays at 09:00'], endpoints: [] });
      }
      return JSON.stringify({
        workflow: {
          name: 'top-songs', description: 'The ten most played songs today, sent to me.', inputs: [],
          nodes: [
            { id: 'start', kind: 'start', label: 'Start', params: { trigger: { kind: 'schedule', expression: '0 9 * * *' } } },
            { id: 'fetch', kind: 'http', label: 'Ask the chart', params: { endpoint: 'apple-top-songs', saveAs: 'text' } },
            { id: 'lines', kind: 'extract', label: 'Top ten', params: { from: 'fetch', json: 'feed.results', each: '{#}. {name} — {artistName}' } },
            { id: 'send', kind: 'notify', label: 'Send it', params: { text: 'Top 10 today:\n{{ nodes.lines.output }}' } },
          ],
          edges: [{ from: 'start', to: 'fetch' }, { from: 'fetch', to: 'lines' }, { from: 'lines', to: 'send' }],
          result: '{{ nodes.lines.output }}',
        },
        assumptions: ['The US chart', 'Every day at 09:00', 'Sent to Telegram'],
        endpoints: [{ name: 'apple-top-songs', url: CHART, description: 'The ten most played songs in the US' }],
      });
    },
  };
}
