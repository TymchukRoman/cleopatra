import { type ReactElement, type ReactNode } from 'react';
import { Icon } from '../design/icons.js';
import { IconAction } from '../ui/controls.js';
import { EFFORTS, portsOf, outgoing, boundInput, OVERLAY_KINDS, OVERLAY_KIND_LABEL, type Workflow, type Node, type Condition } from '@cleo/shared';
import { KIND_INFO, referencesFor } from './model.js';

/**
 * Parameters for one node (spec §9.3), as design-system fields.
 *
 * Every field is a control; nothing the node holds is rendered as markup. The
 * template picker lists only references that are valid for this node, so an
 * impossible reference is hard to type.
 */
export interface FieldProblem { field: string | null; message: string }

function Field({ label, field, problems, children, hint }: { label: string; field: string; problems: FieldProblem[]; children: ReactNode; hint?: string | undefined }): ReactElement {
  const problem = problems.find((p) => p.field === field)?.message;
  return (
    <label className="clp-field" data-invalid={problem ? 'true' : undefined}>
      <span className="clp-field__label">{label}</span>
      {children}
      {hint && !problem && <span className="clp-field__hint">{hint}</span>}
      {problem && <span className="clp-field__error">{problem}</span>}
    </label>
  );
}

/**
 * A repeat bound: a number, or a number input read when the run starts
 * (round 2). Only number inputs are offered; the validator refuses any other.
 */
function BoundField({ label, field, value, max, optional, numberInputs, problems, onChange }: {
  label: string; field: 'times' | 'forSeconds' | 'everySeconds'; value: number | string | undefined; max: number;
  optional?: boolean; numberInputs: string[]; problems: FieldProblem[]; onChange: (next: number | string | undefined) => void;
}): ReactElement {
  const input = boundInput(value);
  const mode = value === undefined ? '' : input ? `input:${input}` : 'number';
  return (
    <Field label={label} field={`params.${field}`} problems={problems} hint={optional ? 'Not set means as fast as the body runs.' : undefined}>
      <span className="wf-bound">
        <select className="clp-input" aria-label={`${label}: from`} value={mode}
                onChange={(e) => {
                  const v = e.target.value;
                  onChange(v === '' ? undefined : v === 'number' ? (typeof value === 'number' ? value : 1) : `{{ inputs.${v.slice('input:'.length)} }}`);
                }}>
          {optional && <option value="">Not set</option>}
          <option value="number">A number</option>
          {numberInputs.map((n) => <option key={n} value={`input:${n}`}>From the input {n}</option>)}
        </select>
        {typeof value === 'number' && (
          <input className="clp-input" type="number" min={1} max={max} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} />
        )}
      </span>
    </Field>
  );
}

/** `a = b` lines into a record; lines without `=` are dropped. */
function parsePairs(text: string): Record<string, string> {
  return Object.fromEntries(text.split('\n').filter((l) => l.includes('=')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  }));
}
function showPairs(record: Record<string, string>): string {
  return Object.entries(record).map(([k, v]) => `${k} = ${v}`).join('\n');
}

const CHECKS: Condition['check'][] = ['ok', 'failed', 'contains', 'lacks', 'above', 'below', 'changed', 'input'];

