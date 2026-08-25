import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { DESTINATIONS, currentRoute, go, grouped, type ViewId } from './nav.js';
import {
  api, activities as activityApi, Unauthorized,
  type CapabilityReport, type Health, type Summary,
} from './api.js';
import { Icon } from './design/icons.js';
import { ThemeToggle } from './ThemeToggle.js';
import { Home } from './Home.js';
import { LinksView } from './views/LinksView.js';
import { ToolsView } from './views/ToolsView.js';
import { ToolPage } from './views/ToolPage.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { EngineSwitch } from './EngineSwitch.js';
import { paletteActions, putHandoff, type PaletteAction } from './palette-actions.js';
import { links as linksApi, agenda } from './api.js';
import { ProjectsView } from './views/ProjectsView.js';
import { ReposView } from './views/ReposView.js';
import { RepoPage } from './views/RepoPage.js';
import { SettingsView } from './views/SettingsView.js';
import { Loading } from './views/shared.js';
import { ActivityView } from './views/ActivityView.js';
import { LogsView } from './views/LogsView.js';
import { JobsView } from './views/JobsView.js';
import { MemoryView } from './views/MemoryView.js';
import { WatchesView } from './views/WatchesView.js';
import { SearchView } from './views/SearchView.js';
import { DigestView } from './views/DigestView.js';
import { LibraryView } from './views/LibraryView.js';
import { useGlobalKeys, SHORTCUTS, GO_KEYS } from './keys.js';
import { Approvals } from './Cartouche.js';
import { Chat } from './Chat.js';
import { Orb, orbState } from './design/Orb.js';
import { ActivityFeed, useActivities } from './activity.js';

/**
 * The Control UI shell.
 *
 * Sidebar, topbar, content — the composition the design system demonstrates,
 * because a bespoke layout would be the one part of the interface not speaking
 * the language everything inside it speaks.
 *
 * Keyboard-first: every destination is reachable by tab, ⌘K opens the palette,
 * Esc closes the top-most layer. Focus is the design system's gold ring and is
 * never removed — a system that hides focus is one nobody can use without a
 * mouse.
 */

