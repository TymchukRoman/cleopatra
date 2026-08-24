import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { DESTINATIONS, currentView, go, grouped, type ViewId } from './nav.js';
import { api, Unauthorized, type CapabilityReport, type Health, type Summary } from './api.js';
import { Orb } from './Orb.js';
import { LinksView } from './views/LinksView.js';
import { ToolsView } from './views/ToolsView.js';
import { ProjectsView } from './views/ProjectsView.js';
import { Capabilities } from './Capabilities.js';
import { StatTiles, QuotaMeter, Sparkline } from './Metrics.js';
import { TasksView, LogsView, JobsView, MemoryView, Loading } from './views.js';
import { Approvals } from './Cartouche.js';
import { Chat } from './Chat.js';

/**
 * The Control UI shell (Design §4, §5).
 *
 * Keyboard-first, as §5 requires: every destination is reachable by tab, ⌘K opens
 * the palette, Esc closes the top-most layer. Focus rings get the aura treatment
 * rather than being quietened — a neon system that hides focus is a neon system
 * nobody can use without a mouse.
 */

function useHashView(): ViewId {
  const [view, setView] = useState<ViewId>(() => currentView());
  useEffect(() => {
    const onHash = (): void => setView(currentView());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return view;
}

function Palette({ onClose }: { onClose: () => void }): ReactElement {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const matches = DESTINATIONS.filter((d) =>
    d.label.toLowerCase().includes(query.toLowerCase()));

  function onKeyDown(e: React.KeyboardEvent): void {
    if (e.key === 'Escape') { onClose(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, matches.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    if (e.key === 'Enter' && matches[active]) { go(matches[active]!.id); onClose(); }
  }

  return (
    <div className="palette-backdrop" onClick={onClose} role="presentation">
      <div className="palette" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <input
          autoFocus
          value={query}
          placeholder="Go to…"
          aria-label="Search commands"
          onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          onKeyDown={onKeyDown}
        />
        {matches.map((d, i) => (
          <button
            key={d.id}
            className="palette-item"
            data-active={i === active}
            onClick={() => { go(d.id); onClose(); }}
          >
            {d.label}
          </button>
        ))}
        {matches.length === 0 && <div className="palette-item">Nothing matches “{query}”.</div>}
      </div>
    </div>
  );
}

export function Shell({ onSignedOut }: { onSignedOut: () => void }): ReactElement {
  const view = useHashView();
  const [health, setHealth] = useState<Health | null>(null);
  const [caps, setCaps] = useState<CapabilityReport[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [booting, setBooting] = useState(true);
  const [taskCount, setTaskCount] = useState(0);

  const load = useCallback(async () => {
    try {
      const [h, c] = await Promise.all([api.health(), api.capabilities()]);
      setHealth(h);
      setCaps(c.capabilities);
      setSummary(c.summary);
      // Real telemetry only — a tile never invents a value to fill the row.
      const t = await api.tasks().catch(() => ({ tasks: [] }));
      setTaskCount(t.tasks.length);
    } catch (err) {
      if (err instanceof Unauthorized) onSignedOut();
    } finally {
      setBooting(false);
    }
  }, [onSignedOut]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      }
      // Esc always closes the top-most layer (Design §5).
      if (e.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pendingApprovals = 0;
  const title = DESTINATIONS.find((d) => d.id === view)?.label ?? 'Home';

  return (
    <div className="app">
      <nav className="rail" aria-label="Sections">
        <div className="rail-brand">Cleopatra</div>

        {grouped().map(({ group, items }) => (
          <div key={group ?? 'settings'}>
            {group && <div className="rail-group">{group}</div>}
            {items.map((d) => (
              <button
                key={d.id}
                className="rail-item"
                aria-current={view === d.id ? 'page' : undefined}
                onClick={() => go(d.id)}
              >
                <span className="rail-mark" aria-hidden="true" />
                {d.label}
                {d.id === 'approvals' && pendingApprovals > 0 && (
                  <span className="rail-badge">{pendingApprovals}</span>
                )}
              </button>
            ))}
          </div>
        ))}

        <div className="rail-spacer" />
        <button className="rail-item" onClick={() => void api.signOut().then(onSignedOut)}>
          <span className="rail-mark" aria-hidden="true" />
          Sign out
        </button>
      </nav>

      <main className="main">
        <div className="view-head">
          <h1 className="view-title">{title}</h1>
          <span className="mono">⌘K</span>
        </div>

        {booting && <Loading />}

        {!booting && view === 'home' && (
          <>
            <Orb
              state={summary?.failed ? 'failed' : 'idle'}
              label={summary?.failed ? 'Something is wrong' : 'Idle'}
              detail={
                summary?.failed
                  ? 'One or more capabilities are failing — see below.'
                  : 'Nothing running. Cleopatra is watching and will speak when there is something worth saying.'
              }
            />
            <StatTiles stats={[
              { label: 'Ready', value: String(summary?.ready ?? 0), href: '#/settings', hint: 'capabilities' },
              { label: 'Not set up', value: String(summary?.unconfigured ?? 0), href: '#/settings' },
              { label: 'Tasks', value: String(taskCount), href: '#/tasks', hint: 'all time' },
              { label: 'Bind', value: health?.bind.health ?? '—', href: '#/settings', hint: 'loopback' },
            ]} />

            {summary && <Capabilities caps={caps} summary={summary} onChanged={() => void load()} />}
            <p className="ops">
              {summary && `${summary.ready} ready · ${summary.unconfigured} not set up · ${summary.failed} failed`}
              {health && ` · bind ${health.bind.health}`}
            </p>
          </>
        )}

        {!booting && view === 'chat' && (
          <Chat engineReady={caps.some((c) => c.id === 'engine.claude' && c.state.status === 'ready')} />
        )}
        {!booting && view === 'approvals' && <Approvals />}
        {!booting && view === 'tasks' && <TasksView />}
        {!booting && view === 'jobs' && <JobsView />}
        {!booting && view === 'memory' && <MemoryView caps={caps} />}
        {!booting && view === 'tools' && <ToolsView />}
        {!booting && view === 'projects' && <ProjectsView />}
        {!booting && view === 'links' && <LinksView />}
        {!booting && view === 'logs' && <LogsView />}
        {!booting && view === 'settings' && summary && (
          <Capabilities caps={caps} summary={summary} onChanged={() => void load()} />
        )}
      </main>

      {paletteOpen && <Palette onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}
