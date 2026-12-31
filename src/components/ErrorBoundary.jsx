// Safety net: if part of the app fails while drawing, only that part shows a short
// message with a way out — the rest keeps working (before, one error anywhere
// blanked the whole screen). Errors are written to the device's error log
// (Settings → System → Diagnostics).
import { Component } from 'react';
import { api } from '../lib/api.js';
import { Focusable } from './Focusable.jsx';

export function reportError(where, err, extra) {
  const e = err instanceof Error ? err : new Error(String(err?.message || err));
  try {
    console.error(`[onyx] ${where}:`, e);
    api
      .invoke('app:error', { where, message: e.message, stack: String(e.stack || '').slice(0, 4000), extra: extra ? String(extra).slice(0, 2000) : undefined })
      .catch(() => {});
  } catch {
    /* never let reporting fail */
  }
}

/** Uncaught errors and rejected promises outside React (once per page). */
let watching = false;
export function watchErrors(where) {
  if (watching) return;
  watching = true;
  window.addEventListener('error', (e) => reportError(`${where}:window`, e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => reportError(`${where}:promise`, e.reason));
}

export class ErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    reportError(this.props.name || 'screen', error, info?.componentStack);
  }
  componentDidUpdate(prev) {
    // A new screen (resetKey) gets a fresh start.
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.silent) return null;
    return (
      <div className="error-panel" role="alert">
        <h2>Something went wrong here</h2>
        <p className="muted">{this.props.hint || 'The rest of ONYX is fine. It has been noted in the error log.'}</p>
        <div className="error-actions">
          <Focusable
            className="btn btn-primary"
            autoFocus
            onSelect={() => {
              this.setState({ error: null });
              this.props.onRecover?.();
            }}
          >
            {this.props.actionLabel || 'Try again'}
          </Focusable>
        </div>
      </div>
    );
  }
}
