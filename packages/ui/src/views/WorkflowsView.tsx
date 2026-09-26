import { Suspense, lazy, useMemo, useState, type ReactElement } from 'react';
import { workflows as api, agenda, type WorkflowSummary } from '../api.js';
import { Icon } from '../design/icons.js';
import { Clip, IconAction, Meta, PageHead, RowMenu } from '../ui/controls.js';
import { Empty, Failed, Loading, useResource, when } from './shared.js';
import { useCreate } from '../create/CreationManager.js';
import { go } from '../nav.js';
import { freeName } from '../workflows/names.js';
// Loaded when the box opens: the main bundle stays under its 500 kB line.
const DraftComposer = lazy(() => import('../workflows/Author.js').then((m) => ({ default: m.DraftComposer })));

/**
 * The Workflows screen (D-149, spec §9.1).
 *
 * The shared `.row` layout, two inline actions at most — Run, because it is
 * the frequent one, and the menu — and the rest behind `⋯` (D-74).
 */
/** By name, description or trigger, ignoring case; an empty filter keeps everything. */
export function filterWorkflows(list: WorkflowSummary[], text: string): WorkflowSummary[] {
  const q = text.trim().toLowerCase();
  if (!q) return list;
  return list.filter((w) => `${w.name}\n${w.description}\n${w.trigger}`.toLowerCase().includes(q));
}

