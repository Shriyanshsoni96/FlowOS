import { AlertTriangle, CheckCircle2, CircleDot, Info, Loader2, XCircle } from 'lucide-react';
import type { ExecEvent } from '../api';
import { cx, fmtTime } from './ui';

export const STAGES = ['discover', 'analyze', 'detect', 'prioritize', 'plan', 'authorize', 'execute', 'verify', 'report', 'monitor'] as const;

/** Lifecycle rail derived strictly from persisted backend events. */
export function LifecycleRail({ events, live }: { events: ExecEvent[]; live: boolean }) {
  const last = events[events.length - 1];
  return (
    <ol className="grid grid-cols-5 gap-px overflow-hidden rounded-md border border-line bg-line md:grid-cols-10" aria-label="Workflow lifecycle">
      {STAGES.map((s) => {
        const ev = events.filter((e) => e.stage === s);
        const err = ev.some((e) => e.status === 'error');
        const warn = ev.some((e) => e.status === 'warning');
        const active = live && last?.stage === s;
        const state = !ev.length ? 'idle' : err ? 'error' : active ? 'active' : warn ? 'warning' : 'done';
        return (
          <li key={s} className={cx('flex flex-col gap-1 bg-white px-2 py-2', state === 'idle' && 'bg-slate-50')}>
            <span className={cx('h-1 rounded-full', { idle: 'bg-slate-200', done: 'bg-success', warning: 'bg-warning', error: 'bg-danger', active: 'bg-primary live-dot' }[state])} />
            <span className={cx('text-[11px] font-medium capitalize', state === 'idle' ? 'text-slate-400' : 'text-ink')}>{s}</span>
            <span className="text-[10px] text-muted">{ev.length ? `${ev.length} event${ev.length > 1 ? 's' : ''}` : '—'}</span>
          </li>
        );
      })}
    </ol>
  );
}

const ICON = {
  success: <CheckCircle2 className="size-3.5 text-success" />, error: <XCircle className="size-3.5 text-danger" />,
  warning: <AlertTriangle className="size-3.5 text-warning" />, info: <Info className="size-3.5 text-info" />,
  running: <Loader2 className="size-3.5 animate-spin text-primary" />,
};

export function ExecutionTimeline({ events, live }: { events: ExecEvent[]; live: boolean }) {
  if (!events.length) return <p className="text-xs text-muted">No events recorded yet.</p>;
  // A "running" event is only shown spinning if it is the latest event and the execution is live.
  return (
    <ol className="relative space-y-0">
      {events.map((e, i) => {
        const isLast = i === events.length - 1;
        const status = e.status === 'running' && !(isLast && live) ? 'info' : e.status;
        return (
          <li key={e.seq} className="grid grid-cols-[64px_18px_1fr] gap-2 py-1.5">
            <time className="pt-px text-right font-mono text-[10.5px] text-muted">{fmtTime(e.timestamp)}</time>
            <span className="relative flex justify-center pt-0.5">
              {!isLast && <span className="absolute top-5 bottom-[-10px] w-px bg-line" />}
              {ICON[status] ?? <CircleDot className="size-3.5 text-muted" />}
            </span>
            <div className="min-w-0">
              <p className={cx('text-[12.5px] leading-snug', status === 'error' ? 'text-red-700' : 'text-ink')}>
                <span className="mr-1.5 rounded bg-slate-100 px-1 py-px font-mono text-[10px] uppercase tracking-wide text-muted">{e.stage}</span>
                {e.message}
              </p>
              {e.verification?.checks && (
                <ul className="mt-1 flex flex-wrap gap-1">
                  {e.verification.checks.map((c: any) => (
                    <li key={c.check} className={cx('rounded px-1.5 py-px text-[10.5px] ring-1 ring-inset', c.passed ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-700 ring-red-200')}>{c.passed ? '✓' : '✗'} {c.check}</li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
