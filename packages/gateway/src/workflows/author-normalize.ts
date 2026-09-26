import type { Workflow } from '@cleo/shared';

/**
 * What the author mends before a draft is checked, and the change list it
 * shows (workflow author spec §1, §3).
 *
 * A model's mistakes that have exactly one right answer are mended here
 * rather than sent back: measured, qwen3 wrote `fetch-charts` for ids, which
 * the schema refuses, and every reference to them too. Sending that back
 * costs a minute a round on the local model and teaches it nothing. What
 * needs a judgement (a node that is not there, outside content reaching a
 * script) is left for the check, which says so in a sentence.
 */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

const NODE_ID = /^[a-z][a-z0-9_]{0,39}$/;
const COLUMN = 260;
const ROW = 140;

function slugId(raw: string): string {
  let s = raw.trim().toLowerCase().replace(/[\s\-.]+/g, '_').replace(/[^a-z0-9_]/g, '').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!/^[a-z]/.test(s)) s = `n${s}`;
  return s.slice(0, 40);
}

function slugName(raw: string): string {
  let s = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!/^[a-z]/.test(s)) s = `wf-${s}`.replace(/-+$/, '');
  s = s.slice(0, 40).replace(/-+$/, '');
  return s.length >= 2 ? s : 'new-workflow';
}

function labelFrom(id: string): string {
  const words = id.replace(/_/g, ' ').trim();
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 60) || 'Step';
}

/** Every string inside params, with `{{ nodes.<old>.` rewritten to the new id. */
function rewriteTemplates(value: unknown, ids: Map<string, string>): unknown {
  if (typeof value === 'string') {
    return value.replace(/(\{\{\s*nodes\.)([^.\s}]+)(\.)/g, (whole, head: string, id: string, dot: string) => {
      const next = ids.get(id);
      return next === undefined ? whole : `${head}${next}${dot}`;
    });
  }
  if (Array.isArray(value)) return value.map((v) => rewriteTemplates(v, ids));
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewriteTemplates(v, ids)]));
  return value;
}

function mapRef(value: unknown, ids: Map<string, string>): unknown {
  return typeof value === 'string' ? ids.get(value) ?? value : value;
}

function placed(n: Json): boolean {
  const p = n['position'];
  return isObject(p) && typeof p['x'] === 'number' && typeof p['y'] === 'number' && Number.isFinite(p['x']) && Number.isFinite(p['y']);
}

/** New nodes by depth, below everything already placed, so nothing the owner arranged moves. */
function placeNew(nodes: Json[], edges: Json[], kept: Json[]): void {
  const depth = depths(nodes, edges);
  let y = Math.max(...kept.map((n) => (n['position'] as { y: number }).y));
  for (const n of nodes) {
    if (placed(n)) continue;
    y += ROW;
    n['position'] = { x: Math.min(depth.get(String(n['id'])) ?? 0, nodes.length) * COLUMN, y };
  }
}

function hasPlaces(nodes: Json[]): boolean {
  const spots = new Set<string>();
  for (const n of nodes) {
    const p = n['position'];
    if (!isObject(p) || typeof p['x'] !== 'number' || typeof p['y'] !== 'number' || !Number.isFinite(p['x']) || !Number.isFinite(p['y'])) return false;
    spots.add(`${p['x']},${p['y']}`);
  }
  return spots.size === nodes.length;
}

/** How far each node is from the first, by the longest way. */
function depths(nodes: Json[], edges: Json[]): Map<string, number> {
  const ids = nodes.map((n) => String(n['id']));
  const depth = new Map<string, number>(ids.map((id) => [id, 0]));
  for (let pass = 0; pass < ids.length; pass++) {
    let moved = false;
    for (const e of edges) {
      const from = depth.get(String(e['from'])); const to = depth.get(String(e['to']));
      if (from === undefined || to === undefined || to >= from + 1) continue;
      depth.set(String(e['to']), from + 1); moved = true;
    }
    if (!moved) break;
  }
  return depth;
}

/** Left to right by the longest way from the first node; the rest of a column stacks down. */
function layOut(nodes: Json[], edges: Json[]): void {
  const depth = depths(nodes, edges);
  const rows = new Map<number, number>();
  for (const n of nodes) {
    const d = Math.min(depth.get(String(n['id'])) ?? 0, nodes.length);
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    n['position'] = { x: d * COLUMN, y: row * ROW };
  }
}

/**
 * A draft with its trivial mistakes mended: node ids and the name made valid
 * (every reference to an id rewritten with it), missing labels given, a
 * leading slash off an http path, edges given their port, and nodes laid out
 * when the model placed them all in one spot or not at all. Anything that
 * is not shaped like a workflow is returned as it came, for the check to name.
 */