function ConditionFields({ value, field, nodesAvailable, inputs, problems, onChange }: {
  value: Condition; field: string; nodesAvailable: string[]; inputs: string[]; problems: FieldProblem[]; onChange: (c: Condition) => void;
}): ReactElement {
  const set = (patch: Record<string, unknown>): void => onChange({ ...value, ...patch } as Condition);
  const first = nodesAvailable[0] ?? '';
  return (
    <>
      <Field label="Check" field={`${field}.check`} problems={problems}>
        <select className="clp-input" value={value.check} aria-label="Check" onChange={(e) => {
          const next = e.target.value as Condition['check'];
          if (next === 'input') onChange({ check: 'input', name: inputs[0] ?? '' });
          else if (next === 'contains' || next === 'lacks') onChange({ check: next, node: first, phrase: '' });
          else if (next === 'above' || next === 'below') onChange({ check: next, node: first, value: 0 });
          else onChange({ check: next, node: first });
        }}>
          {CHECKS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      {'node' in value && (
        <Field label="Of node" field={`${field}.node`} problems={problems}>
          <select className="clp-input" value={value.node} aria-label="Of node" onChange={(e) => set({ node: e.target.value })}>
            <option value="">Choose…</option>
            {nodesAvailable.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      )}
      {'phrase' in value && (
        <Field label="Phrase" field={`${field}.phrase`} problems={problems}>
          <input className="clp-input" value={value.phrase} aria-label="Phrase" onChange={(e) => set({ phrase: e.target.value })} />
        </Field>
      )}
      {'value' in value && (
        <Field label="Value" field={`${field}.value`} problems={problems}>
          <input className="clp-input" type="number" value={value.value} aria-label="Value" onChange={(e) => set({ value: Number(e.target.value) })} />
        </Field>
      )}
      {value.check === 'input' && (
        <Field label="Input" field={`${field}.name`} problems={problems}>
          <select className="clp-input" value={value.name} aria-label="Input" onChange={(e) => set({ name: e.target.value })}>
            {inputs.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      )}
    </>
  );
}

export function NodePanel({ workflow, node, problems, endpoints, tools, workflows = [], onChange, onConnect, onDisconnect, onDelete, onRunUntil }: {
  workflow: Workflow;
  node: Node;
  problems: FieldProblem[];
  endpoints: string[];
  tools: string[];
  /** The workflows a call may run (round 2). */
  workflows?: string[];
  onChange: (next: Node) => void;
  onConnect: (port: string, to: string) => void;
  onDisconnect: (port: string, to: string) => void;
  onDelete: () => void;
  /** Run this node and what it needs, nothing after (round 2). */
  onRunUntil?: () => void;
}): ReactElement {
  const refs = referencesFor(workflow, node.id);
  const params = node.params as Record<string, unknown>;
  const setParam = (key: string, value: unknown): void => onChange({ ...node, params: { ...params, [key]: value } } as Node);
  // Start by kind: the schema lets its id be anything.
  const others = workflow.nodes.filter((n) => n.id !== node.id && n.kind !== 'start').map((n) => n.id);
  const inputs = workflow.inputs.map((i) => i.name);
  const numberInputs = workflow.inputs.filter((i) => i.kind === 'number').map((i) => i.name);
  const conditionNodes = workflow.nodes.map((n) => n.id).filter((id) => id !== node.id);

  const picker = (onPick: (ref: string) => void): ReactElement => (
    <select className="clp-input clp-input--sm wf-picker" aria-label="Insert a reference" value="" onChange={(e) => { if (e.target.value) onPick(`{{ ${e.target.value} }}`); }}>
      <option value="">Insert a reference…</option>
      {refs.map((r) => <option key={r} value={r}>{r}</option>)}
    </select>
  );
  const templateArea = (label: string, key: string, rows = 4, mono = true): ReactElement => (
    <Field label={label} field={`params.${key}`} problems={problems}>
      <textarea className={`clp-input${mono ? ' wf-mono' : ''}`} rows={rows} value={String(params[key] ?? '')} aria-label={label}
                onChange={(e) => setParam(key, e.target.value)} />
      {picker((ref) => setParam(key, `${String(params[key] ?? '')}${ref}`))}
    </Field>
  );

  return (
    <aside className="wf-panel" aria-label={`Settings for ${node.label}`}>
      <header className="wf-panel__head">
        <span className="clp-caps">{KIND_INFO[node.kind].label}</span>
        <p className="wf-panel__sentence">{KIND_INFO[node.kind].sentence}</p>
        {node.kind !== 'start' && (
          <p className="wf-panel__id">Later nodes read it as <code className="wf-mono">{`{{ nodes.${node.id}.output }}`}</code></p>
        )}
      </header>

      <Field label="Label" field="label" problems={problems}>
        <input className="clp-input" value={node.label} aria-label="Label" onChange={(e) => onChange({ ...node, label: e.target.value })} />
      </Field>

      {node.kind === 'start' && (
        <>
          <Field label="Runs" field="params.trigger.kind" problems={problems}>
            <select className="clp-input" value={node.params.trigger.kind} aria-label="Runs"
                    onChange={(e) => setParam('trigger', e.target.value === 'schedule' ? { kind: 'schedule', expression: '0 9 * * 1' } : { kind: 'manual' })}>
              <option value="manual">When you run it</option>
              <option value="schedule">On a schedule</option>
            </select>
          </Field>
          {node.params.trigger.kind === 'schedule' && (
            <>
              <Field label="Schedule" field="params.trigger.expression" problems={problems} hint="Five-field cron, in your timezone. It appears on Jobs.">
                <input className="clp-input wf-mono" value={node.params.trigger.expression} aria-label="Schedule"
                       onChange={(e) => setParam('trigger', { ...node.params.trigger, expression: e.target.value })} />
              </Field>
              <Field label="The answer goes" field="params.trigger.deliver" problems={problems}>
                <select className="clp-input" value={node.params.trigger.deliver ?? 'notify'} aria-label="The answer goes"
                        onChange={(e) => setParam('trigger', { ...node.params.trigger, deliver: e.target.value })}>
                  <option value="notify">To a message</option><option value="artifact">Into the Library</option><option value="both">Both</option>
                </select>
              </Field>
            </>
          )}
        </>
      )}

      {node.kind === 'shell' && (
        <>
          <Field label="Language" field="params.language" problems={problems}>
            <select className="clp-input" value={node.params.language} aria-label="Language" onChange={(e) => setParam('language', e.target.value)}>
              <option value="powershell">PowerShell</option><option value="cmd">cmd</option>
            </select>
          </Field>
          {templateArea('Script', 'script', 8)}
          <Field label="Give up after (seconds)" field="params.timeoutSeconds" problems={problems}>
            <input className="clp-input" type="number" min={1} max={3600} value={node.params.timeoutSeconds} aria-label="Give up after (seconds)"
                   onChange={(e) => setParam('timeoutSeconds', Number(e.target.value))} />
          </Field>
          <Field label="Why it runs" field="params.why" problems={problems} hint="Shown on the approval card when the script is dangerous.">
            <input className="clp-input" value={node.params.why ?? ''} aria-label="Why it runs" onChange={(e) => setParam('why', e.target.value || undefined)} />
          </Field>
        </>
      )}

      {node.kind === 'script' && (
        <>
          <Field label="Language" field="params.language" problems={problems}>
            <select className="clp-input" value={node.params.language} aria-label="Language" onChange={(e) => setParam('language', e.target.value)}>
              <option value="python">Python</option><option value="node">Node</option>
            </select>
          </Field>
          <Field label="Code" field="params.code" problems={problems} hint="No network. Each file below is at /scratch/inputs/<name>.">
            <textarea className="clp-input wf-mono" rows={10} value={node.params.code} aria-label="Code" onChange={(e) => setParam('code', e.target.value)} />
          </Field>
          <Field label="Files it reads" field="params.files" problems={problems} hint="One per line: name = {{ reference }}">
            <textarea className="clp-input wf-mono" rows={3} aria-label="Files it reads" value={showPairs(node.params.files)}
                      onChange={(e) => setParam('files', parsePairs(e.target.value))} />
            {picker((ref) => setParam('files', { ...node.params.files, [`file${Object.keys(node.params.files).length + 1}`]: ref }))}
          </Field>
          <Field label="Produces" field="params.produces" problems={problems}>
            <select className="clp-input" value={node.params.produces} aria-label="Produces" onChange={(e) => setParam('produces', e.target.value)}>
              <option value="text">Text on stdout</option><option value="file">A file at /scratch/output/result</option>
            </select>
          </Field>
        </>
      )}

      {node.kind === 'tool' && (
        <>
          <Field label="Tool" field="params.tool" problems={problems}>
            <select className="clp-input" value={node.params.tool} aria-label="Tool" onChange={(e) => setParam('tool', e.target.value)}>
              <option value="">Choose…</option>
              {tools.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Values" field="params.values" problems={problems} hint="One per line: input = {{ reference }} or text">
            <textarea className="clp-input wf-mono" rows={3} aria-label="Values" value={showPairs(node.params.values)}
                      onChange={(e) => setParam('values', parsePairs(e.target.value))} />
          </Field>
        </>
      )}

      {node.kind === 'workflow' && (
        <>
          <Field label="Workflow to run" field="params.workflow" problems={problems} hint="Another of your workflows. Its result becomes this node output.">
            <select className="clp-input" value={node.params.workflow} aria-label="Workflow to run" onChange={(e) => setParam('workflow', e.target.value)}>
              <option value="">Choose…</option>
              {workflows.filter((w) => w !== workflow.name).map((w) => <option key={w} value={w}>{w}</option>)}
            </select>
          </Field>
          <Field label="Its inputs" field="params.args" problems={problems} hint="One per line: input = {{ reference }} or text">
            <textarea className="clp-input wf-mono" rows={3} aria-label="Its inputs" value={showPairs(node.params.args)}
                      onChange={(e) => setParam('args', parsePairs(e.target.value))} />
          </Field>
        </>
      )}

      {node.kind === 'prompt' && (
        <>
          <Field label="Profile" field="params.profile" problems={problems} hint="Host may act on this PC and never reads the web; web and sandbox read outside and their answer is untrusted.">
            <select className="clp-input" value={node.params.profile} aria-label="Profile" onChange={(e) => setParam('profile', e.target.value)}>
              <option value="host">host</option><option value="web">web</option><option value="sandbox">sandbox</option>
            </select>
          </Field>
          {templateArea('Prompt', 'prompt', 6, false)}
          <Field label="Effort ceiling" field="params.effort" problems={problems}>
            <select className="clp-input" value={node.params.effort ?? ''} aria-label="Effort ceiling" onChange={(e) => setParam('effort', e.target.value || undefined)}>
              <option value="">Let the router decide</option>
              {EFFORTS.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </Field>
        </>
      )}

      {node.kind === 'http' && (
        <>
          <Field label="Endpoint" field="params.endpoint" problems={problems} hint="Registered on the Tools screen. Writes are approved; the answer is untrusted.">
            <select className="clp-input" value={node.params.endpoint} aria-label="Endpoint" onChange={(e) => setParam('endpoint', e.target.value)}>
              <option value="">Choose…</option>
              {endpoints.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          {templateArea('Path after the address', 'path', 1)}
          <Field label="Query" field="params.query" problems={problems} hint="One per line: name = value. References are encoded for you.">
            <textarea className="clp-input wf-mono" rows={2} aria-label="Query" key={JSON.stringify(node.params.query ?? {})}
                      defaultValue={Object.entries(node.params.query ?? {}).map(([k, v]) => `${k} = ${v}`).join('\n')}
                      onBlur={(e) => { const q = parsePairs(e.target.value); setParam('query', Object.keys(q).length > 0 ? q : undefined); }} />
          </Field>
          {templateArea('Body', 'body', 5)}
          <Field label="Keep the answer as" field="params.saveAs" problems={problems}>
            <select className="clp-input" value={node.params.saveAs} aria-label="Keep the answer as" onChange={(e) => setParam('saveAs', e.target.value)}>
              <option value="text">Text</option><option value="file">A file</option>
            </select>
          </Field>
        </>
      )}

      {node.kind === 'notify' && (
        <>
          {templateArea('Message', 'text', 4, false)}
          <Field label="Channel" field="params.channel" problems={problems}>
            <select className="clp-input" value={node.params.channel ?? ''} aria-label="Channel" onChange={(e) => setParam('channel', e.target.value || undefined)}>
              <option value="">Every channel</option><option value="telegram">Telegram</option><option value="discord">Discord</option>
            </select>
          </Field>
        </>
      )}

      {node.kind === 'overlay' && (
        <>
          <Field label="Overlay" field="params.overlay" problems={problems} hint="Its title. Made the first time this runs, then kept up to date; it stays on the Overlays screen.">
            <input className="clp-input" value={node.params.overlay} aria-label="Overlay" maxLength={80} onChange={(e) => setParam('overlay', e.target.value)} />
          </Field>
          <Field label="Kind" field="params.overlayKind" problems={problems} hint="Used when it is made. One that already exists keeps its own kind.">
            <select className="clp-input" value={node.params.overlayKind} aria-label="Overlay kind" onChange={(e) => setParam('overlayKind', e.target.value)}>
              {OVERLAY_KINDS.map((k) => <option key={k} value={k}>{OVERLAY_KIND_LABEL[k]}</option>)}
            </select>
          </Field>
          {templateArea('What it shows', 'text', 4)}
          <Field label="Each run" field="params.mode" problems={problems} hint='Numbers are "label: value", one per line; adding updates a row with the same label.'>
            <select className="clp-input" value={node.params.mode} aria-label="Each run" onChange={(e) => setParam('mode', e.target.value)}>
              <option value="replace">Replaces what it shows</option><option value="append">Adds to it</option>
            </select>
          </Field>
        </>
      )}

      {node.kind === 'artifact' && (
        <>
          {templateArea('File name', 'path', 1)}
          <Field label="Each run" field="params.mode" problems={problems} hint={`In the Library under workflows/${workflow.name}/; the page lists what it made.`}>
            <select className="clp-input" aria-label="Each run" value={node.params.mode ?? 'replace'} onChange={(e) => setParam('mode', e.target.value)}>
              <option value="new">Keeps a new file, named for the day and the time</option>
              <option value="replace">Replaces the file</option>
              <option value="append">Adds to the end of the file</option>
            </select>
          </Field>
          <Field label="Copy the file from" field="params.from" problems={problems} hint="A node that produced a file. Leave empty to write the content below.">
            <select className="clp-input" value={node.params.from ?? ''} aria-label="Copy the file from" onChange={(e) => setParam('from', e.target.value || undefined)}>
              <option value="">Write the content</option>
              {others.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          {node.params.from === undefined && templateArea('Content', 'content', 6, false)}
        </>
      )}

      {node.kind === 'extract' && (
        <>
          <Field label="Read from" field="params.from" problems={problems} hint="A node that runs before this one.">
            <select className="clp-input" value={node.params.from} aria-label="Read from" onChange={(e) => setParam('from', e.target.value)}>
              <option value="">Choose…</option>
              {others.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <Field label="How" field="params.how" problems={problems}>
            <select className="clp-input" aria-label="How" value={node.params.regex !== undefined ? 'regex' : 'json'}
                    onChange={(e) => onChange({ ...node, params: e.target.value === 'regex'
                      ? { ...node.params, json: undefined, each: undefined, regex: node.params.regex ?? '([0-9]+)', group: 1 }
                      : { ...node.params, regex: undefined, json: node.params.json ?? 'value', group: 0 } } as Node)}>
              <option value="json">A JSON path</option>
              <option value="regex">A pattern</option>
            </select>
          </Field>
          {node.params.regex === undefined ? (
            <>
              <Field label="JSON path" field="params.json" problems={problems} hint="Like items[0].name; a negative index counts from the end.">
                <input className="clp-input wf-mono" value={node.params.json ?? ''} aria-label="JSON path" onChange={(e) => setParam('json', e.target.value)} />
              </Field>
              <Field label="Each item as" field="params.each" problems={problems} hint="Optional, for a path that reads a list: one line per item, up to 50. {#} is its number, {name} a field, {.} the item.">
                <input className="clp-input wf-mono" value={node.params.each ?? ''} aria-label="Each item as" placeholder="{#}. {name}"
                       onChange={(e) => setParam('each', e.target.value === '' ? undefined : e.target.value)} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Pattern" field="params.regex" problems={problems} hint="A regular expression; one that runs too long is stopped.">
                <input className="clp-input wf-mono" value={node.params.regex} aria-label="Pattern" onChange={(e) => setParam('regex', e.target.value)} />
              </Field>
              <Field label="Group" field="params.group" problems={problems} hint="0 is the whole match; 1 is the first bracket.">
                <input className="clp-input" type="number" min={0} max={9} value={node.params.group} aria-label="Group" onChange={(e) => setParam('group', Number(e.target.value))} />
              </Field>
            </>
          )}
        </>
      )}

      {node.kind === 'wait' && (
        <Field label="Seconds" field="params.seconds" problems={problems}>
          <input className="clp-input" type="number" min={1} max={3600} value={node.params.seconds} aria-label="Seconds" onChange={(e) => setParam('seconds', Number(e.target.value))} />
        </Field>
      )}

      {node.kind === 'repeat' && (
        <>
          <Field label="Bound" field="params.bound" problems={problems}>
            <select className="clp-input" aria-label="Bound" value={node.params.times !== undefined ? 'times' : 'for'}
                    onChange={(e) => onChange({ ...node, params: e.target.value === 'times'
                      ? { ...node.params, times: 3, forSeconds: undefined }
                      : { ...node.params, times: undefined, forSeconds: 60 } } as Node)}>
              <option value="times">A number of times</option><option value="for">For a duration</option>
            </select>
          </Field>
          {node.params.times !== undefined && (
            <BoundField label="Times" field="times" value={node.params.times} max={1000} numberInputs={numberInputs} problems={problems} onChange={(v) => setParam('times', v)} />
          )}
          {node.params.forSeconds !== undefined && (
            <BoundField label="For (seconds)" field="forSeconds" value={node.params.forSeconds} max={86400} numberInputs={numberInputs} problems={problems} onChange={(v) => setParam('forSeconds', v)} />
          )}
          <BoundField label="Every (seconds)" field="everySeconds" value={node.params.everySeconds} max={3600} optional numberInputs={numberInputs} problems={problems} onChange={(v) => setParam('everySeconds', v)} />
          <Field label="Collect from" field="params.collect" problems={problems} hint="The body node whose output is kept per pass.">
            <select className="clp-input" value={node.params.collect ?? ''} aria-label="Collect from" onChange={(e) => setParam('collect', e.target.value || undefined)}>
              <option value="">The last node in the body</option>
              {others.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <Field label="Stop early when" field="params.until" problems={problems}>
            <select className="clp-input" aria-label="Stop early when" value={node.params.until ? 'yes' : 'no'}
                    onChange={(e) => setParam('until', e.target.value === 'yes' ? { check: 'contains', node: others[0] ?? '', phrase: '' } : undefined)}>
              <option value="no">Never</option><option value="yes">A condition holds</option>
            </select>
          </Field>
          {node.params.until && <ConditionFields value={node.params.until} field="params.until" nodesAvailable={others} inputs={inputs} problems={problems} onChange={(c) => setParam('until', c)} />}
        </>
      )}

      {node.kind === 'if' && (
        <ConditionFields value={node.params.when} field="params.when" nodesAvailable={conditionNodes} inputs={inputs} problems={problems} onChange={(c) => setParam('when', c)} />
      )}

      {'onError' in node.params && (
        <Field label="If it fails" field="params.onError" problems={problems}>
          <select className="clp-input" value={String(params['onError'])} aria-label="If it fails" onChange={(e) => setParam('onError', e.target.value)}>
            <option value="stop">Stop the run</option><option value="continue">Carry on; conditions can test "failed"</option>
          </select>
        </Field>
      )}

      {'retries' in node.params && (
        <>
          <Field label="Try again" field="params.retries" problems={problems} hint="After an ordinary failure; never after an approval is asked for.">
            <select className="clp-input" aria-label="Try again" value={String(params['retries'] ?? 0)} onChange={(e) => setParam('retries', Number(e.target.value))}>
              <option value="0">No</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{`Up to ${n} more ${n === 1 ? 'time' : 'times'}`}</option>)}
            </select>
          </Field>
          <Field label="Wait between tries (seconds)" field="params.retryDelaySeconds" problems={problems}>
            <input className="clp-input" type="number" min={0} max={600} value={Number(params['retryDelaySeconds'] ?? 10)} aria-label="Wait between tries (seconds)"
                   disabled={Number(params['retries'] ?? 0) === 0} onChange={(e) => setParam('retryDelaySeconds', Number(e.target.value))} />
          </Field>
        </>
      )}

      <fieldset className="wf-panel__then">
        <legend className="clp-field__label">Then</legend>
        {portsOf(node.kind).map((port) => (
          <div key={port} className="wf-then">
            <span className="wf-then__port">{port}</span>
            <ul className="wf-then__list">
              {outgoing(workflow, node.id).filter((e) => e.port === port).map((e) => (
                <li key={e.to}>
                  <span className="wf-then__to clp-num">{e.to}</span>
                  <IconAction label={`Disconnect ${port} from ${e.to}`} icon={Icon.close({ size: 13 })} onSelect={() => onDisconnect(port, e.to)} />
                </li>
              ))}
            </ul>
            <select className="clp-input clp-input--sm" aria-label={`Connect ${port} to`} value="" onChange={(e) => { if (e.target.value) onConnect(port, e.target.value); }}>
              <option value="">Connect to…</option>
              {others.filter((id) => !outgoing(workflow, node.id).some((e) => e.port === port && e.to === id)).map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </div>
        ))}
      </fieldset>

      {node.kind !== 'start' && (
        <footer className="wf-panel__actions">
          {onRunUntil && (
            <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" title="Runs this node and what it needs, nothing after it. The result appears under Runs."
                    onClick={onRunUntil}>{Icon.run({ size: 13 })}<span>Run up to here</span></button>
          )}
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm wf-panel__delete" onClick={onDelete}>{Icon.trash({ size: 13 })}<span>Delete node</span></button>
        </footer>
      )}
    </aside>
  );
}
