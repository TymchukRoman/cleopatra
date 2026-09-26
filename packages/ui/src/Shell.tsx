import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import {
  DESTINATIONS, currentRoute, go, groupsWithItems, pinned, type ViewId,
} from './nav.js';
import {
  api, Unauthorized,
  type CapabilityReport, type Health, type Reach, type Summary,
} from './api.js';
import { Icon } from './design/icons.js';
import { Home } from './Home.js';
import { LinksView } from './views/LinksView.js';
import { TodosView } from './views/TodosView.js';
import { ToolsView } from './views/ToolsView.js';
import { ToolPage } from './views/ToolPage.js';
import { WorkflowsView } from './views/WorkflowsView.js';
import { chatCanRun } from './chat-ready.js';
/**
 * The canvas page loads on demand: it brings React Flow and the whole
 * validator, which every other screen paid for on first load (UI audit A1).
 */
const WorkflowPage = lazy(() => import('./views/WorkflowPage.js').then((m) => ({ default: m.WorkflowPage })));
// A screen of its own, opened now and then: loaded when opened, which keeps
// the main bundle under its 500 kB line (D-151 pushed it over).
const OverlaysView = lazy(() => import('./views/OverlaysView.js').then((m) => ({ default: m.OverlaysView })));
import { ErrorBoundary } from './ErrorBoundary.js';
import { EngineSwitch } from './EngineSwitch.js';
import { paletteActions, putHandoff, type PaletteAction } from './palette-actions.js';
import { links as linksApi, type LinkRecord } from './api.js';
import { findLinks, tagQuery } from './links/find.js';
import { useVisibleInterval } from './visible-interval.js';
import './links/hub.css';
import { SettingsView } from './views/SettingsView.js';
import { Loading } from './views/shared.js';
import { LogsView } from './views/LogsView.js';
import { JobsView } from './views/JobsView.js';
import { DigestView } from './views/DigestView.js';
import { LibraryView } from './views/LibraryView.js';
import { useGlobalKeys, SHORTCUTS, GO_KEYS } from './keys.js';
import { Approvals } from './Cartouche.js';
import { Chat } from './Chat.js';
import { Orb, orbState } from './design/Orb.js';
import { ActivityFeed, useActivities } from './activity.js';
import { CreateProvider, useCreate } from './create/CreationManager.js';
import { PinsProvider } from './pins.js';
import { NavProvider, useHiddenNav } from './nav-prefs.js';
import { IconAction } from './ui/controls.js';
import { CivilDay } from './ui/marks.js';
import { sunForm } from './ui/egypt.js';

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

