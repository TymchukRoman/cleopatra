import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RestartButton } from './Service.js';

/**
 * One view failing must not take the dashboard with it.
 *
 * Reported as "the repo page is not working", which was a complete and accurate
 * description — and that was the problem. A single `undefined.length` threw
 * during render, React unmounted the entire tree, and what was left was a blank
 * white page: no navigation, no message, nothing to click, nothing that said
 * which part had failed or why. The only way to find out was to open the
 * console, which is not a thing an owner should have to do to use their own
 * dashboard.
 *
 * So a crash is contained to the view it happened in. The chrome stays up, the
 * other twelve destinations keep working, and the broken one says what went
 * wrong in a sentence.
 *
 * The message is shown deliberately. It is the owner's own machine and their own
 * data; hiding "Cannot read properties of undefined (reading 'crew')" behind
 * "Something went wrong" would be protecting nobody and costing the only clue.
 *
 * `key` is what resets it: the Shell keys this on the current route, so
 * navigating away from a broken view and back is a fresh attempt rather than a
 * permanent tombstone.
 */

interface Props {
  children: ReactNode;
  /** Named in the message, so "which page" never has to be guessed. */
  where: string;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // The console is not the interface, but it is where a stack is useful.
    console.error(`[cleopatra] ${this.props.where} failed to render`, error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="clp-alert clp-alert--danger" role="alert">
        <h2 className="clp-alert__title">The {this.props.where} view could not be drawn</h2>
        <p className="gate__hint">{error.message}</p>
        <p className="gate__hint">
          The rest of the dashboard still works. If this started after an update,
          the service is probably still running the older build.
        </p>
        <div className="error-actions">
          <button
            className="clp-btn clp-btn--secondary clp-btn--sm"
            type="button"
            onClick={() => this.setState({ error: null })}
          >
            Try again
          </button>
          {/* The advice used to be `cleo stop && cleo start`, typed elsewhere.
              A boundary that already knows what went wrong is a strange place
              to send someone to a terminal. */}
          <RestartButton label="Restart the service" variant="ghost" />
        </div>
      </div>
    );
  }
}
