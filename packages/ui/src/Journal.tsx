import { useState, type ReactElement } from 'react';
import { activities as activityApi } from './api.js';

/**
 * What a run actually did, on demand (D-50).
 *
 * An activity's card carries one sentence once it has settled — deliberately,
 * because a finished card competing with its own narration reads as a log
 * stapled to an outcome. But the sentence is not enough on the morning you find
 * out something failed at 04:12, and until the journal existed there was
 * nothing else: the steps had been thrown away at the moment the run ended.
 *
 * Fetched when opened rather than with the list. Most rows are never expanded,
 * and shipping a week of per-step narration to a dashboard that will not draw
 * it is a cost paid on every page load for a case that is rare.
 */
export function Journal({ activityId }: { activityId: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<{ at: string; text: string }[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function toggle(): Promise<void> {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (lines || loading) return;

    setLoading(true);
    setProblem(null);
    try {
      const result = await activityApi.journal(activityId);
      setLines(result.journal);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="journal">
      <button
        type="button" className="journal__toggle" onClick={() => void toggle()}
        aria-expanded={open}
      >
        {open ? 'Hide what it did' : 'What it did'}
      </button>

      {open && (
        <div className="journal__body">
          {loading && <p className="journal__note">Reading…</p>}
          {problem && <p className="clp-field__error">{problem}</p>}
          {lines && lines.length === 0 && (
            <p className="journal__note">
              It finished without reporting a step. Nothing was recorded to show.
            </p>
          )}
          {lines && lines.length > 0 && (
            <ol className="journal__lines">
              {lines.map((line, i) => (
                <li className="journal__line" key={`${line.at}-${i}`}>
                  <span className="clp-num journal__at">{line.at.slice(11, 19)}</span>
                  <span className="journal__text">{line.text}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
