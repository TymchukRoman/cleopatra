import vm from 'node:vm';
import { parseJsonPath, readJsonPath, renderEach, MAX_EACH_ITEMS } from '@cleo/shared';

/**
 * The extract node (round 2): one value out of an earlier output, with
 * nothing run on the host, in a container or by a model.
 *
 * A pattern is the owner's, but the text it runs over may be an http answer
 * of 200 KB, and a pattern such as `(a+)+$` backtracks for longer than the
 * universe on the wrong input. The gateway has one thread; a regex that never
 * returns would freeze every screen, channel and schedule with it. So the
 * match runs under a `vm` timeout, which V8 honours inside the regex engine.
 */
export const PATTERN_BUDGET_MS = 250;

export type ExtractOutcome = { ok: true; value: string } | { ok: false; error: string };

export interface ExtractParams { json?: string | undefined; regex?: string | undefined; group: number; each?: string | undefined }

export function extractValue(source: string, from: string, params: ExtractParams): ExtractOutcome {
  if (params.json !== undefined) {
    const path = parseJsonPath(params.json);
    if (!path) return { ok: false, error: `"${params.json}" is not a JSON path.` };
    let parsed: unknown;
    try { parsed = JSON.parse(source); } catch { return { ok: false, error: `The output of "${from}" is not JSON.` }; }
    const value = readJsonPath(parsed, path);
    if (value === undefined) return { ok: false, error: `Found nothing at "${params.json}" in the output of "${from}".` };
    if (params.each !== undefined) {
      if (!Array.isArray(value)) return { ok: false, error: `What is at "${params.json}" in the output of "${from}" is not a list, so there is nothing to go through.` };
      const pattern = params.each;
      return { ok: true, value: value.slice(0, MAX_EACH_ITEMS).map((item, i) => renderEach(pattern, item, i)).join('\n') };
    }
    return { ok: true, value: typeof value === 'string' ? value : JSON.stringify(value) };
  }

  if (params.regex !== undefined) {
    let pattern: RegExp;
    try { pattern = new RegExp(params.regex, 'm'); } catch { return { ok: false, error: `"${params.regex}" is not a pattern.` }; }
    let match: RegExpExecArray | null;
    try {
      match = vm.runInNewContext('pattern.exec(text)', { pattern, text: source }, { timeout: PATTERN_BUDGET_MS }) as RegExpExecArray | null;
    } catch {
      return { ok: false, error: `The pattern took too long on the output of "${from}", so it was stopped. Make it simpler.` };
    }
    if (!match) return { ok: false, error: `Nothing in the output of "${from}" matched the pattern.` };
    if (params.group >= match.length) return { ok: false, error: `The pattern has no group ${params.group}.` };
    return { ok: true, value: match[params.group] ?? '' };
  }

  return { ok: false, error: 'An extract needs a JSON path or a pattern.' };
}
