import { useState, type ReactElement } from 'react';
import type { RunView, NodeResultView } from '../api.js';
import { Meta } from '../ui/controls.js';
import { when } from '../views/shared.js';

/** Node results for one run (spec §9.4). Output is text in a <pre>; never markup. */
function Result({ id, r, runId, onOutput, onRetryFrom }: {
  id: string; r: NodeResultView; runId: string;
  onOutput: (runId: string, node: string) => Promise<string>;
  /** Present when the run has finished and can be run again from a node. */
  onRetryFrom?: (() => void) | undefined;
}): ReactElement {
  const [full, setFull] = useState<string | null>(null);
  const took = ((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000).toFixed(1);
  return (
    <div className="wf-result">
      <div>
        <div className="clp-num">{id}</div>
        <Meta tone={r.skipped ? 'quiet' : r.ok ? 'ok' : 'danger'}>{r.skipped ? 'skipped' : r.ok ? 'done' : 'failed'}</Meta>
        {!r.skipped && <Meta tone="quiet" num>{took}s</Meta>}
        {r.exitCode !== null && <Meta tone="quiet" num>exit {r.exitCode}</Meta>}
        {r.untrusted && <Meta tone="warn" title="This came from outside; Cleo never lets it reach a script on this PC.">untrusted</Meta>}
        {r.count !== undefined && <Meta tone="quiet" num>{r.count} passes</Meta>}
        {r.attempts !== undefined && <Meta tone="quiet" num>{r.attempts} tries</Meta>}
        {onRetryFrom && id !== 'start' && (
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" title="Keep every earlier result; run this node and everything after it again."
                  onClick={onRetryFrom}>Retry from here</button>
        )}
      </div>
      <div>
        {r.error && <p className="clp-field__error">{r.error}</p>}
        {(full ?? r.output) && <pre className="wf-result__output">{full ?? r.output}</pre>}
        {r.output.length >= 8_192 && full === null && (
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => void onOutput(runId, id).then(setFull)}>show all</button>
        )}
        {r.file && <span className="clp-field__hint">file: {r.file}</span>}
      </div>
    </div>
  );
}

export function RunsDrawer({ runs, selected, onSelect, onStop, onOutput, onRetryFrom }: {
  runs: RunView[];
  selected: RunView | null;
  onSelect: (id: string) => void;
  onStop: (id: string) => void;
  onOutput: (runId: string, node: string) => Promise<string>;
  /** Again from a node of a finished run (round 2). */
  onRetryFrom?: (runId: string, node: string) => void;
}): ReactElement {
  const finished = selected !== null && selected.status !== 'running' && selected.status !== 'awaiting-approval';
  return (
    <section className="wf-drawer" aria-label="Runs">
      <div className="wf-drawer__list">
        {runs.length === 0 && <p className="clp-field__hint">It has not run yet.</p>}
        {runs.map((run) => (
          <button key={run.id} type="button" className={`clp-btn clp-btn--ghost clp-btn--sm${selected?.id === run.id ? ' is-on' : ''}`} onClick={() => onSelect(run.id)}>
            {when(run.startedAt)} · {run.status}
          </button>
        ))}
      </div>
      {selected && (
        <div className="wf-drawer__run">
          <div className="wf-drawer__head">
            <Meta tone={selected.status === 'done' ? 'ok' : selected.status === 'running' ? undefined : selected.status === 'awaiting-approval' ? 'warn' : 'danger'}>
              {selected.status}
            </Meta>
            {selected.plan?.stopAfter && <Meta tone="quiet">ran up to {selected.plan.stopAfter}</Meta>}
            {selected.plan?.from && <Meta tone="quiet">again from {selected.plan.from}</Meta>}
            {selected.error && <span className="clp-field__error">{selected.error}</span>}
            {selected.status === 'running' && (
              <button type="button" className="clp-btn clp-btn--danger clp-btn--sm" onClick={() => onStop(selected.id)}>Stop</button>
            )}
            {selected.status === 'awaiting-approval' && (
              <a className="clp-btn clp-btn--secondary clp-btn--sm" href="#/approvals">
                Waiting for your approval on {selected.awaitingNode} — decide it on Approvals
              </a>
            )}
          </div>
          {Object.entries(selected.nodes).map(([id, r]) => (
            <Result key={id} id={id} r={r} runId={selected.id} onOutput={onOutput}
                    onRetryFrom={finished && onRetryFrom && !r.skipped ? () => onRetryFrom(selected.id, id) : undefined} />
          ))}
        </div>
      )}
    </section>
  );
}
