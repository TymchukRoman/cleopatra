import { useEffect, useRef, useState, type ReactElement } from 'react';
import { speak, speechSupported, stopSpeaking } from './speech.js';
import { api as core, conversations as api, type Conversation } from './api.js';
import { useActivities } from './activity.js';
import { turnElsewhere } from './chat-elsewhere.js';
import './chat-elsewhere.css';
import { Markdown } from './Markdown.js';
import { Transcript, type TranscriptEvent } from './Transcript.js';
import { ChatOptions } from './ChatOptions.js';
import { takeHandoff } from './palette-actions.js';
import type { RunOptionsChoice } from './api.js';
import { go } from './nav.js';
import { pinMenuItem, usePins } from './pins.js';
import { IconAction, RowMenu } from './ui/controls.js';
import { Icon } from './design/icons.js';

/**
 * Chat (Design §8).
 *
 * Two things were wrong with this and they had the same cause: nothing was
 * written down. The transcript lived in a React state array, so a reload emptied
 * the pane — while the server went on resuming a `claude` session that still had
 * every word of it. Cleopatra remembered a conversation the owner could not see.
 *
 * So the transcript is now the record. A conversation is a row, messages are
 * rows, and the list on the left is that record rather than this component's
 * memory. Each conversation has its own session key, which is what makes a
 * second conversation a second conversation.
 *
 * The other complaint was that a working turn looked identical to a broken one.
 * Streaming is the primary animation and nothing should compete with it — but
 * before the first token there is nothing to compete with, and a tool-using turn
 * can be forty seconds of that. The server now says what it is doing, and that
 * line sits under the last message until text starts arriving.
 *
 * The read-aloud control is output-only (D-23). It is a play affordance and must
 * never render as a listening state — there is no microphone anywhere in this
 * product, and a UI that hints otherwise would be lying about what it does.
 */

/**
 * Where the chat connection stands (round 2).
 *
 * `reconnecting` is a drop being retried on its own. `signed-out` is the
 * gateway saying the session is no longer valid, which no retry can fix.
 */
type Link = 'connecting' | 'open' | 'reconnecting' | 'signed-out';

/** Waits between attempts after a drop: quick at first, then every fifteen seconds. */
const RECONNECT_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

interface Message {
  role: 'you' | 'cleopatra';
  text: string;
  meta?: string;
  error?: boolean;
  /**
   * What the run did, in order (issue 5).
   *
   * Kept on the message rather than in a separate live-only buffer, so a reload
   * shows the work and not just the answer — the same mistake the transcript
   * itself was written to stop repeating.
   */
  transcript?: TranscriptEvent[];
}

/**
 * The line under an answer: where it went, what it cost, how it ended.
 *
 * The model comes first because on auto it is the fact the owner cannot
 * otherwise recover — turns and tokens are interesting, "this ran locally and
 * spent no quota" is actionable. The engine is named only when it is not the
 * subscription, so the common case stays short.
 */
function metaLine(
  m: { turns?: number; tokens?: number; stoppedBy?: string },
  routed?: { engine: string; model: string } | null,
): string | undefined {
  if (m.turns === undefined) return undefined;

  const where = routed
    ? `${routed.model}${routed.engine === 'claude-subscription' ? '' : ` on ${routed.engine}`} · `
    : '';
  return where
    + `${m.turns} turn${m.turns === 1 ? '' : 's'} · ${(m.tokens ?? 0).toLocaleString()} tokens`
    + (m.stoppedBy && m.stoppedBy !== 'end' ? ` · stopped: ${m.stoppedBy}` : '');
}

