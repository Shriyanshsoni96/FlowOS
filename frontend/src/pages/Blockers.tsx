import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Sparkles, ArrowRight, ShieldCheck, OctagonAlert, CheckCircle2 } from 'lucide-react';
import { api } from '../api';
import { Badge, Button, EmptyState, ErrorState, Panel, SkeletonRows, StatusBadge, cx, fmtDate, relTime, useToast } from '../components/ui';

const TOOL_LABEL: Record<string, string> = { create_support_ticket: 'Create IT ticket', escalate_request: 'Escalate request', send_followup: 'Follow up with approver', add_task_comment: 'Update task stakeholders', schedule_reminder: 'Schedule reminder' };

export function Blockers() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const blockers = useQuery({ queryKey: ['blockers'], queryFn: () => api.get<any[]>('/blockers') });
  const recheck = useMutation({
    mutationFn: () => api.post<any>('/blockers/recheck'),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['blockers'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); toast({ tone: 'info', title: 'Dependencies re-checked via MCP', body: `${r.activeBlockers.length} active blocker(s)${r.closedExecutions.length ? `; ${r.closedExecutions.length} execution(s) now verified` : ''}` }); },
    onError: (e: Error) => toast({ tone: 'error', title: 'Re-check failed', body: e.message }),
  });
  const plan = useMutation({
    mutationFn: (b: any) => api.post<{ id: string }>('/ai/command', { instruction: `Resolve the blocker on ${b.affectedTaskIds.join(', ')}: ${b.rootCause}. Take every eligible automated action.` }),
    onSuccess: (r) => nav(`/workspace?exec=${r.id}`),
    onError: (e: Error) => toast({ tone: 'error', title: 'Could not generate plan', body: e.message }),
  });
  const simulateFulfil = useMutation({
    mutationFn: (id: string) => api.post(`/simulation/erp/${id}/fulfil`),
    onSuccess: () => { toast({ tone: 'success', title: 'Simulated: IT approver fulfilled the request', body: 'Now run a re-check to let monitoring confirm resolution.' }); qc.invalidateQueries(); },
    onError: (e: Error) => toast({ tone: 'error', title: 'Simulation failed', body: e.message }),
  });

  const active = (blockers.data ?? []).filter((b) => b.status !== 'resolved');
  const resolved = (blockers.data ?? []).filter((b) => b.status === 'resolved');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[13px] text-muted">Blockers are detected deterministically from live dependency records. Escalations and tickets are <em>mitigations</em>: a blocker resolves only when its underlying dependency is actually satisfied.</p>
        <Button loading={recheck.isPending} icon={<RefreshCw className="size-3.5" />} onClick={() => recheck.mutate()}>Re-check dependencies</Button>
      </div>
      {blockers.isError ? <ErrorState error={blockers.error} onRetry={() => blockers.refetch()} /> : blockers.isLoading ? <Panel><SkeletonRows rows={4} /></Panel> : !active.length ? (
        <Panel><EmptyState icon={<CheckCircle2 className="size-8 text-success" />} title="No active blockers" hint="Run “Analyze My Workload” or re-check dependencies to refresh detection." /></Panel>
      ) : active.map((b) => (
        <Panel key={b.key} title={<span className="flex items-center gap-2"><OctagonAlert className="size-4 text-danger" />Blocked: <span className="font-mono">{b.affectedTaskIds.join(', ')}</span></span>}
          actions={<><StatusBadge status={b.severity} /><StatusBadge status={b.status} /></>}>
          {/* Dependency chain */}
          <div className="flex flex-col items-stretch gap-2 md:flex-row md:items-center">
            <Node label="Affected task" title={b.affectedTaskIds.join(', ')} tone="danger" sub="Status: blocked" />
            <Arrow label="depends on" />
            <Node label={`${b.source} dependency`} title={b.rootCauseRef?.id} tone="warning" sub={b.rootCause} />
            <Arrow label="mitigations" />
            <div className="flex-1 rounded-md border border-line p-2.5">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">Applied</p>
              {!b.mitigations?.length ? <p className="mt-1 text-[12px] text-muted">None yet</p> : (
                <ul className="mt-1 space-y-1">{b.mitigations.map((m: any, i: number) => <li key={i} className="flex items-center gap-1.5 text-[12px]"><ShieldCheck className="size-3.5 text-success" />{TOOL_LABEL[m.toolName] ?? m.toolName}<span className="id-tag">{m.executionId}</span></li>)}</ul>
              )}
            </div>
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Evidence from records</p><ul className="list-disc space-y-0.5 pl-4 text-[12px]">{b.evidence.map((e: string) => <li key={e}>{e}</li>)}</ul></div>
            <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Recommended actions</p>
              <div className="flex flex-wrap gap-1.5">{b.recommendedActions.length ? b.recommendedActions.map((r: string) => <Badge key={r} tone="primary">{TOOL_LABEL[r] ?? r}</Badge>) : <span className="text-[12px] text-muted">No further automated actions eligible — awaiting external approver.</span>}</div>
              <p className="mt-2 text-[11px] text-muted">Detected {relTime(b.detectedAt)} · last updated {fmtDate(b.updatedAt)}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            {b.rootCauseRef?.type === 'erp_request' ? (
              <Button size="sm" variant="ghost" loading={simulateFulfil.isPending} onClick={() => simulateFulfil.mutate(b.rootCauseRef.id)} title="Demo control: simulates the external IT approver granting access. Not available to the AI.">
                <Badge tone="neutral">Simulation</Badge> Approver fulfils {b.rootCauseRef.id}
              </Button>
            ) : <span />}
            <Button variant="primary" loading={plan.isPending} icon={<Sparkles className="size-4" />} onClick={() => plan.mutate(b)}>Generate resolution plan</Button>
          </div>
        </Panel>
      ))}
      {!!resolved.length && (
        <Panel title="Resolved" icon={<CheckCircle2 className="size-4" />} bodyClass="p-0">
          <ul className="divide-y divide-line">{resolved.map((b) => <li key={b.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12.5px]"><span><span className="font-mono">{b.affectedTaskIds.join(', ')}</span> — {b.rootCause}</span><span className="text-[11px] text-muted">resolved {relTime(b.resolvedAt)}</span></li>)}</ul>
        </Panel>
      )}
    </div>
  );
}

function Node({ label, title, sub, tone }: { label: string; title: string; sub: string; tone: 'danger' | 'warning' }) {
  return (
    <div className={cx('flex-1 rounded-md border p-2.5', tone === 'danger' ? 'border-red-200 bg-red-50/50' : 'border-amber-200 bg-amber-50/50')}>
      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="font-mono text-[13px] font-semibold">{title}</p>
      <p className="mt-0.5 line-clamp-3 text-[11.5px] text-slate-600">{sub}</p>
    </div>
  );
}
function Arrow({ label }: { label: string }) {
  return <div className="flex shrink-0 items-center justify-center gap-1 text-[10px] text-muted md:flex-col"><ArrowRight className="size-4 rotate-90 md:rotate-0" />{label}</div>;
}
