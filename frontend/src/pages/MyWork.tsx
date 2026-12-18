import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Search, Link2, ListTodo } from 'lucide-react';
import { api } from '../api';
import { Badge, Dialog, EmptyState, ErrorState, Panel, SkeletonRows, StatusBadge, cx, fmtDate, relTime } from '../components/ui';

interface Item { key: string; id: string; source: 'Task' | 'ERP' | 'LMS' | 'Helpdesk'; title: string; status: string; priority?: string; due?: string; dependency?: string; raw: any }

export function MyWork() {
  const [q, setQ] = useState('');
  const [source, setSource] = useState('all');
  const [status, setStatus] = useState('open');
  const [selected, setSelected] = useState<Item | null>(null);
  const results = useQueries({ queries: [
    { queryKey: ['tasks'], queryFn: () => api.get<any[]>('/tasks') },
    { queryKey: ['erp'], queryFn: () => api.get<any[]>('/erp/requests') },
    { queryKey: ['lms'], queryFn: () => api.get<any[]>('/lms/courses') },
    { queryKey: ['tickets'], queryFn: () => api.get<any[]>('/helpdesk/tickets') },
  ] });
  const [tasks, erp, lms, tickets] = results;
  const loading = results.some((r) => r.isLoading);
  const err = results.find((r) => r.isError)?.error;

  const items: Item[] = useMemo(() => [
    ...(tasks.data ?? []).map((t) => ({ key: t.id, id: t.id, source: 'Task' as const, title: t.title, status: t.status, priority: t.priority, due: t.dueDate, dependency: t.resolvedDependencies?.filter((d: any) => !d.satisfied).map((d: any) => `Waiting on ${d.refId} (${d.status})`).join('; '), raw: t })),
    ...(erp.data ?? []).map((r) => ({ key: r.id, id: r.id, source: 'ERP' as const, title: r.title, status: r.status, priority: r.overdue ? 'high' : undefined, due: r.dueDate, dependency: r.overdue ? `${r.daysOverdue}d past SLA${r.escalationLevel ? ' · escalated' : ''}` : undefined, raw: r })),
    ...(lms.data ?? []).map((c) => ({ key: c.id, id: c.id, source: 'LMS' as const, title: c.title, status: c.status, priority: c.mandatory ? (c.hoursUntilDue < 48 ? 'critical' : 'medium') : 'low', due: c.dueDate, dependency: c.reminders?.length ? `${c.reminders.length} reminder(s) scheduled` : undefined, raw: c })),
    ...(tickets.data ?? []).map((t) => ({ key: t.id, id: t.id, source: 'Helpdesk' as const, title: t.title, status: t.status, priority: t.priority, due: undefined, dependency: t.relatedRequestId ? `Tracks ${t.relatedRequestId}` : undefined, raw: t })),
  ], [tasks.data, erp.data, lms.data, tickets.data]);

  const CLOSED = ['done', 'fulfilled', 'completed', 'resolved', 'closed', 'approved', 'rejected'];
  const filtered = items.filter((i) => (source === 'all' || i.source === source) && (status === 'all' || (status === 'open' ? !CLOSED.includes(i.status) : i.status === status))
    && (!q || `${i.id} ${i.title} ${i.dependency ?? ''}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (a.due ? new Date(a.due).getTime() : Infinity) - (b.due ? new Date(b.due).getTime() : Infinity));

  return (
    <Panel bodyClass="p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        <label className="relative flex-1 min-w-48"><span className="sr-only">Search</span><Search className="absolute top-2.5 left-2.5 size-3.5 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by id, title or dependency" className="h-9 w-full rounded-md border border-line pl-8 pr-3 text-[13px] outline-none focus:border-primary" /></label>
        <select aria-label="Source system" value={source} onChange={(e) => setSource(e.target.value)} className="h-9 rounded-md border border-line bg-white px-2 text-[13px]">
          <option value="all">All systems</option><option value="Task">Task Management</option><option value="ERP">ERP</option><option value="LMS">LMS</option><option value="Helpdesk">IT Helpdesk</option>
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 rounded-md border border-line bg-white px-2 text-[13px]">
          <option value="open">Open items</option><option value="all">All statuses</option><option value="blocked">Blocked</option><option value="pending_approval">Pending approval</option><option value="in_progress">In progress</option>
        </select>
        <span className="text-xs text-muted">{filtered.length} of {items.length}</span>
      </div>
      {err ? <div className="p-4"><ErrorState error={err} onRetry={() => results.forEach((r) => r.refetch())} /></div> : loading ? <div className="p-4"><SkeletonRows rows={6} /></div> : !filtered.length ? <EmptyState icon={<ListTodo className="size-7" />} title="No matching work items" hint="Adjust filters or search." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead><tr className="border-b border-line bg-slate-50 text-left text-[11px] text-muted"><th className="px-4 py-2 font-medium">Item</th><th className="py-2 font-medium">Source</th><th className="py-2 font-medium">Priority</th><th className="py-2 font-medium">Status</th><th className="py-2 font-medium">Deadline</th><th className="px-4 py-2 font-medium">Dependency / context</th></tr></thead>
            <tbody>
              {filtered.map((i) => (
                <tr key={i.key} onClick={() => setSelected(i)} onKeyDown={(e) => e.key === 'Enter' && setSelected(i)} tabIndex={0} className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50 focus:bg-indigo-50/50 focus:outline-none">
                  <td className="px-4 py-2.5"><p className="font-medium">{i.title}</p><p className="id-tag">{i.id}</p></td>
                  <td><Badge>{i.source}</Badge></td>
                  <td>{i.priority ? <StatusBadge status={i.priority} /> : <span className="text-muted">—</span>}</td>
                  <td><StatusBadge status={i.status} /></td>
                  <td className={cx('text-[11.5px]', i.due && new Date(i.due) < new Date(Date.now() + 86400000) && !CLOSED.includes(i.status) ? 'font-medium text-red-700' : 'text-muted')}>{i.due ? <span title={fmtDate(i.due)}>{relTime(i.due)}</span> : '—'}</td>
                  <td className="px-4 text-[11.5px]">{i.dependency ? <span className="flex items-center gap-1 text-slate-700"><Link2 className="size-3 text-muted" />{i.dependency}</span> : <span className="text-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={!!selected} onClose={() => setSelected(null)} title={selected ? `${selected.id} · ${selected.title}` : ''} wide>
        {selected && <ItemDetails item={selected} />}
      </Dialog>
    </Panel>
  );
}

function ItemDetails({ item }: { item: Item }) {
  const r = item.raw;
  const history = [...(r.comments ?? []), ...(r.followUps ?? []), ...(r.reminders ?? []).map((x: any) => ({ ...x, text: `Reminder via ${x.channel} for ${fmtDate(x.scheduledAt)}`, at: x.createdAt }))];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5"><Badge>{item.source}</Badge><StatusBadge status={item.status} />{item.priority && <StatusBadge status={item.priority} />}</div>
      {r.description && <p className="text-[13px]">{r.description}</p>}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[12px] sm:grid-cols-3">
        {[['Deadline', fmtDate(r.dueDate)], ['Project', r.project], ['Business impact', r.businessImpact], ['Approver', r.approver && `${r.approver} (${r.approverRole})`], ['Escalation contact', r.escalationContact], ['Requested', r.requestedAt && fmtDate(r.requestedAt)], ['Assigned group', r.assignedGroup], ['Related request', r.relatedRequestId], ['Progress', r.progress !== undefined ? `${r.progress}%` : undefined], ['Mandatory', r.mandatory !== undefined ? (r.mandatory ? 'Yes' : 'No') : undefined]].filter(([, v]) => v).map(([k, v]) => (
          <div key={k as string}><dt className="text-[11px] text-muted">{k}</dt><dd className="font-medium">{v}</dd></div>
        ))}
      </dl>
      {!!r.resolvedDependencies?.length && (
        <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Dependencies (resolved live)</p>
          <ul className="space-y-1">{r.resolvedDependencies.map((d: any) => <li key={d.refId} className="flex items-center justify-between rounded border border-line px-2.5 py-1.5 text-[12px]"><span><span className="font-mono">{d.refId}</span> {d.title}</span><StatusBadge status={d.satisfied ? 'done' : 'blocked'} label={d.satisfied ? 'Satisfied' : `Unsatisfied · ${d.status}`} /></li>)}</ul>
        </div>
      )}
      <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Activity</p>
        {!history.length ? <p className="text-xs text-muted">No activity recorded.</p> : (
          <ul className="space-y-1.5">{history.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).map((h, i) => (
            <li key={i} className="rounded bg-slate-50 px-2.5 py-1.5 text-[12px]"><p>{h.kind && <Badge tone={h.kind === 'escalation' ? 'warning' : 'info'} className="mr-1">{h.kind}</Badge>}{h.text ?? h.message}</p><p className="mt-0.5 text-[10.5px] text-muted">{fmtDate(h.at)}{h.escalatedTo ? ` · to ${h.escalatedTo}` : ''}{h.author ? ` · ${h.author}` : ''}</p></li>
          ))}</ul>
        )}
      </div>
    </div>
  );
}
