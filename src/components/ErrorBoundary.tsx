import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw, Trash2, Copy } from 'lucide-react';
import { Button } from './ui/Button';
import { copyText } from '../lib/utils';
import { clearSession } from '../store/persistence';

interface State {
  error: Error | null;
  info: ErrorInfo | null;
}

/**
 * Last line of defence: a render error must never leave a blank page. The user can
 * reload, copy the stack, or reset the locally stored session.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, info: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ error, info });
  }

  render(): ReactNode {
    const { error, info } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-4 bg-bg p-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-err/10 text-err">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-base font-semibold text-fg">Something went wrong</h1>
          <p className="mt-1 max-w-md text-sm text-fg-muted">
            JSON Studio hit an unexpected error. Your other tabs are stored locally; reloading usually fixes it.
          </p>
        </div>
        <pre className="max-h-48 w-full max-w-xl overflow-auto rounded-lg border border-line bg-surface-2 p-3 text-left font-mono text-[11px] leading-relaxed text-fg-muted">
          {error.message}
          {info?.componentStack ? `\n${info.componentStack}` : ''}
        </pre>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="primary"
            icon={<RotateCcw />}
            onClick={() => {
              location.hash = '';
              location.reload();
            }}
          >
            Reload
          </Button>
          <Button
            variant="secondary"
            icon={<Copy />}
            onClick={() => void copyText(`${error.message}\n${error.stack ?? ''}\n${info?.componentStack ?? ''}`)}
          >
            Copy error
          </Button>
          <Button
            variant="danger"
            icon={<Trash2 />}
            onClick={() => {
              void clearSession().finally(() => {
                location.hash = '';
                location.reload();
              });
            }}
          >
            Reset local session
          </Button>
        </div>
      </div>
    );
  }
}
