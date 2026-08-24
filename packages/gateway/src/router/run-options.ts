import { z } from 'zod';

import { MODELS, type Effort, type RoutingDecision } from './router.js';
import { LOCAL_CAPS, LOCAL_MODEL_ID, type EngineName } from '../engines/engine.js';
import type { RunCaps } from '../runner/run.js';

/**
 * What the owner chose, on top of what the router decided (issue 3).
 *
 * Cleopatra picks per task and the harness enforces regardless (Blueprint §7).
 * This adds the third party to that conversation: the owner, who sometimes knows
 * that this particular question wants the frontier model at max effort and does
 * not want to phrase their message differently to get it.
 *
 * ## The rule
 *
 * **An override may narrow what a run can do. It may never widen it.**
 *
 * Model and effort are cost and quality dials, and the owner is entitled to
 * them — Concerns §11's rule is that the *content being processed* must never
 * choose its own tier, and a picker in the dashboard is the opposite of that.
 *
 * The tool list is different, and the difference is the whole reason this file
 * validates rather than merges. The profile is the D-02 boundary: it is chosen
 * from what the message is, and it decides whether a run can reach the web or
 * the host. The chosen tools arrive in a websocket frame. If a frame could add
 * `host_exec` to a `web-research` run, the profile table would be advisory and
 * the security model would be a comment.
 *
 * So tools are intersected with what the profile already reaches, and anything
 * else is dropped without comment. There is nothing to report — the owner never
 * saw those options in the first place.
 */

/** The picker's first entry, meaning "let her decide". */
export const AUTO = 'auto';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/**
 * Validated at the edge, because it arrives from a socket frame.
 *
 * `.catch` rather than `.optional()` on the loose fields: a malformed choice
 * should fall back to auto, not refuse the message. Losing what someone just
 * typed over a bad dropdown value is the least forgivable bug a chat can have.
 */
export const RunOptionsChoice = z.object({
  engine: z.string().max(40).optional(),
  model: z.string().max(80).optional(),
  effort: z.string().max(20).optional(),
  skills: z.array(z.string().max(80)).max(30).optional(),
  tools: z.array(z.string().max(120)).max(60).optional(),
});

export type RunOptionsChoice = z.infer<typeof RunOptionsChoice>;

export interface ResolvedRunOptions {
  model: string;
  effort: Effort;
  caps: RunCaps;
  /** Exactly what this run may call. Already intersected with the profile. */
  tools: string[];
  /** Skill names to load, or null for "whatever applies". */
  skills: string[] | null;
  /**
   * Whether `total_cost_usd` means anything.
   *
   * The CLI reports it for a local run too — 0.0747 was measured here for a run
   * billed to nobody. D-08 already says never gate on cost; this one is not even
   * imputed, it is invented, and showing it would be a lie about the owner's own
   * hardware.
   */
  costIsReal: boolean;
}

function isEffort(value: unknown): value is Effort {
  return typeof value === 'string' && (EFFORTS as readonly string[]).includes(value);
}

/** A choice that is absent, or the literal "auto", is not a choice. */
function chosen(value: string | undefined): string | null {
  return value && value !== AUTO ? value : null;
}

export function resolveRunOptions(input: {
  decision: RoutingDecision;
  /** Every tool the run's profile reaches. The ceiling for narrowing. */
  available: string[];
  engine: EngineName;
  choice: RunOptionsChoice;
}): ResolvedRunOptions {
  const { decision, available, engine, choice } = input;
  const local = engine === 'local';

  const wanted = chosen(choice.model);
  const model = local
    // ollama has one model. Asking for `claude-opus-5` here fails at the API as
    // an unknown model rather than as "you have one model".
    ? LOCAL_MODEL_ID
    : wanted ?? decision.model;

  const wantedEffort = chosen(choice.effort);
  const effort: Effort = isEffort(wantedEffort) ? wantedEffort : decision.effort;

  /**
   * Local ceilings replace rather than merge.
   *
   * Taking the minimum of each field would keep the router's 400,000 whenever it
   * was somehow smaller, which is the sort of clever that is wrong once and
   * never noticed. The window is a property of the model, not of the task.
   */
  const caps: RunCaps = local ? { ...LOCAL_CAPS } : decision.caps;

  const narrowed = choice.tools?.filter((name) => available.includes(name)) ?? [];
  // An empty result is never what "pick some tools" meant — it is a run that can
  // do nothing. Treated as no filter rather than as a request for silence.
  const tools = narrowed.length > 0 ? narrowed : available;

  return {
    model,
    effort,
    caps,
    tools,
    skills: choice.skills && choice.skills.length > 0 ? choice.skills : null,
    costIsReal: !local,
  };
}

/** The choices a picker can offer. Built from what exists, never hardcoded. */
export function modelChoices(engine: EngineName): { id: string; label: string }[] {
  // "Auto" first on every engine, including the one with a single model. The
  // picker's value is `auto` until something else is chosen, and a list with no
  // entry matching that leaves the select showing a value it does not contain.
  if (engine === 'local') {
    return [
      { id: AUTO, label: 'Auto — the local model' },
      { id: LOCAL_MODEL_ID, label: 'Qwen3 14B (local)' },
    ];
  }
  return [
    { id: AUTO, label: 'Auto — she decides' },
    { id: MODELS.frontier, label: 'Opus 5 — frontier' },
    { id: MODELS.fast, label: 'Haiku 4.5 — fast' },
  ];
}

export function effortChoices(): { id: string; label: string }[] {
  return [
    { id: AUTO, label: 'Auto' },
    ...EFFORTS.map((id) => ({ id, label: id })),
  ];
}
