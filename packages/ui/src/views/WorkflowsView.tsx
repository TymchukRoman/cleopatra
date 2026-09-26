import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { workflows as api, agenda, type DraftView, type WorkflowSummary } from '../api.js';
import { Icon } from '../design/icons.js';
import { Clip, IconAction, Meta, PageHead, RowMenu } from '../ui/controls.js';
import { Empty, Failed, Loading, useResource, when } from './shared.js';
import { useCreate } from '../create/CreationManager.js';
import { go } from '../nav.js';
import { freeName } from '../workflows/names.js';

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

/**
 * Workflows being made, and made but not yet saved (owner report, round 3).
 *
 * A draft is the server's work: it goes on whether or not this screen is
 * open, and waits here until it is saved or dismissed. It was a box of its
 * own that a refresh closed, so a draft finished with nothing to show it.
 */
export function DraftRows({ drafts, onOpen, onStop, onDismiss, onRetry }: {
  drafts: DraftView[];
  onOpen: (id: string) => void; onStop: (id: string) => void; onDismiss: (id: string) => void;
  onRetry: (draft: DraftView) => void;
}): ReactElement | null {
  if (drafts.length === 0) return null;
  return (
    <ul className="rows wf-drafts" aria-label="Workflows being made">
      {drafts.map((d) => {
        const made = (d.result?.workflow ?? null) as { name?: unknown; description?: unknown } | null;
        const name = d.status === 'ready' && typeof made?.name === 'string' ? made.name : null;
        const title = name ?? d.prompt;
        const sub = name && typeof made?.description === 'string' ? made.description : d.prompt;
        const problems = d.result?.problems.length ?? 0;
        return (
          <li className={`row wf-draft wf-draft--${d.status}`} key={d.id}>
            {d.status === 'ready' ? (
              <button type="button" className="row__open row__main" onClick={() => onOpen(d.id)}>
                <span className="row__title clp-num"><Clip>{title}</Clip></span>
                <span className="row__sub"><Clip>{sub}</Clip></span>
              </button>
            ) : (
              <div className="row__main">
                <span className="row__title"><Clip>{title}</Clip></span>
                <span className="row__sub"><Clip>{d.status === 'working' ? (d.steps.at(-1) ?? 'Starting') : (d.error ?? d.status)}</Clip></span>
              </div>
            )}
            <div className="row__meta">
              {d.status === 'working' && <Meta tone="quiet"><span className="wf-draft__pulse" aria-hidden="true" />drafting · started {when(d.startedAt)}</Meta>}
              {d.status === 'ready' && <Meta tone="ok">ready to look at</Meta>}
              {d.status === 'ready' && (d.result?.assumptions.length ?? 0) > 0 && <Meta tone="quiet" title={d.result!.assumptions.join('\n')}>{d.result!.assumptions.length} assumed</Meta>}
              {d.status === 'ready' && problems > 0 && <Meta tone="warn">{problems} to fix</Meta>}
              {(d.status === 'failed' || d.status === 'stopped') && <Meta tone="danger">{d.status}</Meta>}
            </div>
            <div className="row__acts">
              {d.status === 'working' && <IconAction label="Stop drafting" icon={Icon.close({ size: 15 })} onSelect={() => onStop(d.id)} />}
              {d.status === 'ready' && <IconAction label={`Open ${title}`} icon={Icon.edit({ size: 15 })} onSelect={() => onOpen(d.id)} />}
              {(d.status === 'failed' || d.status === 'stopped') && <IconAction label="Try again" icon={Icon.refresh({ size: 15 })} onSelect={() => onRetry(d)} />}
              {d.status !== 'working' && <IconAction label={`Dismiss ${title}`} icon={Icon.trash({ size: 15 })} onSelect={() => onDismiss(d.id)} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** The drafts, looked at again every two seconds while one is being made. */
function useDrafts(created: unknown): { drafts: DraftView[]; reload: () => void } {
  const [drafts, setDrafts] = useState<DraftView[]>([]);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let alive = true;
    void api.drafts.all().then(({ drafts: found }) => { if (alive) setDrafts(found); }, () => {});
    return () => { alive = false; };
  }, [tick, created]);
  const working = drafts.some((d) => d.status === 'working');
  useEffect(() => {
    if (!working) return;
    const timer = setTimeout(reload, 2_000);
    return () => clearTimeout(timer);
  }, [working, drafts, reload]);
  return { drafts, reload };
}

export function WorkflowsView(): ReactElement {
  const create = useCreate();
  const { data, error, loading, reload } = useResource(() => api.list(), [create.created]);
  const [note, setNote] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const { drafts, reload: reloadDrafts } = useDrafts(create.created);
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
        <IconAction label="New workflow, described or drawn" icon={Icon.plus({ size: 16 })} onSelect={() => create.open({ entity: 'workflow' })} />
      </PageHead>
      {note && <p className="clp-field__hint" role="status">{note}</p>}
      <DraftRows
        drafts={drafts}
        onOpen={(id) => go('workflows', `new?draft=${id}`)}
        onStop={(id) => void api.drafts.stop(id).then(reloadDrafts, (err: unknown) => setNote(err instanceof Error ? err.message : String(err)))}
        onDismiss={(id) => void api.drafts.dismiss(id).then(reloadDrafts, (err: unknown) => setNote(err instanceof Error ? err.message : String(err)))}
        onRetry={(d) => void api.drafts.start({ prompt: d.prompt })
          .then(() => api.drafts.dismiss(d.id))
          .then(reloadDrafts, (err: unknown) => setNote(err instanceof Error ? err.message : String(err)))}
      />
      {loading && <Loading rows={4} />}
      {error && <Failed reason={error} />}
      {data && data.workflows.length === 0 && drafts.length === 0 && (
        <Empty title="No workflows yet" mark="shabti" action={{ label: 'New workflow', onSelect: () => create.open({ entity: 'workflow' }) }}>
          A workflow is a graph of nodes that runs on this machine. Describe one under New workflow and Cleo drafts it, start from a template (top songs, PC health, weather, a release watch…), or draw one from nothing.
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