function useHashRoute(): { view: ViewId; id: string | null } {
  const [route, setRoute] = useState(() => currentRoute());
  useEffect(() => {
    const onHash = (): void => setRoute(currentRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return route;
}

/**
 * An overlay must not survive a navigation.
 *
 * The palette closes itself when you choose something or press Escape, but the
 * hash can change by other routes — the back button, a link from a project page.
 * An overlay still covering a screen you have already left is a screen you
 * cannot use, and the only way out is a keystroke nobody thinks to try.
 */
function useClosedOnNavigation(close: () => void): void {
  useEffect(() => {
    window.addEventListener('hashchange', close);
    return () => window.removeEventListener('hashchange', close);
  }, [close]);
}

/**
 * The greeting and the clock, in the topbar.
 *
 * On Home only, where the header row they used to live in has been removed to
 * give the brain its height back. It ticks, because a clock that is wrong is
 * worse than no clock and this one is on screen all day.
 */
function Greeting(): ReactElement {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    // To the minute, not the second: a seconds display on an ambient clock is
    // motion competing with the thing the screen is actually for.
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const hour = now.getHours();
  const greeting = hour < 5 ? 'Good evening'
    : hour < 12 ? 'Good morning'
      : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <span className="topbar-greeting">
      <span className="topbar-greeting__word">{greeting}</span>
      <span className="clp-num topbar-greeting__when">
        {now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}
      </span>
    </span>
  );
}

/**
 * The shortcut sheet, rendered from the same table the handlers read.
 *
 * A help screen that lists a key which does nothing is worse than no help
 * screen, so there is one source and both use it.
 */
function Shortcuts({ onClose }: { onClose: () => void }): ReactElement {
  return (
    <div className="clp-modal-scrim" onClick={onClose} role="presentation">
      <div className="clp-modal shortcuts" onClick={(e) => e.stopPropagation()}
           role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <h2 className="shortcuts__title">Keyboard</h2>
        <dl className="shortcuts__list">
          {SHORTCUTS.map((shortcut) => (
            <div className="shortcuts__row" key={shortcut.keys}>
              <dt><kbd className="clp-kbd">{shortcut.keys}</kbd></dt>
              <dd>{shortcut.what}</dd>
            </div>
          ))}
        </dl>
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm shortcuts__close"
                onClick={onClose} autoFocus>
          Close
        </button>
      </div>
    </div>
  );
}

function Palette({ onClose }: { onClose: () => void }): ReactElement {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /**
   * Doing comes before going.
   *
   * The palette used to filter the same twelve destinations already listed down
   * the left-hand side — a keyboard shortcut for looking at a menu. What a
   * workspace needs is capture: a link, a thought, a page worth watching, kept
   * without leaving whatever you were doing (D-49).
   *
   * Destinations still match, and come last, because navigating is the thing you
   * could already do.
   */
  const actions = paletteActions(query);
  const destinations = DESTINATIONS.filter((d) =>
    d.label.toLowerCase().includes(query.toLowerCase()));
  const total = actions.length + destinations.length;

  async function run(action: PaletteAction): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      switch (action.kind) {
        case 'link':
          await linksApi.add(action.payload);
          onClose();
          break;
        case 'watch':
          await agenda.addTracker({ kind: 'watch', what: action.payload });
          onClose();
          // Watches have their own screen now, and landing on it is how you find
          // out that it exists.
          go('watches');
          break;
        case 'search':
          // No request from here: the view owns the query, the debounce and the
          // filters, and a second fetch fired by the palette would race it.
          onClose();
          go('search', encodeURIComponent(action.payload));
          break;
        case 'ask':
          // Handed over rather than sent from here: the socket lives in Chat,
          // and a second one opened by the palette would be a second session.
          putHandoff({ to: 'chat', text: action.payload });
          onClose();
          go('chat');
          break;
        case 'remind':
          // No time is guessed. The text is carried to the form and the time is
          // picked there — one click slower, and never the wrong Thursday.
          putHandoff({ to: 'remind', text: action.payload });
          onClose();
          go('jobs');
          break;
      }
    } catch (err) {
      // Said here rather than swallowed: the palette closes on success, so if it
      // is still open something went wrong and it has to say what.
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function choose(index: number): void {
    const action = actions[index];
    if (action) { void run(action); return; }

    const destination = destinations[index - actions.length];
    if (destination) { go(destination.id); onClose(); }
  }

  function onKeyDown(e: React.KeyboardEvent): void {
    if (e.key === 'Escape') { onClose(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, total - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    if (e.key === 'Enter') { e.preventDefault(); choose(active); }
  }

  return (
    <div className="clp-modal-scrim" onClick={onClose} role="presentation">
      <div
        className="palette"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Capture or go to"
      >
        <div className="palette__field">
          <input
            className="clp-input"
            autoFocus
            value={query}
            placeholder="Keep a link, ask something, or go somewhere…"
            aria-label="Capture or go to"
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
          />
        </div>
        <div className="palette__list">
          {actions.map((action, i) => (
            <button
              key={`${action.kind}-${i}`}
              type="button"
              className={`clp-menu__item${i === active ? ' is-active' : ''}`}
              disabled={busy}
              onClick={() => choose(i)}
            >
              <span className="palette__verb clp-caps">{action.kind}</span>
              {action.label}
            </button>
          ))}

          {actions.length > 0 && destinations.length > 0 && <div className="palette__rule" />}

          {destinations.map((d, i) => (
            <button
              key={d.id}
              type="button"
              className={`clp-menu__item${actions.length + i === active ? ' is-active' : ''}`}
              onClick={() => choose(actions.length + i)}
            >
              <span className="palette__verb clp-caps">go</span>
              {d.label}
            </button>
          ))}

          {total === 0 && <p className="palette__none">Nothing matches, and nothing to keep.</p>}
        </div>
        {problem && <p className="clp-field__error palette__error">{problem}</p>}
      </div>
    </div>
  );
}

function ShellBody({ onSignedOut }: { onSignedOut: () => void }): ReactElement {
  const { view, id: routeId } = useHashRoute();
  const { running } = useActivities();
  const [health, setHealth] = useState<Health | null>(null);
  const [caps, setCaps] = useState<CapabilityReport[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [booting, setBooting] = useState(true);
  const [taskCount, setTaskCount] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [history, setHistory] = useState<{ day: string; count: number }[]>([]);

  const load = useCallback(async () => {
    try {
      const [h, c] = await Promise.all([api.health(), api.capabilities()]);
      setHealth(h);
      setCaps(c.capabilities);
      setSummary(c.summary);

      // Real telemetry only — a tile never invents a value to fill the row.
      const t = await api.tasks().catch(() => ({ tasks: [] }));
      setTaskCount(t.tasks.length);

      // The rail badge was hardcoded to zero, so a waiting approval was
      // invisible from every screen except its own.
      const a = await api.approvals().catch(() => ({ approvals: [] }));
      setPendingApprovals(a.approvals.length);

      const feed = await activityApi.list().catch(() => null);
      if (feed) setHistory(feed.history);
    } catch (err) {
      if (err instanceof Unauthorized) onSignedOut();
    } finally {
      setBooting(false);
    }
  }, [onSignedOut]);

  useEffect(() => { void load(); }, [load]);
  useClosedOnNavigation(useCallback(() => setPaletteOpen(false), []));

  /**
   * The keyboard, properly (D-49).
   *
   * ⌘K was the only shortcut, which made the fast path an island — everything
   * else on the dashboard was mouse-only. `keys.ts` owns the rules, chiefly the
   * one this replaces the old handler for: a single-key shortcut must never fire
   * while someone is typing, or it is not a shortcut, it is a bug that eats
   * their sentence.
   */
  useGlobalKeys({
    destinations: GO_KEYS,
    onGo: (id) => { go(id as never); },
    onPalette: () => setPaletteOpen(true),
    onHelp: () => setHelpOpen((v) => !v),
  });

  useEffect(() => {
    const onEscape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      setPaletteOpen(false);
      setHelpOpen(false);
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, []);

  const title = DESTINATIONS.find((d) => d.id === view)?.label ?? 'Home';

  return (
    <div className="app">
      {/* Home has no rail (D-49).
          It is the one screen whose subject is the whole width — the brain sits
          on the page rather than in a card, and a 264px column of links beside it
          turns a centrepiece into an illustration. Every destination stays one
          keystroke away in ⌘K and one click away in the topbar, so nothing is
          lost but the furniture. */}
      {view !== 'home' && (
      <nav className="clp-sidenav" aria-label="Sections">
        <div className="clp-sidenav__brand">
          <img src="/brand/mark.svg" width="22" height="22" alt="" />
          <span className="clp-brand brand-word">Cleopatra</span>
        </div>

        {grouped().map(({ group, items }) => (
          <div key={group ?? 'system'}>
            {group && <div className="clp-sidenav__label">{group}</div>}
            {items.map((d) => (
              <button
                key={d.id}
                type="button"
                className={`clp-sidenav__item${view === d.id ? ' is-active' : ''}`}
                aria-current={view === d.id ? 'page' : undefined}
                onClick={() => go(d.id)}
              >
                {d.icon()}
                <span>{d.label}</span>
                {d.id === 'approvals' && pendingApprovals > 0 && (
                  <span className="clp-badge clp-badge--gold clp-sidenav__end">{pendingApprovals}</span>
                )}
              </button>
            ))}
          </div>
        ))}

        <div className="clp-sidenav__foot">
          <button
            type="button"
            className="clp-sidenav__item"
            onClick={() => void api.signOut().then(onSignedOut)}
          >
            {Icon.logout()}
            <span>Sign out</span>
          </button>
        </div>
      </nav>
      )}

      <div className="app-main">
        <header className="clp-topbar">
          <div className="clp-topbar__side">
            <nav className="clp-crumbs" aria-label="Breadcrumb">
              <span>Cleopatra</span>
              <span className="clp-crumbs__sep" aria-hidden="true">◆</span>
              <span className="is-current">{title}</span>
            </nav>

            {/* Home's greeting and clock, moved up here (D-49).
                They were a header row of their own, and a header row is 90px of
                the one screen whose subject wants every pixel of height. Nothing
                was lost by moving them — they were never controls. */}
            {view === 'home' && <Greeting />}
          </div>

          <div className="clp-topbar__side">
            {/* The small instance of the orb (Design §2): same state as Home's,
                and a link to whatever it currently reflects. */}
            <Orb
              size={22}
              state={orbState({
                online: health?.ok ?? false,
                pendingApprovals,
                running: running.length,
                failed: summary?.failed ?? 0,
              })}
              onSelect={() => go(pendingApprovals > 0 ? 'approvals' : 'home')}
            />
            {/* Beside the theme toggle, because the moment you want it is the
                moment you notice the warning on it. */}
            <EngineSwitch />
            <ThemeToggle />
            <button
              type="button"
              className="clp-btn clp-btn--ghost clp-btn--sm"
              onClick={() => setPaletteOpen(true)}
              aria-label="Go to"
            >
              <span className="clp-num">⌘K</span>
            </button>
          </div>
        </header>

        <main className="app-content">
          <div className="app-measure">
          {/* Keyed on the route, so a view that threw gets a fresh attempt when
              you navigate back rather than staying a tombstone. One view's crash
              must not blank the whole dashboard — that is what "the repo page is
              not working" looked like from the outside. */}
          <ErrorBoundary where={view} key={`${view}/${routeId ?? ''}`}>
          {booting && <Loading />}

          {!booting && view === 'home' && (
            <Home
              health={health}
              summary={summary}
              caps={caps}
              taskCount={taskCount}
              pendingApprovals={pendingApprovals}
              history={history}
              onChanged={() => void load()}
            />
          )}

          {!booting && view === 'chat' && (
            <Chat
              engineReady={caps.some((c) => c.id === 'engine.claude' && c.state.status === 'ready')}
              conversationId={routeId}
            />
          )}
          {!booting && view === 'approvals' && <Approvals />}
          {/* One optional segment names the tool. The list and the tool are
              different screens, not one screen with a row expanded. */}
          {!booting && view === 'tools' && (routeId ? <ToolPage name={routeId} /> : <ToolsView />)}
          {!booting && view === 'projects' && <ProjectsView id={routeId} />}
          {/* Finding a repo and working in one are different screens. */}
          {!booting && view === 'repos' && (routeId ? <RepoPage id={routeId} /> : <ReposView />)}
          {!booting && view === 'tasks' && <ActivityView />}
          {!booting && view === 'jobs' && <JobsView />}
          {!booting && view === 'watches' && <WatchesView />}
          {!booting && view === 'digest' && <DigestView />}
          {!booting && view === 'library' && <LibraryView />}
          {!booting && view === 'search' && <SearchView />}
          {!booting && view === 'memory' && <MemoryView caps={caps} />}
          {!booting && view === 'links' && <LinksView />}
          {!booting && view === 'logs' && <LogsView />}
          {!booting && view === 'settings' && summary && (
            <SettingsView caps={caps} summary={summary} onChanged={() => void load()} />
          )}
          </ErrorBoundary>
          </div>
        </main>
      </div>

      {paletteOpen && <Palette onClose={() => setPaletteOpen(false)} />}
      {helpOpen && <Shortcuts onClose={() => setHelpOpen(false)} />}
    </div>
  );
}

/**
 * One activity feed for the whole app.
 *
 * Wrapped here rather than per view: a second `EventSource` would be a second
 * connection replaying the same backlog, and views that mount and unmount as
 * you navigate would each reconnect. Work outlives a view, so its feed has to.
 */
export function Shell({ onSignedOut }: { onSignedOut: () => void }): ReactElement {
  return (
    <ActivityFeed>
      <ShellBody onSignedOut={onSignedOut} />
    </ActivityFeed>
  );
}
