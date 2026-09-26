import { z } from 'zod';

/**
 * What a generated tool is (D-43).
 *
 * A **declarative spec plus sandboxed code**, and never generated markup. That is
 * the whole security decision, and it is worth stating why rather than leaving it
 * implied: model-authored HTML or JavaScript rendered inside the dashboard runs
 * against a page that holds a live session cookie and can reach every API route
 * including `/api/secrets` and the approvals endpoints. It would be self-inflicted
 * XSS with the highest-value target on the machine.
 *
 * So the model declares *what inputs the tool takes*, and Cleopatra renders them
 * with her own components. `file | text | number | select` covers the CSV example
 * that prompted it exactly, and everything else people actually build.
 *
 * The second half of D-43: a generated tool is registered as an MCP tool, so
 * Cleopatra can reach for it herself. That makes it a deterministic capability —
 * a model wrote it once, and no model is involved when it runs.
 */

/** Field names have to be safe as both an object key and a CLI-ish identifier. */
const FieldName = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'lowercase letters, digits and underscores');
const Label = z.string().min(1).max(80);

/**
 * Whether the owner may leave this field empty.
 *
 * Absent means required, and that default is deliberate: every tool saved before
 * this existed declared its inputs without it, and flipping the default would
 * silently loosen all of them.
 *
 * It exists because the alternative was unusable. Without it every declared
 * input was mandatory, so a four-field tool could not be run by filling in one —
 * reported as "validation never let me do anything", which is exactly what it
 * was. An optional field is not a nicety; it is the difference between a form
 * and a locked door.
 */
const Optional = z.boolean().optional();

export const ToolInput = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('file'),
    name: FieldName,
    label: Label,
    optional: Optional,
    /** An extension hint for the picker, e.g. ".csv". Never a MIME wildcard. */
    accept: z.string().max(40).optional(),
  }),
  z.object({ kind: z.literal('text'), name: FieldName, label: Label, optional: Optional }),
  z.object({ kind: z.literal('number'), name: FieldName, label: Label, optional: Optional }),
  z.object({
    kind: z.literal('select'),
    name: FieldName,
    label: Label,
    optional: Optional,
    options: z.array(z.string().min(1).max(40)).min(1).max(20),
  }),
]);

export type ToolInput = z.infer<typeof ToolInput>;

/** What the owner (or Cleopatra) supplied for one declared input. */
export type ToolValue = string | number | Buffer | null | undefined;

export interface ValueProblems {
  ok: boolean;
  /** Keyed by input name, so a form can put the message on the field. */
  fields: Record<string, string>;
}

/**
 * Is this field empty?
 *
 * An empty string counts, because that is what a browser sends for a text box
 * nobody typed in. Treating `""` as supplied is how a required field passes
 * validation and then fails inside the program instead — further from the owner,
 * and reported as a crash rather than a blank.
 */
function absent(value: ToolValue): boolean {
  if (value === undefined || value === null) return true;
  if (Buffer.isBuffer(value)) return value.length === 0;
  return typeof value === 'string' && value.trim() === '';
}

/**
 * Checks supplied values against what the tool declared.
 *
 * Returns **every** problem rather than the first. A form with four empty fields
 * has to light up four times; reporting one at a time turns filling it in into
 * four round trips, and the owner cannot see how much work is left.
 *
 * Shared by the run endpoint and the executor on purpose — two validators drift,
 * and the one that drifts is always the one the owner is actually behind.
 */
export function validateValues(
  spec: Pick<ToolSpec, 'inputs'>,
  values: Record<string, ToolValue>,
): ValueProblems {
  const fields: Record<string, string> = {};

  for (const declared of spec.inputs) {
    const value = values[declared.name];

    if (absent(value)) {
      if (!declared.optional) fields[declared.name] = `${declared.label} is needed.`;
      continue;
    }

    if (declared.kind === 'number' && Number.isNaN(Number(value))) {
      fields[declared.name] = `${declared.label} must be a number.`;
      continue;
    }

    if (declared.kind === 'select' && !declared.options.includes(String(value))) {
      fields[declared.name] =
        `${declared.label} must be one of: ${declared.options.join(', ')}.`;
    }
  }

  return { ok: Object.keys(fields).length === 0, fields };
}

/**
 * Names a generated tool may not take.
 *
 * Shadowing `host_exec` with generated code would be the neatest possible way
 * around the tier engine: the registry resolves by name, so a collision means the
 * generated one answers instead of the audited one.
 */
export const RESERVED_TOOL_NAMES = [
  'host_exec', 'launch_app', 'workspace_read', 'workspace_write', 'workspace_list',
  'notify_owner', 'fetch_page', 'web_search', 'sandbox_exec', 'remember', 'recall', 'remind_me',
  'workflow_schema', 'list_workflows', 'create_workflow', 'build_workflow', 'change_workflow', 'run_workflow', 'keep_link',
  'create_overlay', 'update_overlay', 'list_overlays', 'show_overlay',
] as const;

export const ToolSpec = z.object({
  name: z.string()
    .regex(/^[a-z][a-z0-9_]{2,39}$/, 'lowercase letters, digits and underscores, 3-40 characters')
    .refine((n) => !(RESERVED_TOOL_NAMES as readonly string[]).includes(n), {
      message: 'that name belongs to one of Cleopatra’s own tools',
    }),
  description: z.string().min(1).max(300),
  language: z.enum(['python', 'node']),
  inputs: z.array(ToolInput).max(8),
  /**
   * The program. Runs in `cleo-exec`: no network, non-root, read-only root
   * filesystem, one writable scratch volume that is destroyed with the run.
   */
  code: z.string().min(1).max(50_000),
  produces: z.enum(['file', 'text']),
});

export type ToolSpec = z.infer<typeof ToolSpec>;

/** A stored tool: the spec plus when it was made. */
export interface StoredTool extends ToolSpec {
  id: string;
  createdAt: string;
}

/**
 * The contract handed to the model.
 *
 * Kept beside the schema on purpose — a prompt that drifts from the schema it is
 * supposed to satisfy produces generations that fail validation for reasons
 * nobody can see.
 */
export function generationBrief(): string {
  return [
    'You write a small, deterministic tool. Answer with JSON only, matching:',
    '',
    '{',
    '  "name": "snake_case_name",',
    '  "description": "one line, under 300 chars",',
    '  "language": "python" | "node",',
    '  "inputs": [ {"kind":"file","name":"input","label":"CSV file","accept":".csv"} ],',
    '  "code": "the whole program",',
    '  "produces": "file" | "text"',
    '}',
    '',
    'Input kinds: file, text, number, select (select also needs "options": [...]).',
    '',
    'Any input may carry "optional": true. Declare a field optional whenever the',
    'tool has a sensible default without it — a required field the owner has',
    'nothing to put in makes the whole tool unrunnable. Only mark a field required',
    'when the program genuinely cannot proceed without it.',
    '',
    'How the code runs:',
    '  - In a container with NO network access. Never fetch anything.',
    '  - Use only the standard library. No pip, no npm.',
    '  - Each declared input is a file in /scratch/inputs/<name>; for text, number',
    '    and select that file holds the value as UTF-8.',
    '  - An optional input the owner left empty is an EMPTY file, never a missing',
    '    one. Read it, and fall back to your default when it is empty.',
    '  - Write your result to /scratch/output/result (one file), or print to',
    '    stdout when "produces" is "text".',
    '  - Exit non-zero with a message on stderr if the input is unusable.',
    '',
    'The tool must not call an AI model. It is a program, not a prompt.',
  ].join('\n');
}
