import { useState, type ReactElement } from 'react';
import { todos as api, type Todo } from '../api.js';
import { Icon } from '../design/icons.js';
import { useCreate } from '../create/CreationManager.js';
import { Clip, IconAction, Meta, PageHead, RowMenu, Segmented } from '../ui/controls.js';
import { Loading, Empty, Failed, useResource, relative } from './shared.js';

/**
 * The owner's own list (ledger #132).
 *
 * Every other list on this dashboard is Cleo's — what it ran, what it keeps,
 * what it is watching. This one is theirs, and it is the only screen where the
 * product's job is to get out of the way.
 *
 * ## What was wrong with it
 *
 * Three full-width inputs and an Add button, occupying the top third of the
 * page — more height given to *adding* a task than to the tasks. Then two
 * separate lists, the finished one behind a "Show 4 finished" button, so a row
 * you had just ticked vanished into a place you had to go and open.
 *
 * Now: one list, one filter, and adding happens in the creation manager like
 * everything else. The rows carry a checkbox, the thing itself, its facts as
 * chips, and everything else behind `⋯`.
 */

const PRIORITY_LABEL: Record<Todo['priority'], string> = {
  must: 'Must', should: 'Should', could: 'Could',
};

/** Today, tomorrow, or the date — the words someone would use out loud. */
function due(iso: string | null): { text: string; late: boolean } | null {
  if (!iso) return null;
  const at = new Date(iso);
  const days = Math.floor((at.getTime() - Date.now()) / 86_400_000);
  const late = at.getTime() < Date.now();
  if (late) return { text: `overdue ${relative(iso)}`, late: true };
  if (days === 0) return { text: 'today', late: false };
  if (days === 1) return { text: 'tomorrow', late: false };
  if (days < 7) return { text: `in ${days} days`, late: false };
  return {
    text: at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
    late: false,
  };
}

