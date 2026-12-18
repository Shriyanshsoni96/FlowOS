import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { History as HistoryIcon, ExternalLink } from 'lucide-react';
import { api, type Execution } from '../api';
import { useExecution } from '../hooks';
import { Badge, Dialog, EmptyState, ErrorState, Panel, SkeletonRows, StatusBadge, fmtDate, humanize } from '../components/ui';
import { ExecutionTimeline } from '../components/Timeline';
import { ArgList } from '../components/PlanView';

export function History() {
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['executions'], queryFn: () => api.get<Execution[]>('/executions'), refetchInterval: 8000 });
  return (
    <Panel bodyClass="p-0">
      {q.isError ? <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div> : q.isLoading ? <div className="p-4"><SkeletonRows rows={6} /></div> : !q.data?.length ? <EmptyState icon={<HistoryIcon className="size-7" />} title="No executions yet" hint="Executions appear here with full audit detail once you run a command." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-[12.5px]">
            <thead><tr className="border-b border-line bg-slate-50 text-left text-[11px] text-muted"><th className="px-4 py-2 font-medium">Execution</th><th className="py-2 font-medium">Instruction</th><th className="py-2 font-medium">Started</th><th className="py-2 font-medium">Tool calls</th><th className="py-2 font-medium">Authorization</th><th className="py-2 font-medium">Results / verification</th><th className="py-2 font-medium">Unresolved</th><th className="px-4 py-2 font-medium">Status</th></tr></thead>
            <tbody>
              {q.data.map((e) => {
                const approved = e.actions.filter((a) => a.authorizationStatus === 'APPROVED').length;
                const rejected = e.actions.filter((a) => a.authorizationStatus === 'REJECTED').length;
                const ok = e.actions.filter((a) => a.executionStatus === 'SUCCEEDED').length;
                const dup = e.actions.filter((a) => a.executionStatus === 'DUPLICATE_PREVENTED').length;
                const failed = e.actions.filter((a) => a.executionStatus === 'FAILED').length;
                const verified = e.actions.filter((a) => a.verificationStatus === 'VERIFIED').length;
                return (
                  <tr key={e.id} onClick={() => setOpen(e.id)} onKeyDown={(k) => k.key === 'Enter' && setOpen(e.id)} tabIndex={0} className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50 focus:bg-indigo-50/50 focus:outline-none">
                    <td className="px-4 py-2.5 font-mono text-[11px]">{e.id}</td>
                    <td className="max-w-72 py-2.5"><p className="line-clamp-2">{e.instruction}</p></td>
                    <td className="py-2.5 text-[11.5px] text-muted">{fmtDate(e.createdAt)}</td>
                    <td className="py-2.5 font-mono text-[11.5px]">{e.actions.length}</td>
                    <td className="py-2.5 text-[11.5px]">{e.actions.length ? <>{approved} approved{rejected ? ` · ${rejected} rejected` : ''}</> : '—'}</td>
                    <td className="py-2.5"><div className="flex flex-wrap gap-1">{ok > 0 && <Badge tone="success">{ok} succeeded</Badge>}{dup > 0 && <Badge tone="warning">{dup} duplicate prevented</Badge>}{failed > 0 && <Badge tone="danger">{failed} failed</Badge>}{verified > 0 && <Badge tone="success">{verified} verified</Badge>}{!ok && !dup && !failed && <span className="text-muted">—</span>}</div>{e.error && <p className="mt-1 line-clamp-1 text-[10.5px] text-red-700">{e.error}</p>}</td>
                    <td className="py-2.5 text-[11.5px]">{e.unresolvedDependencies?.length ? <span className="text-amber-800">{e.unresolvedDependencies.map((u) => u.affectedTaskIds.join(',')).join('; ')}</span> : '—'}</td>
                    <td className="px-4 py-2.5"><StatusBadge status={e.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={!!open} onClose={() => setOpen(null)} title={`Execution ${open ?? ''}`} wide>{open && <ExecutionDetail id={open} />}</Dialog>
    </Panel>
  );
}

function ExecutionDetail({ id }: { id: string }) {
  const { exec, events, live } = useExecution(id);
  if (exec.isLoading) return <SkeletonRows rows={5} />;
  if (exec.isError) return <ErrorState error={exec.error} />;
  const x = exec.data!;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">“{x.instruction}”</p><Link to={`/workspace?exec=${x.id}`} className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">Open in workspace <ExternalLink className="size-3" /></Link></div>
      <section><h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">State transitions</h4>
        <ol className="space-y-1">{x.statusHistory?.map((s, i) => <li key={i} className="flex flex-wrap items-center gap-2 text-[12px]"><span className="font-mono text-[10.5px] text-muted">{fmtDate(s.at)}</span>{s.from && <><StatusBadge status={s.from} />→</>}<StatusBadge status={s.to} /><span className="text-muted">{s.reason}</span></li>)}</ol>
      </section>
      <section><h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Actions (authorization · execution · verification)</h4>
        {!x.actions.length ? <p className="text-xs text-muted">No actions.</p> : (
          <ul className="space-y-2">{x.actions.map((a) => (
            <li key={a.actionId} className="rounded border border-line p-2.5">
              <div className="flex flex-wrap items-center gap-1.5"><span className="font-mono text-[11px] font-semibold text-primary">{a.actionId}</span><span className="font-mono text-[12px]">{a.toolName}</span><span className="ml-auto flex gap-1"><StatusBadge status={a.authorizationStatus} /><StatusBadge status={a.executionStatus} /><StatusBadge status={a.verificationStatus} label={a.verificationStatus === 'NOT_APPLICABLE' ? 'Not verified' : humanize(a.verificationStatus)} /></span></div>
              <div className="mt-1.5"><ArgList args={a.arguments} /></div>
              {a.error && <p className="mt-1.5 text-[11.5px] text-red-700">{a.error}</p>}
            </li>
          ))}</ul>
        )}
      </section>
      <section><h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Audit log</h4>{events.data ? <ExecutionTimeline events={events.data} live={live} /> : <SkeletonRows rows={4} />}</section>
    </div>
  );
}