function useHashRoute(): { view: ViewId; id: string | null; query: string | null } {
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
 * hash can change by other routes — the back button, a link from another screen.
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

  // The same three parts of the day the sun itself was named in three (D-77).
  const sun = sunForm(hour);

  return (
    <span className="topbar-greeting">
      <span className="topbar-greeting__word" title={`${sun.name} — ${sun.means}.`}>
        {greeting}
      </span>
      <span className="clp-num topbar-greeting__when">
        {now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}
      </span>
      {/* And the same day in the calendar Egypt actually ran on (D-77).
          Three characters wide, next to a clock that is already there, and it
          changes every day — which is the difference between an easter egg and
          a mascot. Once a year it stops naming a month at all and names a god
          instead, because for five days there is no month to name. */}
      <CivilDay at={now} />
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
  const create = useCreate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Kept links, read once when the palette opens, so typing a word finds one
  // and `#tag` offers all of them (round 2). A failure here costs only the hits.
  const [kept, setKept] = useState<LinkRecord[]>([]);
  useEffect(() => {
    let live = true;
    linksApi.list().then((r) => { if (live) setKept(r.links); }).catch(() => { /* no hits, nothing broken */ });
    return () => { live = false; };
  }, []);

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
  const tagged = tagQuery(kept, query);
  const linkHits = findLinks(kept, query);
  // Rows in order: doing, all links with a tag, one link, going somewhere.
  const tagRows = tagged ? 1 : 0;
  const total = actions.length + tagRows + linkHits.length + destinations.length;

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
          /**
           * Handed to the form rather than created here (D-55).
           *
           * ⌘K used to create the watch outright, which meant it silently got
           * the whole-page mode — the one that fires on adverts and datestamps.
           * A watch you did not choose the terms of is a notification you will
           * learn to ignore, so the palette carries the address and the form
           * asks the one question that matters.
           *
           * Straight into the creation manager now, rather than through
           * `sessionStorage` to a form on the Jobs page. One fewer indirection,
           * and a draft the owner typed never touches storage.
           */
          onClose();
          create.open({ entity: 'watch', seed: { url: action.payload } });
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
          onClose();
          create.open({ entity: 'reminder', seed: { what: action.payload } });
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

  /** Opens every link with a tag from the gateway: a page may open only one window per keypress. */
  async function openTagged(ids: string[]): Promise<void> {
    setBusy(true); setProblem(null);
    try {
      if (ids.length > 30) { setProblem(`That tag has ${ids.length} links; open at most 30 at once from the Links screen.`); return; }
      await linksApi.open(ids);
      onClose();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function choose(index: number): void {
    // Enter used to act while a press was still in flight, around the disabled buttons (UI audit B7).
    if (busy) return;
    const action = actions[index];
    if (action) { void run(action); return; }

    let at = index - actions.length;
    if (tagged && at === 0) { void openTagged(tagged.ids); return; }
    at -= tagRows;
    const hit = linkHits[at];
    if (hit) {
      window.open(hit.url, '_blank', 'noopener,noreferrer');
      void linksApi.opened(hit.id).catch(() => { /* the count is a nicety */ });
      onClose();
      return;
    }
    const destination = destinations[at - linkHits.length];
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

          {tagged && (
            <button
              type="button"
              className={`clp-menu__item${actions.length === active ? ' is-active' : ''}`}
              disabled={busy}
              onClick={() => choose(actions.length)}
            >
              <span className="palette__verb clp-caps">open</span>
              {`All ${tagged.ids.length} links tagged ${tagged.tag}`}
            </button>
          )}

          {linkHits.map((l, i) => (
            <button
              key={l.id}
              type="button"
              className={`clp-menu__item${actions.length + tagRows + i === active ? ' is-active' : ''}`}
              onClick={() => choose(actions.length + tagRows + i)}
            >
              <span className="palette__verb clp-caps">link</span>
              {l.label ?? l.title}
              <span className="palette__hint">{l.service}</span>
            </button>
          ))}

          {actions.length + tagRows + linkHits.length > 0 && destinations.length > 0 && <div className="palette__rule" />}

          {destinations.map((d, i) => (
            <button
              key={d.id}
              type="button"
              className={`clp-menu__item${actions.length + tagRows + linkHits.length + i === active ? ' is-active' : ''}`}
              onClick={() => choose(actions.length + tagRows + linkHits.length + i)}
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

/**
 * The orb in the top bar, and the one place the shell listens to the feed
 * (performance audit, round 3): ShellBody used to, to count what runs, and
 * every activity event re-rendered the shell and the screen with it. A run
 * starting or ending asks for the approvals badge again, since runs are
 * what raise approvals.
 */
function TopbarOrb({ online, pendingApprovals, failed, onRunsChanged }: {
  online: boolean; pendingApprovals: number; failed: number; onRunsChanged: () => void;
}): ReactElement {
  const { running } = useActivities();
  const changed = useRef(onRunsChanged); changed.current = onRunsChanged;
  useEffect(() => { changed.current(); }, [running.length]);
  return (
    <Orb
      size={22}
      state={orbState({ online, pendingApprovals, running: running.length, failed })}
      onSelect={() => go(pendingApprovals > 0 ? 'approvals' : 'home')}
    />
  );
}

function ShellBody({ onSignedOut }: { onSignedOut: () => void }): ReactElement {
  const { view, id: routeId, query: routeQuery } = useHashRoute();
  const create = useCreate();
  const { hidden } = useHiddenNav();
  const [health, setHealth] = useState<Health | null>(null);
  const [caps, setCaps] = useState<CapabilityReport[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  /** Where anything urgent would land, beside the capability rows (D-102). */
  const [reach, setReach] = useState<Reach | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [booting, setBooting] = useState(true);
  const [pendingApprovals, setPendingApprovals] = useState(0);

  const load = useCallback(async () => {
    try {
      const [h, c] = await Promise.all([api.health(), api.capabilities()]);
      setHealth(h);
      setCaps(c.capabilities);
      setSummary(c.summary);
      setReach(c.reach);

      // The rail badge was hardcoded to zero, so a waiting approval was
      // invisible from every screen except its own.
      const a = await api.approvals().catch(() => ({ approvals: [] }));
      setPendingApprovals(a.approvals.length);
    } catch (err) {
      if (err instanceof Unauthorized) onSignedOut();
    } finally {
      setBooting(false);
    }
  }, [onSignedOut]);

  useEffect(() => { void load(); }, [load]);
  useClosedOnNavigation(useCallback(() => setPaletteOpen(false), []));

  // The badge was read once, with the capabilities, so it went stale both
  // ways: still counting approvals already decided, and blind to a new one
  // until a reload (UI audit B8). It is asked again on every move, whenever a
  // run starts or ends (runs are what raise approvals), and each minute while
  // the tab is in view.
  const refreshApprovals = useCallback(async () => {
    const a = await api.approvals().catch(() => null);
    if (a) setPendingApprovals(a.approvals.length);
  }, []);
  useEffect(() => { void refreshApprovals(); }, [view, routeId, refreshApprovals]);
  useVisibleInterval(() => { void refreshApprovals(); }, 60_000);

  /**
   * Show the owner where they are, even when the rail is taller than the screen.
   *
   * The rail scrolls on a short panel, and arriving on Logs while the rail is
   * showing Home is a dashboard that cannot answer "where am I". `nearest`
   * matters: it scrolls the one container that needs it, by the least it can,
   * and does nothing at all when the row is already in view — which is every
   * time on a screen tall enough, so nobody ever sees it move.
   */
  useEffect(() => {
    document.querySelector('.clp-sidenav__scroll .is-active')
      ?.scrollIntoView({ block: 'nearest' });
  }, [view]);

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
    onCreate: () => create.open(),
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

        {/* Three bands: the brand, a list that gives way, and the two ways out.
            Only the middle one scrolls (ledger #160). The rail is twenty
            destinations tall and a laptop is not, and what it used to do was not
            scroll but *clip* — `.app` hides its overflow, so on a 1366×768 panel
            Memory, Links, Logs, Settings and Sign out simply were not drawn.
            Pinning the foot outside the scroll region is what makes that
            impossible to reproduce, whatever the list above it does. */}
        <div className="clp-sidenav__scroll">
          {groupsWithItems(hidden).map(({ group, items }) => (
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
        </div>

        <div className="clp-sidenav__foot">
          {pinned().map((d) => (
            <button
              key={d.id}
              type="button"
              className={`clp-sidenav__item${view === d.id ? ' is-active' : ''}`}
              aria-current={view === d.id ? 'page' : undefined}
              onClick={() => go(d.id)}
            >
              {d.icon()}
              <span>{d.label}</span>
            </button>
          ))}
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
            <TopbarOrb online={health?.ok ?? false} pendingApprovals={pendingApprovals} failed={summary?.failed ?? 0}
                       onRunsChanged={() => void refreshApprovals()} />
            {/* In the top bar, because the moment you want it is the moment
                you notice the warning on it. */}
            <EngineSwitch />
            {/* Making something is a global act, not a property of the screen
                you happen to be on — so it lives in the chrome, beside ⌘K, and
                every page below is free of the form it used to carry. */}
            <IconAction
              label="Make something · c" icon={Icon.plus({ size: 17 })}
              onSelect={() => create.open()} below
            />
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
              must not blank the whole dashboard. */}
          <ErrorBoundary where={view} key={`${view}/${routeId ?? ''}`}>
          {booting && <Loading />}

          {!booting && view === 'home' && (
            <Home
              health={health}
              summary={summary}
              caps={caps}
              pendingApprovals={pendingApprovals}
              onChanged={() => void load()}
            />
          )}

          {!booting && view === 'chat' && (
            <Chat
              engineReady={chatCanRun(caps)}
              conversationId={routeId}
            />
          )}
          {!booting && view === 'todos' && <TodosView />}
          {!booting && view === 'approvals' && <Approvals />}
          {/* One optional segment names the tool. The list and the tool are
              different screens, not one screen with a row expanded. */}
          {!booting && view === 'tools' && (routeId ? <ToolPage name={routeId} /> : <ToolsView />)}
          {!booting && view === 'workflows' && (routeId
            ? <Suspense fallback={<Loading rows={6} />}><WorkflowPage name={routeId} query={routeQuery} /></Suspense>
            : <WorkflowsView />)}
          {!booting && view === 'overlays' && <Suspense fallback={<Loading rows={4} />}><OverlaysView /></Suspense>}
          {!booting && view === 'jobs' && <JobsView />}
          {!booting && view === 'digest' && <DigestView />}
          {!booting && view === 'library' && <LibraryView />}
          {!booting && view === 'links' && <LinksView />}
          {!booting && view === 'logs' && <LogsView />}
          {!booting && view === 'settings' && summary && (
            <SettingsView caps={caps} summary={summary} reach={reach ?? undefined}
                          onChanged={() => void load()} />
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
  /**
   * One creation manager for the whole app, above the router.
   *
   * Mounted here so `c` works on every screen and so the modal survives the
   * navigation it performs — "make it, then go and look" would otherwise
   * unmount the dialog announcing that it worked.
   *
   * Screens learn to reload by reading `useCreate().created` — see the note on
   * that field.
   */
  return (
    <ActivityFeed>
      <NavProvider>
        <PinsProvider>
          <CreateProvider>
            <ShellBody onSignedOut={onSignedOut} />
          </CreateProvider>
        </PinsProvider>
      </NavProvider>
    </ActivityFeed>
  );
}
