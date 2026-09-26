import type { NodeKind } from '@cleo/shared';
import { WORKFLOW_RULES } from './workflow-tools.js';

/**
 * What the author tells the model (workflow author spec §2).
 *
 * The whole JSON schema was 12,859 tokens: three minutes a round on the
 * local model, and it still invented an endpoint, a path and a field. This
 * is the same schema as one line per kind, the rules, and — the part that
 * stops the inventing — what actually exists here, plus a few public
 * addresses checked to answer JSON with no key and no redirect.
 */

/** One entry per kind; `Record<NodeKind, …>` makes a new kind a compile error here until it is described. */
const KINDS: Record<NodeKind, string> = {
  start: '{"kind":"start","params":{"trigger":{"kind":"manual"}}} — exactly one, id "start". To run on a schedule: {"trigger":{"kind":"schedule","expression":"<cron: minute hour day month weekday>"}}, e.g. "0 9 * * *" daily at 9, "0 9 * * 1" Mondays, "30 8 * * 1-5" weekdays.',
  shell: '{"kind":"shell","params":{"language":"powershell","script":"...","timeoutSeconds":60}} — runs on this PC (powershell or cmd). A script with | ; & or $( needs the owner\'s approval once when saved; prefer one command per line.',
  script: '{"kind":"script","params":{"language":"python","code":"...","files":{"name":"{{ nodes.x.output }}"}}} — python or node in a sandbox with no network; each file arrives at /scratch/inputs/<name>; what it prints is its output. Needs Docker.',
  tool: '{"kind":"tool","params":{"tool":"<a tool listed below>","values":{"<input>":"..."}}} — one of the owner\'s tools. Needs Docker.',
  prompt: '{"kind":"prompt","params":{"profile":"host","prompt":"..."}} — asks Cleo. profile "web" reads the internet (needs Docker; its answer is untrusted), "host" may act on this PC and must never read an untrusted value.',
  http: '{"kind":"http","params":{"endpoint":"<endpoint name>","path":"optional/continuation","query":{"key":"value"},"saveAs":"text","retries":2}} — calls an endpoint; the answer (JSON or text) is untrusted. The endpoint address is complete: leave "path" and "query" out unless they add to it (path never starts with /). saveAs is "text" or "file".',
  notify: '{"kind":"notify","params":{"text":"..."}} — a message to the owner (Telegram).',
  overlay: '{"kind":"overlay","params":{"overlay":"<panel title>","overlayKind":"metrics","text":"CPU: {{ nodes.x.number }} %","mode":"replace"}} — a panel over the owner\'s windows; kinds metrics (label: value lines), list, todo, note; mode append adds.',
  artifact: '{"kind":"artifact","params":{"path":"report.md","content":"{{ nodes.<id>.output }}","mode":"new"}} — saves to the owner\'s Library; mode "new" keeps a file per run named for the day and time, "replace" overwrites one, "append" adds a line per run.',
  extract: '{"kind":"extract","params":{"from":"<node id>","json":"items[0].name"}} — one value out of an earlier output; or {"regex":"Battery: ([0-9]+)","group":1}; or a list as lines: {"json":"feed.results","each":"{#}. {name} — {artistName}"} ({#} position, {.} item, {a.b} field, up to 50). Runs nothing.',
  workflow: '{"kind":"workflow","params":{"workflow":"<a workflow listed below>","args":{"<input>":"..."}}} — runs another workflow; its result is this output.',
  wait: '{"kind":"wait","params":{"seconds":60}} — pauses.',
  repeat: '{"kind":"repeat","params":{"times":5,"everySeconds":2,"collect":"<id of a node on its each port>"}} — ports "each" (the body) and "done"; {{ nodes.<repeat id>.outputs }} is what it collected.',
  if: '{"kind":"if","params":{"when":{"check":"contains","node":"<id>","phrase":"..."}}} — ports "true" and "false"; checks: ok, failed, contains, lacks (phrase), above, below ({"value":30}), changed (its output differs from the last run\'s; true on the first), input ({"name":"<input>"}).',
};