export function normalizeDraft(raw: unknown, opts: { name?: string; positions?: ReadonlyMap<string, { x: number; y: number }> } = {}): unknown {
  if (!isObject(raw) || !Array.isArray(raw['nodes'])) return raw;
  const out: Json = { ...raw };
  if (opts.name !== undefined) out['name'] = opts.name;
  else if (typeof out['name'] === 'string') out['name'] = slugName(out['name']);

  const nodes = (raw['nodes'] as unknown[]).filter(isObject).map((n) => ({ ...n }));
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  for (const n of nodes) {
    const original = typeof n['id'] === 'string' ? n['id'] : '';
    let id = NODE_ID.test(original) ? original : slugId(original || String(n['kind'] ?? 'step'));
    const stem = id;
    for (let i = 2; taken.has(id); i++) id = `${stem.slice(0, 40 - String(i).length - 1)}_${i}`;
    taken.add(id);
    if (original && !ids.has(original)) ids.set(original, id);
    n['id'] = id;
  }

  const edges = (Array.isArray(raw['edges']) ? raw['edges'] as unknown[] : []).filter(isObject).map((e) => ({
    ...e, from: mapRef(e['from'], ids), port: typeof e['port'] === 'string' ? e['port'] : 'out', to: mapRef(e['to'], ids),
  }));

  for (const n of nodes) {
    if (typeof n['label'] !== 'string' || n['label'].trim() === '') n['label'] = labelFrom(String(n['id']));
    if (!isObject(n['params'])) continue;
    const params = rewriteTemplates(n['params'], ids) as Json;
    if ('from' in params) params['from'] = mapRef(params['from'], ids);
    if ('collect' in params) params['collect'] = mapRef(params['collect'], ids);
    for (const key of ['when', 'until'] as const) {
      const c = params[key];
      if (isObject(c) && 'node' in c) params[key] = { ...c, node: mapRef(c['node'], ids) };
    }
    if (n['kind'] === 'http' && typeof params['path'] === 'string') params['path'] = params['path'].replace(/^\/+/, '');
    n['params'] = params;
  }

  if (typeof out['result'] === 'string') out['result'] = rewriteTemplates(out['result'], ids);
  // A change keeps where the owner put the nodes it did not move (review,
  // 2026-09-26): one node without a place used to lay out the whole canvas.
  if (opts.positions) {
    for (const n of nodes) {
      const was = opts.positions.get(String(n['id']));
      if (was && !placed(n)) n['position'] = { ...was };
    }
  }
  if (!hasPlaces(nodes)) {
    const kept = nodes.filter(placed);
    if (opts.positions && kept.length > 0 && hasPlaces(kept)) placeNew(nodes, edges, kept);
    else layOut(nodes, edges);
  }
  out['nodes'] = nodes;
  out['edges'] = edges;
  return out;
}

/** The lines of a "What changed" list: what differs between two saves, never what a model says it did. */
export function describeChanges(before: Workflow, after: Workflow, triggerText: (w: Workflow) => string): string[] {
  const lines: string[] = [];
  if (before.description !== after.description) lines.push(`Description: "${after.description}"`);
  const was = triggerText(before); const now = triggerText(after);
  if (was !== now) lines.push(`Runs ${now}, not ${was}.`);

  const inputsBefore = new Map(before.inputs.map((i) => [i.name, i]));
  const inputsAfter = new Map(after.inputs.map((i) => [i.name, i]));
  for (const [name, input] of inputsAfter) {
    const old = inputsBefore.get(name);
    if (!old) lines.push(`Added the input "${input.label}".`);
    else if (JSON.stringify(old) !== JSON.stringify(input)) lines.push(`Changed the input "${input.label}".`);
  }
  for (const [name, input] of inputsBefore) if (!inputsAfter.has(name)) lines.push(`Removed the input "${input.label}".`);

  const nodesBefore = new Map(before.nodes.map((n) => [n.id, n]));
  const nodesAfter = new Map(after.nodes.map((n) => [n.id, n]));
  for (const node of after.nodes) {
    const old = nodesBefore.get(node.id);
    if (!old) { lines.push(`Added "${node.label}" (${node.kind}).`); continue; }
    if (old.label !== node.label) lines.push(`Renamed "${old.label}" to "${node.label}".`);
    if (node.kind === 'start') continue;   // its trigger is the "Runs" line
    if (old.kind !== node.kind) { lines.push(`Changed "${node.label}" into ${node.kind}.`); continue; }
    const a = old.params as Json; const b = node.params as Json;
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    if (keys.length > 0) lines.push(`Changed "${node.label}": ${keys.join(', ')}.`);
  }
  for (const node of before.nodes) if (!nodesAfter.has(node.id)) lines.push(`Removed "${node.label}".`);

  // Wiring between nodes that are in both; an added or removed node's edges go with it.
  const kept = (id: string): boolean => nodesBefore.has(id) && nodesAfter.has(id);
  const key = (e: { from: string; port: string; to: string }): string => `${e.from}|${e.port}|${e.to}`;
  const edgesBefore = new Set(before.edges.filter((e) => kept(e.from) && kept(e.to)).map(key));
  const edgesAfter = new Set(after.edges.filter((e) => kept(e.from) && kept(e.to)).map(key));
  const label = (id: string): string => nodesAfter.get(id)?.label ?? id;
  for (const e of after.edges) if (kept(e.from) && kept(e.to) && !edgesBefore.has(key(e))) lines.push(`Connected "${label(e.from)}" to "${label(e.to)}".`);
  for (const e of before.edges) if (kept(e.from) && kept(e.to) && !edgesAfter.has(key(e))) lines.push(`Disconnected "${label(e.from)}" from "${label(e.to)}".`);

  if (before.limits.wallClockMinutes !== after.limits.wallClockMinutes) lines.push(`Wall clock: ${after.limits.wallClockMinutes} minutes, not ${before.limits.wallClockMinutes}.`);
  if (before.limits.concurrency !== after.limits.concurrency) lines.push(`Nodes at once: ${after.limits.concurrency}, not ${before.limits.concurrency}.`);
  if ((before.result ?? '') !== (after.result ?? '')) lines.push(after.result ? `It now hands back: ${after.result}` : 'It hands back its last output again.');
  return lines;
}