function Row({ todo, onChanged }: { todo: Todo; onChanged: () => void }): ReactElement {
  const [busy, setBusy] = useState(false);
  const when = due(todo.dueAt);
  const open = todo.status === 'open';

  async function move(status: Todo['status']): Promise<void> {
    setBusy(true);
    try {
      await api.update(todo.id, { status });
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    setBusy(true);
    try {
      await api.remove(todo.id);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="row todo-row" data-priority={todo.priority} data-status={todo.status}>
      {/* A checkbox, because that is what everyone already knows how to use.
          It is the one inline control on the row: frequent, and it shows state,
          which is the whole test for earning a row's width. */}
      <span className="row__lead">
        <button
          type="button" className="todo__check" disabled={busy}
          aria-label={open ? `Finish ${todo.title}` : `Reopen ${todo.title}`}
          aria-pressed={!open}
          onClick={() => void move(open ? 'done' : 'open')}
        >
          {open ? '' : '✓'}
        </button>
      </span>

      <div className="row__main">
        <span className="row__title"><Clip>{todo.title}</Clip></span>
        {todo.notes && <span className="row__sub"><Clip>{todo.notes}</Clip></span>}
      </div>

      <div className="row__meta">
        {/* "Should" is the default and says nothing, so it is not printed. A
            chip on every row is a chip nobody reads. */}
        {todo.priority !== 'should' && (
          <Meta tone={todo.priority === 'must' ? 'warn' : undefined}>
            {PRIORITY_LABEL[todo.priority]}
          </Meta>
        )}
        {when && <Meta tone={when.late ? 'danger' : undefined} num>{when.text}</Meta>}
        {todo.estimateMinutes && (
          <Meta tone="quiet" num title="Roughly how long, used when planning a day">
            {todo.estimateMinutes}m
          </Meta>
        )}
      </div>

      <div className="row__acts">
        <RowMenu
          label={`Actions for ${todo.title}`}
          items={[
            open
              ? { label: 'Finished', icon: Icon.check({ size: 15 }), onSelect: () => void move('done') }
              : { label: 'Put it back', icon: Icon.refresh({ size: 15 }), onSelect: () => void move('open') },
            // Never mind is not finished (D-60's distinction, applied here):
            // both close the row and only one of them is an achievement.
            ...(open
              ? [{ label: 'Never mind', icon: Icon.close({ size: 15 }), onSelect: () => void move('dropped') }]
              : []),
            {
              label: 'Delete', icon: Icon.trash({ size: 15 }), danger: true, separated: true,
              onSelect: () => void remove(),
            },
          ]}
        />
      </div>
    </li>
  );
}

type Shown = 'open' | 'done' | 'all';

/**
 * The end of the day, and the shape of the week (D-121 to D-124).
 *
 * Everything proactive in Cleo is one day wide and points forwards: the digest
 * at breakfast, the planner, the overdue sweep. There was no evening — no moment
 * where a plan gets corrected — and the check-in records how the day *felt*,
 * never what became of it.
 *
 * **It reports; it does not grade.** No score, no percentage, no "only". A
 * review that tells somebody they managed two of nine is one they stop opening,
 * and the correcting moment goes with it.
 */
function Evening(): ReactElement | null {
  const [open, setOpen] = useState(false);
  const { data, loading } = useResource(
    () => (open ? api.evening() : Promise.resolve(null)),
    [open],
  );

  if (!open) {
    return (
      <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
              onClick={() => setOpen(true)}>
        How did today go
      </button>
    );
  }

  const week = data?.week ?? [];
  const short = (day: string): string =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short' });

  return (
    <section className="clp-card evening">
      <div className="tidy__head">
        <span className="clp-caps">This evening</span>
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                onClick={() => setOpen(false)}>Close</button>
      </div>

      {loading && <Loading rows={2} />}

      {data && (
        <>
          <p className="evening__said">{data.said}</p>

          {data.slipped.length > 0 && (
            <div className="evening__group">
              {/* "Still open", never "not done" — the first is a state and the
                  second is a verdict about the person. */}
              <span className="clp-caps">Still open from today</span>
              <ul className="evening__list">
                {data.slipped.map((t) => <li key={t.id}>{t.title}</li>)}
              </ul>
            </div>
          )}

          {data.tomorrow.length > 0 && (
            <div className="evening__group">
              <span className="clp-caps">Waiting for tomorrow</span>
              <ul className="evening__list">
                {data.tomorrow.map((t) => <li key={t.id}>{t.title}</li>)}
              </ul>
            </div>
          )}

          {/* Two columns that have existed since the start and were never
              compared (D-122). Absent until there is enough to be true. */}
          {data.estimates && (
            <p className="evening__estimates">{data.estimates.said}</p>
          )}

          {data.dates.tooLate.length > 0 && (
            // The one genuinely wrong combination, and one nothing could
            // notice while there was a single date field.
            <p className="clp-field__error">
              Meant for after {data.dates.tooLate.length === 1 ? 'it is' : 'they are'} due:{' '}
              {data.dates.tooLate.map((t) => t.title).join(', ')}.
            </p>
          )}

          <div className="evening__group">
            <span className="clp-caps">The week</span>
            <div className="evening__week">
              {week.map((day) => (
                <div className="evening__day" key={day.day}>
                  <span className="evening__dayname clp-num">{short(day.day)}</span>
                  {/* Height is not the only channel: the count is written. */}
                  <span className="evening__count clp-num">{day.items.length || ''}</span>
                  <span
                    className="evening__bar"
                    style={{ height: `${Math.min(100, day.items.length * 22)}%` }}
                    aria-hidden="true"
                  />
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export function TodosView(): ReactElement {
  const create = useCreate();
  const { data, error, loading, reload } = useResource(() => api.list(), [create.created]);
  const [shown, setShown] = useState<Shown>('open');

  const openRows = data?.open ?? [];
  const doneRows = data?.done ?? [];
  const rows = shown === 'open' ? openRows : shown === 'done' ? doneRows : [...openRows, ...doneRows];

  return (
    <>
      <PageHead
        title="To do"
        info={
          <>
            Things kept here outlast being missed — unlike a reminder, which fires
            once and is gone. Cleo adds to it too, and reads it before
            answering what you should do next.
          </>
        }
      >
        <IconAction
          label="Add a to-do" icon={Icon.plus({ size: 16 })} below
          onSelect={() => create.open({ entity: 'todo' })}
        />
      </PageHead>

      <Evening />

      {data && (openRows.length > 0 || doneRows.length > 0) && (
        <div className="page-filters">
          <Segmented
            label="Which to show"
            value={shown}
            onSelect={setShown}
            options={[
              { value: 'open', label: 'To do', count: openRows.length },
              { value: 'done', label: 'Finished', count: doneRows.length },
              { value: 'all', label: 'All' },
            ]}
          />
          {data.overdue > 0 && shown !== 'done' && (
            <Meta tone="danger">{data.overdue} overdue</Meta>
          )}
        </div>
      )}

      {loading && <Loading />}
      {error && <Failed reason={error} />}

      {data && openRows.length === 0 && doneRows.length === 0 && !loading && (
        <Empty
          title="Nothing on the list"
          action={{ label: 'Add the first one', onSelect: () => create.open({ entity: 'todo' }) }}
        >
          Things kept here outlast being missed, unlike a reminder.
        </Empty>
      )}

      {data && rows.length === 0 && (openRows.length > 0 || doneRows.length > 0) && (
        <p className="muted">
          {shown === 'done' ? 'Nothing finished yet.' : 'Nothing left to do.'}
        </p>
      )}

      {rows.length > 0 && (
        <ul className="rows">
          {rows.map((t) => <Row key={t.id} todo={t} onChanged={reload} />)}
        </ul>
      )}
    </>
  );
}
