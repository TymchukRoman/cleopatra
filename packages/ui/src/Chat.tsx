import { useEffect, useRef, useState, type ReactElement } from 'react';
import { speak, speechSupported, stopSpeaking } from './speech.js';

/**
 * Chat (Design §8).
 *
 * Streaming is the product's primary animation, so nothing here competes with it:
 * no spinner, no typing dots, just the text arriving. Cleopatra's messages carry a
 * lapis accent bar; tool activity collapses to a single row that expands.
 *
 * The read-aloud control is output-only (D-23). It is a play affordance and must
 * never render as a listening state — there is no microphone anywhere in this
 * product, and a UI that hints otherwise would be lying about what it does.
 */

type Link = 'connecting' | 'open' | 'lost';

interface Message {
  role: 'you' | 'cleopatra';
  text: string;
  meta?: string;
  error?: boolean;
}

export function Chat({ engineReady }: { engineReady: boolean }): ReactElement {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);
  const [link, setLink] = useState<Link>('connecting');
  const socketRef = useRef<WebSocket | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${protocol}://${window.location.host}/api/chat`);
    socketRef.current = socket;
    let everOpened = false;

    socket.onopen = () => { everOpened = true; setLink('open'); };

    socket.onmessage = (event: MessageEvent<string>) => {
      const { type, data } = JSON.parse(event.data) as { type: string; data: unknown };

      setMessages((prev) => {
        const next = [...prev];
        const last = next.at(-1);

        if (type === 'delta' && last?.role === 'cleopatra') {
          next[next.length - 1] = { ...last, text: last.text + String(data) };
          return next;
        }
        if (type === 'done' && last?.role === 'cleopatra') {
          const d = data as { turns: number; tokens: number; stoppedBy: string; text?: string };
          next[next.length - 1] = {
            ...last,
            // Prefer what streamed; fall back to the assembled text, which is what
            // a tool-using run may leave when its final turn emits no delta.
            text: last.text || (d.text ?? ''),
            meta: `${d.turns} turn${d.turns === 1 ? '' : 's'} · ${d.tokens.toLocaleString()} tokens` +
              (d.stoppedBy === 'end' ? '' : ` · stopped: ${d.stoppedBy}`),
          };
          return next;
        }
        if (type === 'error') {
          next.push({ role: 'cleopatra', text: String(data), error: true });
          return next;
        }
        return next;
      });

      if (type === 'done' || type === 'error') setBusy(false);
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
    socket.onclose = (event: CloseEvent) => {
      setBusy(false);
      setLink('lost');
      if (everOpened) return;

      const signedOut = event.code === 1008;
      setMessages((prev) => [...prev, {
        role: 'cleopatra',
        text: signedOut
          ? `${event.reason || 'Your session is no longer valid'} — reload the page and sign in again.`
          : 'I could not reach the gateway. Check that it is running (`cleo start`), then reload.',
        error: true,
      }]);
    };
    return () => socket.close();
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  function send(e: React.FormEvent): void {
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

    setMessages((prev) => [...prev, { role: 'you', text }, { role: 'cleopatra', text: '' }]);
    socketRef.current.send(JSON.stringify({ prompt: text }));
    setDraft('');
    setBusy(true);
  }

  function toggleSpeak(index: number, text: string): void {
    if (speakingIndex === index) { stopSpeaking(); setSpeakingIndex(null); return; }
    setSpeakingIndex(index);
    speak(text, () => setSpeakingIndex(null));
  }

  return (
    <div className="chat">
      <div className="chat-log" role="log" aria-live="polite" aria-label="Conversation">
        {messages.length === 0 && (
          <div className="clp-empty">
            <div className="clp-empty__title">
              {engineReady ? 'No conversation yet' : 'Connect Claude to talk'}
            </div>
            <div className="clp-empty__desc">
              {engineReady
                ? 'Say something. Long answers stream as they are written.'
                : 'Cleopatra needs Claude connected before she can answer. Settings → Connections.'}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div className="chat-msg" data-role={m.role} key={i} data-error={m.error ? 'true' : undefined}>
            <div className="chat-msg__text">{m.text || (m.role === 'cleopatra' && busy ? '' : m.text)}</div>
            {m.meta && <div className="chat-meta">{m.meta}</div>}
            {m.role === 'cleopatra' && m.text && speechSupported() && (
              <button
                className="clp-btn clp-btn--ghost clp-btn--sm chat-msg__speak"
                type="button"
                aria-label={speakingIndex === i ? 'Stop reading aloud' : 'Read aloud'}
                onClick={() => toggleSpeak(i, m.text)}
              >
                {speakingIndex === i ? 'Stop' : 'Read aloud'}
              </button>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form className="chat-compose" onSubmit={send}>
        <input
          className="clp-input"
          type="text"
          value={draft}
          placeholder={
            link === 'lost' ? 'Disconnected — reload to sign in again'
              : link === 'connecting' ? 'Connecting…'
              : engineReady ? 'Say something…' : 'Connect Claude first'
          }
          aria-label="Message"
          disabled={!engineReady || link !== 'open'}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!draft.trim() || busy || !engineReady || link !== 'open'}>
          {busy ? 'Thinking…' : link === 'lost' ? 'Disconnected' : 'Send'}
        </button>
        {link === 'lost' && (
          <button className="clp-btn clp-btn--secondary clp-btn--md" type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        )}
      </form>
    </div>
  );
}
