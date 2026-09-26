import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { RunView, NodeResultView } from '../api.js';
import { Icon } from '../design/icons.js';
import { IconAction, Meta } from '../ui/controls.js';
import { when } from '../views/shared.js';

/**
 * The runs of a workflow, in the right-hand panel (owner report, round 3).
 *
 * They opened under the canvas, a wide strip that took height from the graph
 * and pushed the results below the fold. They sit where a node's settings
 * sit now: the runs listed newest first, the one chosen under them node by
 * node, and the node selected on the canvas marked in it.
 */

const seconds = (from: string, to: string | null): string | null => {
  if (!to) return null;
  const s = (Date.parse(to) - Date.parse(from)) / 1000;
  return Number.isFinite(s) && s >= 0 ? `${s < 10 ? s.toFixed(1) : Math.round(s)}s` : null;
};

const tone = (status: RunView['status']): 'ok' | 'warn' | 'danger' | undefined =>
  status === 'done' ? 'ok' : status === 'running' ? undefined : status === 'awaiting-approval' ? 'warn' : 'danger';

/** Node results for one run (spec §9.4). Output is text in a <pre>; never markup. */
function Result({ id, r, runId, focused, onOutput, onRetryFrom }: {
  id: string; r: NodeResultView; runId: string; focused: boolean;
  onOutput: (runId: string, node: string) => Promise<string>;
  /** Present when the run has finished and can be run again from a node. */
  onRetryFrom?: (() => void) | undefined;
}): ReactElement {
  const [full, setFull] = useState<string | null>(null);
  const took = seconds(r.startedAt, r.endedAt);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focused) box.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, [focused]);
  return (
    <div ref={box} className={`wf-result${focused ? ' is-focused' : ''}`} data-node={id}>
      <div className="wf-result__head">
        <span className="wf-result__id clp-num">{id}</span>
        <Meta tone={r.skipped ? 'quiet' : r.ok ? 'ok' : 'danger'}>{r.skipped ? 'skipped' : r.ok ? 'done' : 'failed'}</Meta>
        {!r.skipped && took && <Meta tone="quiet" num>{took}</Meta>}
        {r.exitCode !== null && <Meta tone="quiet" num>exit {r.exitCode}</Meta>}
        {r.untrusted && <Meta tone="warn" title="This came from outside; Cleo never lets it reach a script on this PC.">untrusted</Meta>}
        {r.count !== undefined && <Meta tone="quiet" num>{r.count} passes</Meta>}
        {r.attempts !== undefined && <Meta tone="quiet" num>{r.attempts} tries</Meta>}
      </div>
      {r.error && <p className="clp-field__error">{r.error}</p>}
      {(full ?? r.output) && <pre className="wf-result__output">{full ?? r.output}</pre>}
      {r.file && <span className="clp-field__hint">file: {r.file}</span>}
      {((r.output.length >= 8_192 && full === null) || (onRetryFrom && id !== 'start')) && (
        <div className="wf-result__acts">
          {r.output.length >= 8_192 && full === null && (
            <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => void onOutput(runId, id).then(setFull)}>Show all</button>
          )}
          {onRetryFrom && id !== 'start' && (
            <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" title="Keep every earlier result; run this node and everything after it again."
                    onClick={onRetryFrom}>Retry from here</button>
          )}
        </div>
      )}
    </div>
  );
}

export function RunsDrawer({ runs, selected, onSelect, onStop, onOutput, onRetryFrom, onClose, focus = null }: {
  runs: RunView[];
  selected: RunView | null;
  onSelect: (id: string) => void;
  onStop: (id: string) => void;
  onOutput: (runId: string, node: string) => Promise<string>;
  /** Again from a node of a finished run (round 2). */
  onRetryFrom?: (runId: string, node: string) => void;
  onClose?: () => void;
  /** The node selected on the canvas, whose result is marked. */
  focus?: string | null;
}): ReactElement {
  const finished = selected !== null && selected.status !== 'running' && selected.status !== 'awaiting-approval';
  return (
    <aside className="wf-panel wf-runs" aria-label="Runs">
      <header className="wf-panel__bar">
        <h3 className="wf-panel__title">Runs</h3>
        {onClose && <IconAction label="Close runs" icon={Icon.close({ size: 15 })} onSelect={onClose} below />}
      </header>
      {runs.length === 0 && <p className="clp-field__hint">It has not run yet.</p>}
      {runs.length > 0 && (
        <ol className="wf-runs__list" aria-label="Every run, newest first">
          {runs.map((run) => (
            <li key={run.id}>
              <button type="button" className={`wf-runs__run${selected?.id === run.id ? ' is-on' : ''}`}
                      aria-current={selected?.id === run.id ? 'true' : undefined} onClick={() => onSelect(run.id)}>
                <span className={`wf-runs__dot wf-runs__dot--${run.status}`} aria-hidden="true" />
                <span className="wf-runs__when">{when(run.startedAt)}</span>
                <span className="wf-runs__status">{run.status}</span>
                <span className="wf-runs__took clp-num">{seconds(run.startedAt, run.endedAt) ?? ''}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {selected && (
        <section className="wf-runs__detail" aria-label="The run chosen">
          <div className="wf-runs__head">
            <Meta tone={tone(selected.status)}>{selected.status}</Meta>
            {selected.trigger !== 'ui' && <Meta tone="quiet">from {selected.trigger}</Meta>}
            {selected.plan?.stopAfter && <Meta tone="quiet">ran up to {selected.plan.stopAfter}</Meta>}
            {selected.plan?.from && <Meta tone="quiet">again from {selected.plan.from}</Meta>}
            {selected.status === 'running' && (
              <button type="button" className="clp-btn clp-btn--danger clp-btn--sm wf-runs__stop" onClick={() => onStop(selected.id)}>Stop</button>
            )}
          </div>
          {selected.error && <p className="clp-field__error">{selected.error}</p>}
          {selected.status === 'awaiting-approval' && (
            <a className="clp-btn clp-btn--secondary clp-btn--sm wf-runs__approval" href="#/approvals">
              Waiting for your approval on {selected.awaitingNode}: decide it on Approvals
            </a>
          )}
          {Object.entries(selected.nodes).map(([id, r]) => (
            <Result key={id} id={id} r={r} runId={selected.id} focused={focus === id} onOutput={onOutput}
                    onRetryFrom={finished && onRetryFrom && !r.skipped ? () => onRetryFrom(selected.id, id) : undefined} />
          ))}
        </section>
      )}
    </aside>
  );
}
