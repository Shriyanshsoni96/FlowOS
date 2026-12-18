import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Headset, KeyRound, ScrollText } from 'lucide-react';
import { api } from '../api';
import { Badge, Button, Dialog, EmptyState, ErrorState, Panel, SkeletonRows, StatusBadge, fmtDate, useToast } from '../components/ui';

type Pending = { kind: 'fulfil' | 'resolve'; id: string } | null;

export function ItConsole() {
  const qc = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<Pending>(null);
  const [note, setNote] = useState('');
  const queue = useQuery({ queryKey: ['it', 'queue'], queryFn: () => api.get<any[]>('/it/queue') });
  const requests = useQuery({ queryKey: ['it', 'requests'], queryFn: () => api.get<any[]>('/it/requests') });
  const audit = useQuery({ queryKey: ['it', 'audit'], queryFn: () => api.get<any[]>('/it/audit') });
  const act = useMutation({
    mutationFn: (p: NonNullable<Pending>) => p.kind === 'fulfil'
      ? api.post(`/it/requests/${p.id}/fulfil`, { note })
      : api.post(`/it/tickets/${p.id}/resolve`, { resolutionNote: note }),
    onSuccess: (_r, p) => { toast({ tone: 'success', title: p.kind === 'fulfil' ? `${p.id} fulfilled` : `${p.id} resolved`, body: 'Saved with an audit record.' }); setPending(null); setNote(''); qc.invalidateQueries({ queryKey: ['it'] }); },
    onError: (e: Error) => toast({ tone: 'error', title: 'Action failed', body: e.message }),
  });

  return (
    <div className="space-y-5">
      <p className="rounded-md border border-dashed border-amber-300 bg-amber-50/60 px-3 py-2 text-[12.5px] text-amber-900">
        Demo persona: <strong>IT Support (Rohan Kapoor)</strong>. This console stands in for the IT back office. The persona switcher is for demonstration only and is not production authentication. The backend checks this persona's permissions.
      </p>
      <Panel title="Support tickets" icon={<Headset className="size-4" />} bodyClass="p-0">
        {queue.isError ? <div className="p-4"><ErrorState error={queue.error} onRetry={() => queue.refetch()} /></div> : queue.isLoading ? <div className="p-4"><SkeletonRows /></div> : !queue.data?.length ? <EmptyState title="No tickets" /> : (
          <ul className="divide-y divide-line">{queue.data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-[12.5px]">
              <div className="min-w-0 space-y-1">
                <p className="font-medium"><span className="id-tag">{t.id}</span> {t.title}</p>
                <p className="text-muted">Requester: {t.requester?.name ?? t.userId} · created {fmtDate(t.createdAt)}</p>
                {t.relatedRequest && <p>Related: <span className="font-mono">{t.relatedRequest.id}</span> <StatusBadge status={t.relatedRequest.status} />{t.relatedRequest.escalationLevel > 0 && <Badge tone="warning">Escalated</Badge>}{t.relatedRequest.overdue && <Badge tone="danger">{t.relatedRequest.daysOverdue}d overdue</Badge>}</p>}
                {!!t.dependentTasks?.length && <p className="text-muted">Blocks: {t.dependentTasks.map((d: any) => `${d.id} (${d.status})`).join(', ')}</p>}
                {t.resolution && <p className="text-success">Resolved by {t.resolution.byName}: {t.resolution.note}</p>}
              </div>
              <div className="flex items-center gap-2"><StatusBadge status={t.priority} /><StatusBadge status={t.status} />
                {['open', 'in_progress'].includes(t.status) && <Button size="sm" variant="success" onClick={() => { setNote(''); setPending({ kind: 'resolve', id: t.id }); }}>Resolve ticket</Button>}
              </div>
            </li>))}
          </ul>)}
      </Panel>
      <Panel title="Software access requests" icon={<KeyRound className="size-4" />} bodyClass="p-0">
        {requests.isError ? <div className="p-4"><ErrorState error={requests.error} onRetry={() => requests.refetch()} /></div> : requests.isLoading ? <div className="p-4"><SkeletonRows /></div> : !requests.data?.length ? <EmptyState title="No software access requests" /> : (
          <ul className="divide-y divide-line">{requests.data.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[12.5px]">
              <div className="min-w-0"><p className="font-medium"><span className="id-tag">{r.id}</span> {r.title}</p>
                <p className="text-muted">Requester: {r.requester?.name ?? r.userId}{r.dependentTasks?.length ? ` · blocks ${r.dependentTasks.map((d: any) => d.id).join(', ')}` : ''}{r.fulfilment ? ` · fulfilled by ${r.fulfilment.byName}` : ''}</p></div>
              <div className="flex items-center gap-2"><StatusBadge status={r.status} />
                {r.eligibleForFulfilment && <Button size="sm" variant="primary" onClick={() => { setNote(''); setPending({ kind: 'fulfil', id: r.id }); }}>Fulfil access</Button>}
              </div>
            </li>))}
          </ul>)}
      </Panel>
      <Panel title="Audit trail" icon={<ScrollText className="size-4" />} bodyClass="p-0">
        {!audit.data?.length ? <EmptyState title="No IT actions yet" /> : (
          <ul className="divide-y divide-line">{audit.data.map((a) => <li key={a.id} className="px-4 py-2 text-[12px]"><span className="font-mono">{a.action}</span> · {a.targetId} · {a.actorName} · {fmtDate(a.at)}{a.note ? ` · “${a.note}”` : ''}</li>)}</ul>)}
      </Panel>
      <Dialog open={!!pending} onClose={() => setPending(null)} title={pending?.kind === 'fulfil' ? `Fulfil ${pending.id}` : `Resolve ${pending?.id ?? ''}`}
        footer={<><Button onClick={() => setPending(null)}>Cancel</Button><Button variant="primary" loading={act.isPending} disabled={note.trim().length < 5} onClick={() => pending && act.mutate(pending)}>{pending?.kind === 'fulfil' ? 'Fulfil request' : 'Resolve ticket'}</Button></>}>
        <label htmlFor="it-note" className="mb-1 block text-xs font-medium">{pending?.kind === 'fulfil' ? 'Fulfilment note' : 'Resolution note'} (required)</label>
        <textarea id="it-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="w-full rounded-md border border-line p-2 text-[13px]" />
      </Dialog>
    </div>
  );
}
