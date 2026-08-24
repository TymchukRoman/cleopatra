import { useState, type ReactElement } from 'react';

/**
 * What a run did, shown the way Claude Code shows it (issue 5).
 *
 * The complaint was that chat gave an answer where Claude Code gives work: a
 * turn that read four files and ran the tests looked identical to one that sat
 * there. The events existed the whole time — the classifier was throwing them
 * away — so this is the render half of that fix.
 *
 * Three rules, all of them about not drowning the answer:
 *
 *   **The answer is the loudest thing on screen.** Tool calls and thinking are
 *   quieter than prose and indented under it. A transcript that competes with
 *   the reply has replaced one problem with another.
 *
 *   **Tool calls open, results closed.** What she chose to do is short and worth
 *   reading; what came back is often two hundred lines of file. The call is the
 *   decision, the result is the evidence — and evidence is what you go and look
 *   at, not what you are handed.
 *
 *   **Nothing here is markup.** Every value is rendered as text into an element,
 *   never as HTML. Tool results contain whatever the web, a repository or a
 *   command's stdout happened to contain, and this page holds a live session.
 *
 * Secrets are already gone by the time this renders — `runner/transcript.ts`
 * scrubs on the way out of the run, so there is no path where a credential
 * reaches this component and it must not try to scrub again.
 */

export type TranscriptEvent =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string; redacted?: boolean }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; content: string; isError: boolean; truncated?: boolean };

/**
 * A tool call's arguments, on one line when they fit.
 *
 * `repo_read {path: "src/a.ts"}` is a sentence. The same thing pretty-printed
 * over four lines is a paragraph, and a turn with six calls becomes a wall.
 */
function summariseInput(input: unknown): string {
  if (input === null || input === undefined) return '';
  if (typeof input !== 'object') return String(input);

  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length === 0) return '';

  const flat = entries
    .map(([key, value]) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      const shown = text === undefined ? '' : text;
      return `${key}: ${shown.length > 80 ? `${shown.slice(0, 79)}…` : shown}`;
    })
    .join(', ');

  return flat.length > 160 ? `${flat.slice(0, 159)}…` : flat;
}

/** The full arguments, for when the summary is not enough. */
function fullInput(input: unknown): string {
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

function ToolCall({ event, result }: {
  event: Extract<TranscriptEvent, { type: 'tool_use' }>;
  result: Extract<TranscriptEvent, { type: 'tool_result' }> | undefined;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const summary = summariseInput(event.input);

  return (
    <div className="tx-tool" data-state={result?.isError ? 'failed' : result ? 'done' : 'running'}>
      <button
        type="button" className="tx-tool__head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="tx-tool__caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="tx-tool__name">{event.name}</span>
        {summary && <span className="tx-tool__args">{summary}</span>}
        {/* A running call is one that never came back — a crash mid-tool used to
            be indistinguishable from a tool that returned nothing. */}
        {!result && <span className="tx-tool__pending">running…</span>}
        {result?.isError && <span className="tx-tool__failed">failed</span>}
      </button>

      {open && (
        <div className="tx-tool__body">
          <div className="tx-tool__section">
            <span className="tx-tool__label">Called with</span>
            <pre className="clp-code">{fullInput(event.input)}</pre>
          </div>
          {result && (
            <div className="tx-tool__section">
              <span className="tx-tool__label">
                Returned{result.truncated ? ' (first part)' : ''}
              </span>
              <pre className="clp-code">{result.content || '(nothing)'}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Thinking({ event }: {
  event: Extract<TranscriptEvent, { type: 'thinking' }>;
}): ReactElement | null {
  const [open, setOpen] = useState(false);

  // Encrypted by the API and unreadable by anyone, including her. Saying so
  // beats a blank block that looks like something failed to load.
  if (event.redacted) return <p className="tx-thinking tx-thinking--redacted">thought (not shown)</p>;
  if (!event.text.trim()) return null;

  return (
    <div className="tx-thinking">
      <button type="button" className="tx-thinking__head" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> thought
      </button>
      {open && <p className="tx-thinking__body">{event.text}</p>}
    </div>
  );
}

export function Transcript({ events, showText = true }: {
  events: TranscriptEvent[];
  /**
   * Whether the prose blocks belong to this renderer.
   *
   * Chat streams the answer itself, token by token, and `outcome.text` is built
   * by concatenating exactly these blocks — so rendering both prints every
   * sentence twice, once live and once again when the turn ends. There, the
   * transcript shows only the work (thinking, tool calls, results) and the
   * streamed bubble stays the answer.
   *
   * A session view has no streamed bubble, so there the text blocks ARE the
   * answer and it keeps them.
   */
  showText?: boolean;
}): ReactElement | null {
  if (events.length === 0) return null;
  // Nothing but prose, in a place that is not showing prose, is nothing to show.
  if (!showText && events.every((e) => e.type === 'text')) return null;

  // Results are attached to the call they answer rather than listed after it.
  // Two separate rows for one action is how a six-call turn becomes twelve rows
  // and stops being readable.
  const results = new Map<string, Extract<TranscriptEvent, { type: 'tool_result' }>>();
  for (const event of events) {
    if (event.type === 'tool_result') results.set(event.id, event);
  }

  return (
    <div className="tx">
      {events.map((event, i) => {
        switch (event.type) {
          case 'text':
            return showText ? <p className="tx-text" key={i}>{event.text}</p> : null;
          case 'thinking':
            return <Thinking event={event} key={i} />;
          case 'tool_use':
            return <ToolCall event={event} result={results.get(event.id)} key={i} />;
          case 'tool_result':
            // Rendered inside its call, above.
            return null;
        }
      })}
    </div>
  );
}
