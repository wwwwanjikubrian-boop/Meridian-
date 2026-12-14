import React from 'react';
import { AlertTriangle, Download, FileText, RotateCcw } from 'lucide-react';
import { captureError, downloadErrorReport, markErrorRecovered } from '../utils/errorCollector';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: 'root' | 'module' | 'inline';
  moduleName?: string;
  resetKey?: string | number;
  onReturnHome?: () => void;
  onOpenErrorLog?: () => void;
  onResetStorage?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorId: string | null;
  autoRetrying: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private autoRetryCount = 0;
  private retryTimer: number | null = null;
  private recoveryTimer: number | null = null;
  private lastErrorId: string | null = null;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      errorId: null,
      autoRetrying: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected display error occurred.',
      errorId: null,
    };
  }

  componentWillUnmount(): void {
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    if (this.recoveryTimer !== null) window.clearTimeout(this.recoveryTimer);
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const lower = (error?.message ?? '').toLowerCase();
    const isChunk =
      lower.includes('dynamically imported module') ||
      lower.includes('loading chunk') ||
      error?.name === 'ChunkLoadError';

    const recorded = captureError({
      error,
      source: isChunk ? 'chunk-load' : 'react-boundary',
      severity: 'error',
      module: this.props.moduleName ?? this.props.scope ?? 'app',
      componentStack: info?.componentStack ?? undefined,
    });

    if (recorded) {
      this.lastErrorId = recorded.id;
      this.setState({ errorId: recorded.id });
    }

    // Attempt a single automatic silent retry for transient module/inline errors
    const canAutoRetry = this.props.scope !== 'root' && this.autoRetryCount < 1;
    if (canAutoRetry) {
      this.autoRetryCount += 1;
      this.setState({ autoRetrying: true });
      if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        const trackedId = this.lastErrorId;
        this.setState({ hasError: false, errorMessage: '', errorId: null, autoRetrying: false });
        if (trackedId) {
          if (this.recoveryTimer !== null) window.clearTimeout(this.recoveryTimer);
          this.recoveryTimer = window.setTimeout(() => {
            this.recoveryTimer = null;
            if (!this.state.hasError) {
              markErrorRecovered(trackedId, 'Auto-recovered after isolated module retry');
              this.autoRetryCount = 0;
            }
          }, 1200);
        }
      }, 350);
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey) {
      this.autoRetryCount = 0;
      if (this.state.hasError) {
        this.setState({ hasError: false, errorMessage: '', errorId: null, autoRetrying: false });
      }
    }
  }

  private handleRetry = (): void => {
    const trackedId = this.state.errorId ?? this.lastErrorId;
    this.setState({ hasError: false, errorMessage: '', errorId: null, autoRetrying: false });
    if (trackedId) {
      if (this.recoveryTimer !== null) window.clearTimeout(this.recoveryTimer);
      this.recoveryTimer = window.setTimeout(() => {
        if (!this.state.hasError) {
          markErrorRecovered(trackedId, 'Recovered after manual view retry');
        }
      }, 1200);
    }
  };

  private handleHardReset = (): void => {
    if (this.props.onResetStorage) {
      this.props.onResetStorage();
      this.handleRetry();
      return;
    }
    try {
      window.localStorage.removeItem('trading_ultimate_pro_state_v1');
      window.localStorage.removeItem('tup_ops_level2_queue_v1');
    } catch {
      // Ignore storage access errors
    }
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.state.autoRetrying) {
      return (
        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] px-5 py-8 text-center text-xs font-mono text-[#848E9C]">
          Recovering {this.props.moduleName ?? 'view'} automatically…
        </div>
      );
    }

    const { scope = 'module', moduleName, onReturnHome, onOpenErrorLog } = this.props;
    const { errorMessage, errorId } = this.state;

    if (scope === 'inline') {
      return (
        <div className="rounded-xl border border-[#F6465D]/30 bg-[#0B0E13] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="w-4 h-4 text-[#F6465D] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#F8FAFC]">
                {moduleName ? `${moduleName} paused after an error` : 'Section paused after an error'}
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-[#9DA7B5] truncate" title={errorMessage}>
                {errorMessage}
              </div>
              {errorId && (
                <div className="mt-0.5 text-[10px] font-mono text-[#6E7785]">Ref {errorId} · Logged automatically</div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-[#F8FAFC] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retry
            </button>
          </div>
        </div>
      );
    }

    const containerClass =
      scope === 'root'
        ? 'min-h-screen bg-[#06070A] text-[#EAECEF] flex items-center justify-center p-6'
        : 'rounded-xl border border-[#F6465D]/30 bg-[#0B0E13] p-6 sm:p-8 max-w-2xl mx-auto my-8';

    return (
      <div className={containerClass} role="alert">
        <div className={scope === 'root' ? 'w-full max-w-lg rounded-xl border border-[#F6465D]/30 bg-[#0B0E13] p-6 sm:p-8' : ''}>
          <div className="flex items-center gap-2.5 text-[#F6465D] text-xs font-mono uppercase tracking-wider">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{scope === 'root' ? 'Recovery Guard' : 'Module Isolated'}</span>
            {errorId && (
              <>
                <span className="text-white/20" aria-hidden="true">·</span>
                <span className="text-[#848E9C]">{errorId}</span>
              </>
            )}
          </div>

          <h2 className="mt-2 font-display text-lg sm:text-xl font-bold text-[#F8FAFC]">
            {moduleName ? `${moduleName} encountered an issue` : 'The application hit an unexpected error'}
          </h2>

          <p className="mt-1.5 text-xs sm:text-[13px] text-[#9DA7B5] leading-relaxed">
            {scope === 'root'
              ? 'Your balances and trade ledger were protected and the error details have been recorded.'
              : 'Other trading desks and your account balance remain active. This view was safely isolated to prevent a full collapse.'}
          </p>

          <div className="mt-4 rounded-lg border border-white/[0.07] bg-[#06070A] px-3.5 py-2.5 text-xs font-mono text-[#CBD5E1] break-words">
            {errorMessage}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={scope === 'root' ? () => window.location.reload() : this.handleRetry}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {scope === 'root' ? 'Reload App' : 'Retry View'}
            </button>

            {onReturnHome && (
              <button
                type="button"
                onClick={() => {
                  this.handleRetry();
                  onReturnHome();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-[#EAECEF] transition-colors cursor-pointer"
              >
                Command Centre
              </button>
            )}

            {onOpenErrorLog && (
              <button
                type="button"
                onClick={onOpenErrorLog}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/[0.1] hover:bg-white/[0.06] text-xs font-medium text-[#CBD5E1] transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Inspect Log
              </button>
            )}

            <button
              type="button"
              onClick={() => downloadErrorReport()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.08] hover:bg-white/[0.05] text-xs text-[#9DA7B5] hover:text-[#EAECEF] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Report
            </button>

            {scope === 'root' && (
              <button
                type="button"
                onClick={this.handleHardReset}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#F6465D]/35 text-xs text-[#F6465D] hover:bg-[#F6465D]/10 transition-colors cursor-pointer"
              >
                Reset Local Cache
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
