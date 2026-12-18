import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle, Inbox } from 'lucide-react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';
const toneCls: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  primary: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  success: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-red-50 text-red-700 ring-red-200',
  info: 'bg-blue-50 text-blue-700 ring-blue-200',
};

export function Badge({ tone = 'neutral', children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', toneCls[tone], className)}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: 'neutral', AWAITING_AUTHORIZATION: 'primary', AUTHORIZED: 'info', REJECTED: 'neutral', EXECUTING: 'info', COMPLETED: 'success',
  PARTIALLY_COMPLETED: 'warning', FAILED: 'danger', VERIFIED: 'success', AWAITING_EXTERNAL_RESOLUTION: 'warning',
  PENDING: 'neutral', APPROVED: 'success', SKIPPED: 'neutral', SUCCEEDED: 'success', DUPLICATE_PREVENTED: 'warning', NOT_APPLICABLE: 'neutral',
  critical: 'danger', high: 'warning', medium: 'info', low: 'neutral',
  blocked: 'danger', in_progress: 'info', todo: 'neutral', done: 'success', open: 'info', resolved: 'success', closed: 'neutral',
  pending_approval: 'warning', submitted: 'neutral', approved: 'info', fulfilled: 'success', rejected: 'danger',
  not_started: 'neutral', completed: 'success', active: 'danger', mitigation_in_progress: 'warning',
};
export const humanize = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{label ?? humanize(status)}</Badge>;
}

export function Panel({ title, icon, actions, children, className, bodyClass }: { title?: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cx('rounded-lg border border-line bg-surface', className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-ink">{icon && <span className="text-muted">{icon}</span>}{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('p-4', bodyClass)}>{children}</div>
    </section>
  );
}

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
const btnCls: Record<BtnVariant, string> = {
  primary: 'bg-primary text-white hover:bg-indigo-700 disabled:bg-indigo-300',
  secondary: 'bg-white text-ink ring-1 ring-inset ring-line hover:bg-slate-50 disabled:text-slate-400',
  ghost: 'text-muted hover:bg-slate-100 hover:text-ink disabled:text-slate-300',
  danger: 'bg-white text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50 disabled:opacity-50',
  success: 'bg-white text-emerald-700 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-50 disabled:opacity-50',
};
export function Button({ variant = 'secondary', loading, icon, children, className, size = 'md', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; loading?: boolean; icon?: ReactNode; size?: 'sm' | 'md' }) {
  return (
    <button {...p} disabled={p.disabled || loading} className={cx('inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed', size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-9 px-3.5 text-[13px]', btnCls[variant], className)}>
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Skeleton({ className }: { className?: string }) { return <div className={cx('animate-pulse rounded bg-slate-200/70', className)} />; }
export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return <div className="space-y-2.5">{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>;
}

export function EmptyState({ title, hint, icon }: { title: string; hint?: string; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center">
      <div className="mb-2 text-slate-300">{icon ?? <Inbox className="size-7" />}</div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div role="alert" className="flex items-start gap-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <XCircle className="mt-0.5 size-4 shrink-0" />
      <div className="flex-1"><p className="font-medium">Could not load data</p><p className="mt-0.5 text-xs text-red-700">{msg}</p></div>
      {onRetry && <Button size="sm" variant="danger" onClick={onRetry}>Retry</Button>}
    </div>
  );
}

// ---------- Toasts ----------
type Toast = { id: number; tone: 'success' | 'error' | 'info' | 'warning'; title: string; body?: string };
const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { ...t, id }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 6000);
  }, []);
  const icon = { success: <CheckCircle2 className="size-4 text-success" />, error: <XCircle className="size-4 text-danger" />, info: <Info className="size-4 text-info" />, warning: <AlertTriangle className="size-4 text-warning" /> };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto flex gap-2.5 rounded-lg border border-line bg-white p-3 shadow-lg">
            {icon[t.tone]}
            <div className="flex-1 text-[13px]"><p className="font-medium">{t.title}</p>{t.body && <p className="mt-0.5 text-xs text-muted">{t.body}</p>}</div>
            <button aria-label="Dismiss" className="text-slate-400 hover:text-ink" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}><X className="size-3.5" /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- Dialog ----------
export function Dialog({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={onClose}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()} className={cx('max-h-[85vh] w-full overflow-hidden rounded-lg bg-white shadow-xl outline-none', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3"><h3 className="text-sm font-semibold">{title}</h3><button aria-label="Close" onClick={onClose} className="text-slate-400 hover:text-ink"><X className="size-4" /></button></header>
        <div className="max-h-[65vh] overflow-y-auto px-5 py-4 text-[13px]">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-line bg-slate-50 px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return <span className="group relative inline-flex">{children}<span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 hidden -translate-x-1/2 whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-[11px] text-white group-hover:block group-focus-within:block">{label}</span></span>;
}

// ---------- Time helpers ----------
export function relTime(d?: string | Date | null) {
  if (!d) return '—';
  const diff = new Date(d).getTime() - Date.now();
  const abs = Math.abs(diff), min = 60000, hr = 3600000, day = 86400000;
  const f = abs < hr ? `${Math.max(1, Math.round(abs / min))}m` : abs < day ? `${Math.round(abs / hr)}h` : `${Math.round(abs / day)}d`;
  return diff >= 0 ? `in ${f}` : `${f} ago`;
}
export const fmtDate = (d?: string | Date | null) => (d ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtTime = (d?: string | Date | null) => (d ? new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—');