/** Public JSON with no key that answers without a redirect (http nodes never follow one), checked 2026-09-26. */
const PUBLIC_SOURCES = [
  'Apple Music charts: https://rss.marketingtools.apple.com/api/v2/us/music/most-played/10/songs.json (country code and count are in the address; also /albums.json) → feed.results[].name, .artistName',
  'Weather: https://api.open-meteo.com/v1/forecast with query latitude, longitude, current=temperature_2m,wind_speed_10m → current.temperature_2m',
  'Hacker News front page: https://hn.algolia.com/api/v1/search?tags=front_page → hits[].title, .url',
  'Crypto prices: https://api.coingecko.com/api/v3/simple/price with query ids=bitcoin, vs_currencies=usd → bitcoin.usd',
  'GitHub: https://api.github.com with path repos/<owner>/<repo>/releases/latest → tag_name',
];

export interface BriefContext {
  endpoints: { name: string; method: string; url: string; description: string }[];
  tools: { name: string; inputs: string[] }[];
  workflows: { name: string; description: string; inputs: string[] }[];
}

const list = (items: string[]): string => (items.length === 0 ? '  none yet' : items.map((s) => `  - ${s}`).join('\n'));

export function authorBrief(ctx: BriefContext, mode: 'create' | 'change'): string {
  return [
    mode === 'create'
      ? 'You write a workflow for Cleopatra, the owner\'s assistant on their Windows PC, from what the owner asks for.'
      : 'You change one of the owner\'s Cleopatra workflows. Change only what the owner asked for; keep every other node, id, label, param and edge exactly as it is.',
    '',
    'A workflow: {"name":"lower-kebab-name","description":"one sentence","inputs":[{"kind":"text","name":"x","label":"X","default":"..."}],"nodes":[...],"edges":[{"from":"<id>","port":"out","to":"<id>"}],"result":"{{ nodes.<id>.output }}"}',
    'A node: {"id":"lower_snake_id","kind":"...","label":"Short label","params":{...}}. Positions may be left out. Input kinds: text, number, select (with "options"), file.',
    '"result" says what the workflow hands back; set it when the last node is not the answer.',
    '',
    'Node kinds:',
    ...Object.values(KINDS).map((k) => `- ${k}`),
    '',
    'Rules:',
    WORKFLOW_RULES,
    '',
    'What exists here:',
    'Endpoints (for http nodes):',
    list(ctx.endpoints.map((e) => `${e.name}: ${e.method} ${e.url}${e.description ? ` — ${e.description}` : ''}`)),
    'Tools:',
    list(ctx.tools.map((t) => `${t.name} (${t.inputs.join(', ')})`)),
    'Workflows:',
    list(ctx.workflows.map((w) => `${w.name}: ${w.description}${w.inputs.length ? ` (inputs: ${w.inputs.join(', ')})` : ''}`)),
    '',
    'To read something from the internet, use an http node on an endpoint. Use a listed endpoint when one fits. If none does, propose a new one in "endpoints": GET only, a public address that needs no key and that you are sure exists. Public addresses known to work:',
    list(PUBLIC_SOURCES),
    'Never invent an address, a path or a JSON field you are not sure of.',
    '',
    'Where the owner did not say something (which country, what time, how many), choose a sensible default and write it in "assumptions".',
    '',
    'Answer with one JSON object and nothing else:',
    '{"workflow":{...},"assumptions":["each thing you decided that the owner did not say"],"endpoints":[{"name":"lower-kebab-name","url":"https://...","description":"what it returns"}]}',
  ].join('\n');
}

export function createRequest(prompt: string): string {
  return `The owner asks for:\n${prompt}`;
}

export function changeRequest(prompt: string, current: unknown): string {
  return `The workflow as it is now:\n${JSON.stringify(current)}\n\nWhat the owner wants changed:\n${prompt}`;
}

export function repairRequest(previous: unknown, problems: string[], carry: { endpoints?: { name: string; url: string }[]; assumptions?: string[] } = {}): string {
  // The model remembers nothing between rounds; what it settled is repeated.
  const endpoints = carry.endpoints ?? [];
  const assumptions = carry.assumptions ?? [];
  return [
    `Your workflow:\n${JSON.stringify(previous)}`,
    `It has these problems:\n${problems.map((p) => `- ${p}`).join('\n')}`,
    ...(endpoints.length ? [`The endpoints you proposed (keep them in "endpoints" while a node uses them):\n${endpoints.map((e) => `- ${e.name}: GET ${e.url}`).join('\n')}`] : []),
    ...(assumptions.length ? [`What you assumed (keep it in "assumptions"):\n${assumptions.map((a) => `- ${a}`).join('\n')}`] : []),
    'Fix every one and answer with the whole JSON object again, in the same shape.',
  ].join('\n\n');
}