export function WorkflowRows({ workflows, onRun, onOpen, onRuns, onDuplicate, onDelete, onSchedule }: {
  workflows: WorkflowSummary[];
  onRun: (name: string) => void; onOpen: (name: string) => void; onRuns: (name: string) => void;
  onDuplicate: (name: string) => void; onDelete: (name: string) => void;
  /** Pause or resume a scheduled one's automation, here rather than on Jobs (round 3). */
  onSchedule?: (job: string, enabled: boolean) => void;
}): ReactElement {
  return (
    <ul className="rows" aria-label="Workflows">
      {workflows.map((w) => {
        const state = w.grants.pending.length > 0
          ? <Meta tone="warn">waiting for approval</Meta>
          : w.grants.refused.length > 0 ? <Meta tone="danger">refused</Meta> : null;
        const broken = (w.problems ?? []).length > 0;
        const held = broken || w.grants.pending.length > 0 || w.grants.refused.length > 0;
        return (
          <li className="row" key={w.name}>
            {/* The house row: the whole body is the way in (owner report,
                2026-09-26 — a bare button here drew the browser's grey one). */}
            <button type="button" className="row__open row__main" onClick={() => onOpen(w.name)}>
              <span className="row__title clp-num"><Clip>{w.name}</Clip></span>
              <span className="row__sub"><Clip>{w.description}</Clip></span>
            </button>
            <div className="row__meta">
              <Meta tone="quiet">{w.trigger}</Meta>
              {w.schedule?.enabled && w.schedule.nextRun && <Meta tone="quiet" title="When its schedule runs it next">next {when(w.schedule.nextRun)}</Meta>}
              <Meta tone="quiet" num>{w.inputs} input{w.inputs === 1 ? '' : 's'}</Meta>
              {w.lastRun && (
                <Meta tone={w.lastRun.status === 'done' ? 'ok' : w.lastRun.status === 'running' ? undefined : 'danger'}>
                  {w.lastRun.status} · {when(w.lastRun.startedAt)}
                </Meta>
              )}
              {state}
              {broken && <Meta tone="danger" title={(w.problems ?? []).join('\n')}>does not validate</Meta>}
            </div>
            <div className="row__acts">
              <IconAction label={`Run ${w.name}`} icon={Icon.run({ size: 15 })} onSelect={() => onRun(w.name)} disabled={held} />
              <RowMenu label={`Actions for ${w.name}`} items={[
                { label: 'Open', icon: Icon.edit({ size: 15 }), onSelect: () => onOpen(w.name) },
                { label: 'Runs', icon: Icon.clock({ size: 15 }), onSelect: () => onRuns(w.name) },
                ...(w.schedule && onSchedule
                  ? [{ label: w.schedule.enabled ? 'Pause schedule' : 'Resume schedule', icon: Icon.clock({ size: 15 }), onSelect: () => onSchedule(w.schedule!.job, !w.schedule!.enabled) }]
                  : []),
                { label: 'Duplicate', icon: Icon.branch({ size: 15 }), onSelect: () => onDuplicate(w.name) },
                { label: 'Delete', icon: Icon.trash({ size: 15 }), danger: true, separated: true, onSelect: () => onDelete(w.name) },
              ]} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function WorkflowsView(): ReactElement {
  const create = useCreate();
  const { data, error, loading, reload } = useResource(() => api.list(), [create.created]);
  const [note, setNote] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  // Describe a workflow (D-151): the box that drafts one from a prompt.
  const [describing, setDescribing] = useState(false);
  const shown = useMemo(() => filterWorkflows(data?.workflows ?? [], filter), [data, filter]);

  async function act(what: () => Promise<unknown>, said: string): Promise<void> {
    try { await what(); setNote(said); reload(); } catch (err) { setNote(err instanceof Error ? err.message : String(err)); }
  }

  return (
    <section className="page">
      <PageHead
        title="Workflows"
        info="Programs of nodes that run on this PC — from here, from a terminal, or on a schedule. Each node is a script, a sandboxed computation, a prompt, an endpoint call or a message; a canvas shows how they connect."
      >
        <IconAction label="Describe a workflow" icon={Icon.wand({ size: 16 })} onSelect={() => setDescribing((s) => !s)} on={describing} />
        <IconAction label="New workflow" icon={Icon.plus({ size: 16 })} onSelect={() => create.open({ entity: 'workflow' })} />
      </PageHead>
      {describing && (
        <Suspense fallback={<Loading rows={2} />}>
          <DraftComposer mode="create" onReady={(d) => go('workflows', `new?draft=${d.id}`)} onClose={() => setDescribing(false)} />
        </Suspense>
      )}
      {note && <p className="clp-field__hint" role="status">{note}</p>}
      {loading && <Loading rows={4} />}
      {error && <Failed reason={error} />}
      {data && data.workflows.length === 0 && (
        <Empty title="No workflows yet" mark="shabti" action={{ label: 'Start from a template', onSelect: () => go('workflows', 'new') }}>
          A workflow is a graph of nodes that runs on this machine. Describe one and Cleo drafts it, start from a template (top songs, PC health, weather, a release watch…), or draw one from nothing.
        </Empty>
      )}
      {data && data.workflows.length > 3 && (
        <input className="clp-input wf-filter" type="search" placeholder="Filter by name, what it does, or when it runs" aria-label="Filter workflows"
               value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      {data && data.workflows.length > 0 && shown.length === 0 && <p className="clp-field__hint">Nothing matches "{filter}".</p>}
      {data && data.workflows.length > 0 && (
        <WorkflowRows
          workflows={shown}
          onRun={(name) => go('workflows', `${name}?run=1`)}
          onOpen={(name) => go('workflows', name)}
          onRuns={(name) => go('workflows', `${name}?runs=1`)}
          onDuplicate={(name) => void act(async () => {
            const stored = await api.get(name);
            // A free name, so a second Duplicate is not refused (round 3).
            const copy = { ...stored.workflow, name: freeName(`${name}-copy`, new Set((data?.workflows ?? []).map((w) => w.name))) };
            await api.put(copy.name, copy, true);
          }, `${name} duplicated.`)}
          onSchedule={(job, enabled) => void act(() => agenda.setAutomationEnabled(job, enabled), enabled ? 'Its schedule is on again.' : 'Its schedule is paused; it still runs when you run it.')}
          onDelete={(name) => {
            if (window.confirm(`Delete the workflow "${name}"? Its runs and its schedule go with it.`)) {
              void act(() => api.remove(name), `${name} deleted.`);
            }
          }}
        />
      )}
    </section>
  );
}