export function Chat({ engineReady, conversationId }: {
  engineReady: boolean;
  conversationId: string | null;
}): ReactElement {
  const [messages, setMessages] = useState<Message[]>([]);
  const [list, setList] = useState<Conversation[]>([]);
  const [active, setActive] = useState<string | null>(conversationId);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  /** What the run is doing before any text arrives. Cleared by the first token. */
  const [doing, setDoing] = useState<string | null>(null);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);
  const [link, setLink] = useState<Link>('connecting');
  /** Where this turn was sent, and why (D-57). Cleared when a new turn starts. */
  const [routed, setRouted] = useState<
    { engine: string; model: string; effort: string; reason: string } | null
  >(null);
  /**
   * The same value, in a ref.
   *
   * The socket handler is registered once and closes over the first render's
   * state, so reading `routed` inside it would always see `null` — the exact
   * shape of bug that made `doing` need one too.
   */
  const routedRef = useRef<typeof routed>(null);
  /** Which conversation is being renamed, and the draft for it (D-55). */
  /** Which conversation was just kept, for the tick (D-62). */
  const [kept, setKept] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const socketRef = useRef<WebSocket | null>(null);
  /** Read inside `send`, which is called from a form handler, not a render. */
  const optionsRef = useRef<RunOptionsChoice>({});
  const endRef = useRef<HTMLDivElement | null>(null);
  /** Read inside socket callbacks, which close over the first render's state. */
  const activeRef = useRef<string | null>(conversationId);

  /**
   * A turn of this conversation still going on the server, asked before a
   * reload or from another window (owner report, round 3): shown with its
   * step and a Stop, and its answer read in when it ends. The page that
   * asked was the only one that ever heard the answer arrive.
   */
  const feed = useActivities();
  const elsewhere = turnElsewhere(feed.running, active, busy);
  const watchingRef = useRef<string | null>(null);
  useEffect(() => {
    if (elsewhere) { watchingRef.current = elsewhere.id; return; }
    if (watchingRef.current && activeRef.current) { watchingRef.current = null; loadHistory(activeRef.current); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elsewhere?.id]);
  /**
   * What was last sent, so cancelling can put it back in the box.
   *
   * The whole reason to cancel is usually that the prompt was wrong — handing it
   * back to be edited is the point, and retyping it is the thing being avoided.
   */
  const lastSentRef = useRef('');

  function refreshList(): void {
    void api.list().then(({ conversations }) => setList(conversations)).catch(() => {});
  }

  /**
   * The list, loaded on mount — unconditionally (issue 1).
   *
   * This used to live inside the effect below, behind `if (conversationId)
   * return`, and the sidebar was empty every time. The reason is two floors up:
   * `Shell` keys its ErrorBoundary on `${view}/${routeId}`, so navigating from
   * `#/chat` to `#/chat/<id>` **remounts this component**. The mount that had no
   * id fetched the list and then navigated; the mount that resulted had an id,
   * took the early return, and never fetched anything.
   *
   * Which is to say the auto-open worked and destroyed its own evidence. Loading
   * the list is not conditional on anything, so it is no longer written as
   * though it were.
   */
  useEffect(() => { refreshList(); }, []);

  /**
   * Open the most recent conversation when none is named.
   *
   * Landing on `#/chat` after a reload used to show "Nothing said yet" beside a
   * sidebar full of conversations — the transcript was kept and then not shown.
   * Every chat application resumes where you were; this is that.
   */
  useEffect(() => {
    if (conversationId) return;
    void api.list().then(({ conversations }) => {
      const latest = conversations[0];
      if (latest) go('chat', latest.id);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // Opening a conversation from elsewhere — a project page, the palette — is a
  // hash change, not a remount, so the id has to be watched rather than read once.
  /**
   * A conversation as the gateway kept it.
   *
   * Also how a reply that finished while the connection was down reaches the
   * screen (round 2). An answer to a conversation the owner has since left is
   * dropped rather than drawn over the one now open.
   */
  function loadHistory(id: string, onFailure?: () => void): void {
    void api.get(id)
      .then(({ messages: history }) => {
        if (activeRef.current !== id) return;
        setMessages(history.map((m) => ({
          role: m.role === 'owner' ? 'you' : 'cleopatra',
          text: m.text,
          ...(m.meta?.error ? { error: true } : {}),
          ...(m.meta?.transcript ? { transcript: m.meta.transcript } : {}),
          ...(metaLine(m.meta ?? {}) ? { meta: metaLine(m.meta ?? {})! } : {}),
        })));
      })
      .catch(() => { if (activeRef.current === id) onFailure?.(); });
  }

  useEffect(() => {
    setActive(conversationId);
    activeRef.current = conversationId;
    if (!conversationId) { setMessages([]); return; }
    loadHistory(conversationId, () => setMessages([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  /**
   * The connection, and its replacement when it drops (UI audit, round 2).
   *
   * It was opened once. After the Restart button in Settings, a closed laptop
   * lid or a network blip, chat said "reload to sign in again" until someone
   * did, and nothing had been wrong with the sign-in. A drop is now retried on
   * its own, quickly at first and then every fifteen seconds, and at once when
   * the tab comes back into view or the network returns. A close with 1008 is
   * the gateway ending the session, which no retry fixes, so that one stops
   * and says so.
   */
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    let disposed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    /** "Could not reach" is said once per outage, not once per attempt. */
    let saidUnreachable = false;
    /** Dropped in the middle of an answer: read the conversation again once back. */
    let rereadOnOpen = false;

    const onFrame = (event: MessageEvent<string>): void => {
      let frame: { type: string; data: unknown };
      try {
        frame = JSON.parse(event.data) as { type: string; data: unknown };
      } catch {
        return;   // one frame that cannot be read is not worth ending the chat for
      }
      const { type, data } = frame;

      // The server opened one for us because we sent a message without naming
      // one. Adopt it, so the next message lands in the same conversation.
      if (type === 'conversation') {
        const conversation = data as Conversation;
        activeRef.current = conversation.id;
        setActive(conversation.id);
        refreshList();
        return;
      }
      if (type === 'step') {
        setDoing(String((data as { text: string }).text));
        return;
      }

      /**
       * Which model answered, kept past the answer (D-57).
       *
       * The server has always sent this — engine, model, effort and the
       * router's own sentence — and the client dropped the frame on the floor.
       * The only trace was a step line reading "Thinking with …", and `doing`
       * is cleared by the first token, so the moment an answer arrived there
       * was nothing left saying where it came from.
       *
       * On auto that is the question: this turn either spent subscription quota
       * or ran on the owner's own GPU, and the two look identical afterwards.
       */
      if (type === 'routed') {
        const d = data as { engine: string; model: string; effort: string; reason: string };
        setRouted(d);
        routedRef.current = d;
        return;
      }

      // A block of work — thinking, a tool call, its result — appended to the
      // reply being built. This is what makes a forty-second tool-using turn
      // legible while it happens rather than after (issue 5).
      if (type === 'transcript') {
        setMessages((prev) => {
          const next = [...prev];
          const last = next.at(-1);
          if (last?.role !== 'cleopatra') return prev;
          next[next.length - 1] = {
            ...last,
            transcript: [...(last.transcript ?? []), data as TranscriptEvent],
          };
          return next;
        });
        return;
      }

      setMessages((prev) => {
        const next = [...prev];
        const last = next.at(-1);

        if (type === 'delta' && last?.role === 'cleopatra') {
          next[next.length - 1] = { ...last, text: last.text + String(data) };
          return next;
        }
        if (type === 'done' && last?.role === 'cleopatra') {
          const d = data as {
            turns: number; tokens: number; stoppedBy: string; text?: string;
            transcript?: TranscriptEvent[];
          };
          next[next.length - 1] = {
            ...last,
            // Prefer what streamed; fall back to the assembled text, which is what
            // a tool-using run may leave when its final turn emits no delta.
            text: last.text || (d.text ?? ''),
            // The server's copy is authoritative — a socket that dropped a frame
            // mid-run would otherwise leave a transcript with a hole in it.
            ...(d.transcript?.length ? { transcript: d.transcript } : {}),
            ...(metaLine(d, routedRef.current) ? { meta: metaLine(d, routedRef.current)! } : {}),
          };
          return next;
        }
        if (type === 'error') {
          next.push({ role: 'cleopatra', text: String(data), error: true });
          return next;
        }
        return next;
      });

      if (type === 'delta') setDoing(null);
      if (type === 'done' || type === 'error') {
        setBusy(false);
        setDoing(null);
        refreshList();
      }
    };

    /**
     * A dropped socket must never be silent — and must say WHICH thing went wrong.
     *
     * The server closes with 1008 and a reason when the session is not valid, and
     * the browser reports a bare 1006 when it could not connect at all. Those need
     * different sentences: one is "sign in again", the other is "she is not
     * running". An earlier version printed the sign-in message for both, which
     * sent people to re-authenticate against a gateway that was simply down.
     */
    const connect = (): void => {
      if (disposed) return;
      if (retry !== null) { clearTimeout(retry); retry = null; }
      const socket = new WebSocket(`${protocol}://${window.location.host}/api/chat`);
      socketRef.current = socket;
      let opened = false;

      socket.onopen = () => {
        opened = true;
        attempt = 0;
        saidUnreachable = false;
        setLink('open');
        if (rereadOnOpen && activeRef.current) loadHistory(activeRef.current);
        rereadOnOpen = false;
      };
      socket.onmessage = onFrame;
      socket.onclose = (event: CloseEvent) => {
        if (disposed || socketRef.current !== socket) return;
        setDoing(null);
        setBusy((was) => { if (was) rereadOnOpen = true; return false; });

        // The gateway accepts the upgrade and then closes with 1008, so this
        // arrives after an open. It used to be dropped for exactly that reason.
        if (event.code === 1008) {
          setLink('signed-out');
          setMessages((prev) => [...prev, {
            role: 'cleopatra',
            text: `${event.reason || 'Your session is no longer valid'} — reload the page and sign in again.`,
            error: true,
          }]);
          return;
        }

        if (!opened && !saidUnreachable) {
          saidUnreachable = true;
          setMessages((prev) => [...prev, {
            role: 'cleopatra',
            text: 'I could not reach the gateway. I will keep trying; check that it is running (`cleo start`).',
            error: true,
          }]);
        }
        setLink('reconnecting');
        const wait = RECONNECT_MS[Math.min(attempt, RECONNECT_MS.length - 1)] ?? 15_000;
        attempt += 1;
        retry = setTimeout(connect, wait);
      };
    };

    /** Back in view, or back online: no need to sit out the rest of a wait. */
    const soon = (): void => { if (retry !== null && !document.hidden) connect(); };

    connect();
    window.addEventListener('online', soon);
    document.addEventListener('visibilitychange', soon);
    return () => {
      disposed = true;
      if (retry !== null) clearTimeout(retry);
      window.removeEventListener('online', soon);
      document.removeEventListener('visibilitychange', soon);
      socketRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, doing]);

  /**
   * A question typed into ⌘K arrives here (D-49).
   *
   * Waits for the socket rather than firing on mount: the palette navigates and
   * the connection opens a moment later, and a send into a socket that is still
   * connecting is silently dropped. Consumed once — `takeHandoff` clears it — so
   * it does not re-send on every reconnect.
   */
  useEffect(() => {
    if (link !== 'open' || busy) return;
    const handed = takeHandoff('chat');
    if (!handed) return;

    setMessages((prev) => [...prev, { role: 'you', text: handed }, { role: 'cleopatra', text: '' }]);
    socketRef.current?.send(JSON.stringify({
      prompt: handed,
      ...(activeRef.current ? { conversationId: activeRef.current } : {}),
    }));
    setBusy(true);
    setDoing('Starting');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link]);

  function send(e: React.FormEvent | React.KeyboardEvent): void {
    e.preventDefault();
    const text = draft.trim();
    if (!text || busy || !socketRef.current) return;
    if (link !== 'open') {
      setMessages((prev) => [...prev, {
        role: 'cleopatra',
        text: 'Not connected right now. Reload the page — if that does not help, check that the gateway is running.',
        error: true,
      }]);
      return;
    }

    /**
     * A new turn is routed afresh.
     *
     * Without this the second message inherits the first's model on its meta
     * line, which is worse than saying nothing — the whole point is that auto
     * may send this turn somewhere else.
     */
    setRouted(null);
    routedRef.current = null;

    setMessages((prev) => [...prev, { role: 'you', text }, { role: 'cleopatra', text: '' }]);
    socketRef.current.send(JSON.stringify({
      prompt: text,
      ...(activeRef.current ? { conversationId: activeRef.current } : {}),
      // Per message rather than per conversation: the owner can raise the effort
      // for one hard question without the thread staying expensive afterwards.
      ...(Object.keys(optionsRef.current).length > 0 ? { options: optionsRef.current } : {}),
    }));
    lastSentRef.current = text;
    setDraft('');
    setBusy(true);
    setDoing('Starting');
  }

  /**
   * Stop generating, and hand the prompt back (issue 2).
   *
   * The gateway kills the child and keeps whatever it had written — a stopped
   * run that discarded its half-written answer would punish you twice for
   * changing your mind. The prompt goes back in the box because wanting to edit
   * it is nearly always *why* you pressed stop.
   */
  function cancel(): void {
    socketRef.current?.send(JSON.stringify({ stop: true }));
    setDraft((current) => current || lastSentRef.current);
    setDoing('Stopping');
  }

  function toggleSpeak(index: number, text: string): void {
    if (speakingIndex === index) { stopSpeaking(); setSpeakingIndex(null); return; }
    setSpeakingIndex(index);
    speak(text, () => setSpeakingIndex(null));
  }

  async function startNew(): Promise<void> {
    const { conversation } = await api.create();
    refreshList();
    go('chat', conversation.id);
  }

  /**
   * Committed on blur and on Enter, abandoned on Escape.
   *
   * An empty name falls back to what was there — a conversation with no title
   * is a row you cannot pick out of a sidebar.
   */
  async function commitRename(id: string): Promise<void> {
    const next = draftTitle.trim();
    setRenaming(null);
    if (!next) return;
    await api.rename(id, next);
    refreshList();
  }

  async function keep(id: string): Promise<void> {
    await api.keep(id);
    setKept(id);
    // Long enough to read, short enough not to look like state.
    setTimeout(() => setKept(null), 2_000);
  }

  /**
   * Splits one and opens the branch (D-72).
   *
   * Goes straight to the new conversation: forking and staying where you were
   * would mean finding it in the list, and the reason to fork is to say the
   * next thing somewhere else.
   */
  async function branch(id: string): Promise<void> {
    const { conversation } = await api.fork(id);
    refreshList();
    go('chat', conversation.id);
  }

  /** Read once for the whole list; see the note in `pins.tsx`. */
  const pins = usePins();

  async function remove(id: string): Promise<void> {
    await api.remove(id).catch(() => {});
    refreshList();
    if (active === id) go('chat');
  }

  return (
    <div className="chat-layout">
      <aside className="chat-list">
        <button className="clp-btn clp-btn--secondary clp-btn--md" type="button" onClick={() => void startNew()}>
          New conversation
        </button>

        <div className="chat-list__scroll">
          {list.length === 0 && (
            <p className="chat-list__none">Nothing yet. Say something and it will be kept.</p>
          )}
          {list.map((conversation) => (
            <div
              className={`chat-list__item${conversation.id === active ? ' is-active' : ''}`
                + `${pins.isPinned(`#/chat/${conversation.id}`) ? ' is-pinned' : ''}`}
              key={conversation.id}
            >
              {/*
                * Renaming was built and unreachable (D-55).
                *
                * Titles are generated from the first message, which is right
                * most of the time and wrong exactly when a conversation turns
                * into something worth keeping. `conversations.rename` existed
                * and no screen called it. It is a menu item now as well as a
                * double-click, because a gesture with no visible equivalent is
                * a feature only its author knows about.
                */}
              {renaming === conversation.id ? (
                <input
                  className="clp-input clp-input--sm chat-list__rename"
                  value={draftTitle} autoFocus aria-label="Conversation name"
                  onChange={(e) => setDraftTitle(e.target.value)}
                  onBlur={() => void commitRename(conversation.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commitRename(conversation.id);
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <button
                  type="button" className="chat-list__title"
                  onClick={() => go('chat', conversation.id)}
                  onDoubleClick={() => {
                    setRenaming(conversation.id);
                    setDraftTitle(conversation.title);
                  }}
                >
                  <span className="clip" title={conversation.title}>{conversation.title}</span>
                </button>
              )}

              {/*
                * The row used to carry five text buttons — rename, keep,
                * branch, pin, delete — in a 260px column. At that width the
                * title had about eighty pixels left and every conversation
                * read as "Ho…".
                *
                * Everything is behind `⋯` now, the pin included. It was left
                * inline at first because it shows *state* — but the state does
                * not need a control to carry it: the row itself is marked
                * (`.is-pinned` draws the gold edge), which says the same thing
                * in no width at all. That is the better trade in a column this
                * narrow, and the menu item still says which way it will go.
                */}
              <RowMenu
                label={`Actions for ${conversation.title}`}
                items={[
                  pinMenuItem(
                    { kind: 'chat', label: conversation.title, href: `#/chat/${conversation.id}` },
                    pins,
                  ),
                  {
                    label: 'Rename', icon: Icon.edit({ size: 15 }),
                    onSelect: () => {
                      setRenaming(conversation.id);
                      setDraftTitle(conversation.title);
                    },
                  },
                  {
                    /*
                     * Keep it as a document (D-62). The Library held what a
                     * tool or an automation wrote and nothing the two of you
                     * worked out together.
                     */
                    label: kept === conversation.id ? 'Kept in the Library' : 'Keep in the Library',
                    icon: Icon.book({ size: 15 }),
                    disabled: kept === conversation.id,
                    onSelect: () => void keep(conversation.id),
                  },
                  {
                    /*
                     * Try a different direction (D-72). Chat was one line with
                     * no branches: a conversation that had gone somewhere useful
                     * and then somewhere wrong could only be continued or
                     * deleted, so going back to the good part meant retyping it.
                     */
                    label: 'Branch off here', icon: Icon.branch({ size: 15 }),
                    onSelect: () => void branch(conversation.id),
                  },
                  {
                    label: 'Delete', icon: Icon.trash({ size: 15 }),
                    danger: true, separated: true,
                    onSelect: () => void remove(conversation.id),
                  },
                ]}
              />
            </div>
          ))}
        </div>
      </aside>

      <div className="chat">
        <div className="chat-log" role="log" aria-live="polite" aria-label="Conversation">
          {messages.length === 0 && (
            <div className="clp-empty">
              <div className="clp-empty__title">
                {engineReady ? 'Nothing said yet' : 'Connect Claude to talk'}
              </div>
              <div className="clp-empty__desc">
                {engineReady
                  ? 'Say something. Long answers stream as they are written, and everything said is kept.'
                  : 'Cleo needs Claude connected before it can answer. Settings → Connections.'}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            // An empty bubble is not a message. The placeholder sits there until
            // the first token arrives, and rendering it drew a small blank card
            // above the "thinking" line that read as a glitch.
            m.role === 'cleopatra' && !m.text && !m.transcript?.length ? null : (
            <div className="chat-msg" data-role={m.role} key={i} data-error={m.error ? 'true' : undefined}>
              {/* The work first, then the answer — the order it happened in.
                  Text blocks are suppressed here: they are the same sentences
                  the bubble below already streamed. */}
              {m.role === 'cleopatra' && m.transcript && (
                <Transcript events={m.transcript} showText={false} />
              )}
              {/*
                * Her answers are markdown; yours are what you typed.
                *
                * Rendering the owner's own message through the parser would
                * reinterpret their asterisks and swallow their indentation —
                * what they typed is what they meant.
                */}
              {m.text && (m.role === 'cleopatra'
                ? <div className="chat-msg__text"><Markdown text={m.text} /></div>
                : <div className="chat-msg__text chat-msg__text--plain">{m.text}</div>
              )}
              {/*
                * One lane under the answer: what it cost, and what you can do
                * with it.
                *
                * The receipt was a line and “Read aloud” was a text button on
                * the line below it, so every answer ended in two rows of
                * furniture — one of them a full-width button for something
                * used occasionally. Same information, one row, and the action
                * is an icon that lights up while it is speaking.
                */}
              {(m.meta || (m.role === 'cleopatra' && m.text && speechSupported())) && (
                <div className="chat-foot">
                  {m.meta && <span className="chat-meta">{m.meta}</span>}
                  <span className="chat-foot__spacer" />
                  {m.role === 'cleopatra' && m.text && speechSupported() && (
                    <IconAction
                      label={speakingIndex === i ? 'Stop reading' : 'Read aloud'}
                      icon={speakingIndex === i ? Icon.close({ size: 14 }) : Icon.send({ size: 14 })}
                      on={speakingIndex === i}
                      onSelect={() => toggleSpeak(i, m.text)}
                    />
                  )}
                </div>
              )}
            </div>
            )
          ))}

          {/* What she is doing, while there is no text to show for it yet. */}
          {doing && (
            <p className="chat-thinking" role="status">
              <span className="activity-line__pulse" aria-hidden="true" />
              {doing}
            </p>
          )}
          <div ref={endRef} />
        </div>

        <ChatOptions
          conversationId={active}
          onChange={(choice) => { optionsRef.current = choice; }}
        />

        {elsewhere && (
          <div className="chat-elsewhere" role="status">
            <span className="chat-elsewhere__dot" aria-hidden="true" />
            <span className="chat-elsewhere__text">
              Cleo is still answering this{elsewhere.steps.at(-1) ? ` — ${elsewhere.steps.at(-1)!.text}` : ''}. The answer appears here when it is done.
            </span>
            {elsewhere.taskId && (
              <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                onClick={() => void core.stopTask(elsewhere.taskId!).catch(() => {})}>
                Stop
              </button>
            )}
          </div>
        )}

        <form className="chat-compose" onSubmit={send}>
          {/*
            * A textarea, not an input (issue 2).
            *
            * An input cannot hold a newline at all, so a multi-line prompt —
            * a snippet, a list of three things — had to be typed as one run-on
            * line. Enter sends because that is what a chat box does; Shift+Enter
            * inserts the newline, which is the convention everywhere that has
            * both.
            */}
          <textarea
            className="clp-input chat-compose__box"
            rows={1}
            value={draft}
            placeholder={
              link === 'signed-out' ? 'Signed out — reload to sign in again'
                : link === 'reconnecting' ? 'Reconnecting…'
                : link === 'connecting' ? 'Connecting…'
                : engineReady ? 'Say something… (Shift+Enter for a new line)' : 'Connect Claude first'
            }
            aria-label="Message"
            disabled={!engineReady || link !== 'open'}
            onChange={(e) => {
              setDraft(e.target.value);
              // Grows with the text and stops at a third of the window, so a
              // long paste does not push the conversation off the screen.
              const box = e.currentTarget;
              box.style.height = 'auto';
              box.style.height = `${Math.min(box.scrollHeight, window.innerHeight / 3)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey) return;
              // A composition in progress — an IME candidate window — takes
              // Enter for itself. Sending here would eat the character.
              if (e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (draft.trim() && !busy && !elsewhere) send(e);
            }}
          />
          {busy ? (
            <button className="clp-btn clp-btn--secondary clp-btn--md" type="button" onClick={cancel}>
              Stop
            </button>
          ) : (
            <button className="clp-btn clp-btn--primary clp-btn--md" type="submit"
              disabled={!draft.trim() || !engineReady || link !== 'open' || elsewhere !== null}
            >
              {link === 'signed-out' ? 'Signed out' : link === 'reconnecting' ? 'Reconnecting' : 'Send'}
            </button>
          )}
          {(link === 'signed-out' || link === 'reconnecting') && (
            <button className="clp-btn clp-btn--secondary clp-btn--md" type="button" onClick={() => window.location.reload()}>
              Reload
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
