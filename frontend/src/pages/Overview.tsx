import { useNavigate, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, RefreshCw, OctagonAlert, GraduationCap, ListOrdered, Activity, ArrowRight, CalendarClock } from 'lucide-react';
import { api } from '../api';
import { Badge, Button, EmptyState, ErrorState, Panel, Skeleton, SkeletonRows, StatusBadge, cx, fmtDate, relTime, useToast } from '../components/ui';
import { FLAGSHIP } from './Workspace';

export function Overview() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<any>('/dashboard'), refetchInterval: 15000 });
  const briefing = useMutation({
    mutationFn: () => api.post<any>('/ai/briefing'),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['dashboard'] }); toast({ tone: 'success', title: 'Briefing generated', body: 'Created by Gemini from live records.' }); },
    onError: (e: Error) => toast({ tone: 'error', title: 'Briefing failed', body: e.message }),
  });
  const analyze = useMutation({
    mutationFn: () => api.post<{ id: string }>('/ai/command', { instruction: FLAGSHIP }),
    onSuccess: (r) => nav(`/workspace?exec=${r.id}`),
    onError: (e: Error) => toast({ tone: 'error', title: 'Could not start analysis', body: e.message }),
  });

  if (dash.isError) return <ErrorState error={dash.error} onRetry={() => dash.refetch()} />;
  const d = dash.data;
  const first = d?.employee?.name?.split(' ')[0];
  const hour = new Date().getHours();
  const b = d?.briefing?.content;

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          {d ? <h2 className="text-xl font-semibold tracking-tight">Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {first}</h2> : <Skeleton className="h-7 w-64" />}
          <p className="mt-1 text-[13px] text-muted">{d ? `${d.analysis.stats.openTasks} open tasks · ${d.analysis.stats.blockedTasks} blocked · ${d.analysis.stats.pendingRequests} pending requests · ${d.analysis.stats.trainingDueSoon} training deadline(s) within 72h` : 'Loading your workload…'}</p>
        </div>
        <Button variant="primary" className="h-10 px-4" loading={analyze.isPending} icon={<Sparkles className="size-4" />} onClick={() => analyze.mutate()}>Analyze My Workload</Button>
      </section>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel className="lg:col-span-2" title="AI daily briefing" icon={<Sparkles className="size-4" />}
          actions={<>{d?.briefing && <span className="text-[11px] text-muted">Generated {relTime(d.briefing.generatedAt)} · {d.briefing.model}</span>}<Button size="sm" loading={briefing.isPending} icon={<RefreshCw className="size-3.5" />} onClick={() => briefing.mutate()}>{d?.briefing ? 'Regenerate' : 'Generate'}</Button></>}>
          {!d ? <SkeletonRows rows={3} /> : briefing.isPending ? <div className="space-y-2"><p className="text-xs text-muted">Gemini is reading your records via MCP…</p><SkeletonRows rows={3} /></div> : !b ? (
            <EmptyState title="No briefing generated yet" hint="Generate a briefing: FlowOS retrieves your records through MCP and Gemini summarizes deadlines, blockers and priorities." />
          ) : (
            <div>
              <p className="text-[13px] leading-relaxed">{b.summary}</p>
              <ul className="mt-3 divide-y divide-line rounded-md border border-line">
                {b.focusItems.map((f: any) => (
                  <li key={f.title} className="flex items-start gap-3 px-3 py-2">
                    <StatusBadge status={f.urgency} />
                    <div className="min-w-0 flex-1"><p className="text-[12.5px] font-medium">{f.title} <span className="id-tag">{f.ref}</span></p><p className="text-[11.5px] text-muted">{f.why}</p></div>
                  </li>
                ))}
              </ul>
              {!!b.risks?.length && <p className="mt-2 text-[11.5px] text-amber-800"><span className="font-semibold">Risks: </span>{b.risks.join(' · ')}</p>}
            </div>
          )}
        </Panel>

        <Panel title="Active blockers" icon={<OctagonAlert className="size-4" />} actions={<Link to="/blockers" className="text-[11.5px] font-medium text-primary hover:underline">Blocker Center</Link>}>
          {!d ? <SkeletonRows rows={2} /> : !d.blockers.length ? <EmptyState title="No active blockers" hint="Dependencies are re-checked after every execution." /> : (
            <ul className="space-y-2.5">
              {d.blockers.map((bl: any) => (
                <li key={bl.key} className="rounded-md border border-red-200 bg-red-50/40 p-2.5">
                  <div className="flex items-center justify-between gap-2"><span className="font-mono text-[11px] font-semibold">{bl.affectedTaskIds.join(', ')}</span><StatusBadge status={bl.status} /></div>
                  <p className="mt-1 text-[12px] leading-snug">{bl.rootCause}</p>
                  {!!bl.mitigations?.length && <p className="mt-1 text-[11px] text-muted">{bl.mitigations.length} mitigation(s) applied · still awaiting {bl.rootCauseRef?.id}</p>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel className="lg:col-span-2" title="Prioritized actions" icon={<ListOrdered className="size-4" />} actions={<span className="text-[11px] text-muted">Deterministic score: priority + deadline + blocking impact</span>} bodyClass="p-0">
          {!d ? <div className="p-4"><SkeletonRows /></div> : (
            <table className="w-full text-[12.5px]">
              <thead><tr className="border-b border-line text-left text-[11px] text-muted"><th className="px-4 py-2 font-medium">#</th><th className="py-2 font-medium">Item</th><th className="py-2 font-medium">System</th><th className="py-2 font-medium">Due</th><th className="px-4 py-2 text-right font-medium">Score</th></tr></thead>
              <tbody>
                {d.analysis.priorities.slice(0, 6).map((p: any, i: number) => (
                  <tr key={p.ref} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 font-mono text-[11px] text-muted">{i + 1}</td>
                    <td className="py-2"><p className="font-medium">{p.title} <span className="id-tag">{p.ref}</span></p><p className="text-[11px] text-muted">{p.why.join(' · ')}</p></td>
                    <td className="py-2"><Badge>{p.system}</Badge></td>
                    <td className={cx('py-2 text-[11.5px]', new Date(p.dueDate) < new Date(Date.now() + 86400000) ? 'font-medium text-red-700' : 'text-muted')}>{relTime(p.dueDate)}</td>
                    <td className="px-4 py-2 text-right font-mono text-[12px]">{p.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <div className="space-y-5">
          <Panel title="Upcoming training" icon={<GraduationCap className="size-4" />}>
            {!d ? <SkeletonRows rows={2} /> : (
              <ul className="space-y-2">
                {d.upcomingTraining.map((c: any) => (
                  <li key={c.id} className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="truncate text-[12.5px] font-medium">{c.title}</p><p className="text-[11px] text-muted">{c.mandatory ? 'Mandatory' : 'Optional'} · {c.durationMinutes} min · {c.progress}% · {c.reminders?.length ? `${c.reminders.length} reminder(s)` : 'no reminder'}</p></div>
                    <span className={cx('flex shrink-0 items-center gap-1 text-[11px]', c.hoursUntilDue < 48 ? 'font-medium text-red-700' : 'text-muted')}><CalendarClock className="size-3" />{relTime(c.dueDate)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Automation activity" icon={<Activity className="size-4" />}>
            {!d ? <SkeletonRows rows={2} /> : (
              <>
                <dl className="grid grid-cols-3 gap-2 text-center">
                  {[['Verified actions', d.automation.actionsSucceeded, 'text-success'], ['Duplicates prevented', d.automation.duplicatesPrevented, 'text-warning'], ['Failed', d.automation.actionsFailed, 'text-danger']].map(([l, v, c]) => (
                    <div key={l as string} className="rounded border border-line py-2"><dd className={cx('text-lg font-semibold', c as string)}>{v}</dd><dt className="text-[10px] text-muted">{l}</dt></div>
                  ))}
                </dl>
                <ul className="mt-3 space-y-1.5">
                  {d.recentExecutions.map((e: any) => (
                    <li key={e.id}><Link to={`/workspace?exec=${e.id}`} className="flex items-center justify-between gap-2 rounded px-1 py-1 hover:bg-slate-50"><span className="truncate text-[11.5px]">{e.instruction}</span><StatusBadge status={e.status} /></Link></li>
                  ))}
                  {!d.recentExecutions.length && <li className="text-[11.5px] text-muted">No executions yet.</li>}
                </ul>
                {d.recentExecutions.length > 0 && <Link to="/history" className="mt-2 flex items-center gap-1 text-[11.5px] font-medium text-primary hover:underline">All executions <ArrowRight className="size-3" /></Link>}
              </>
            )}
          </Panel>
        </div>
      </div>
      {d && <p className="text-[11px] text-muted">Data as of {fmtDate(d.analysis.analyzedAt)} · ERP, LMS, Helpdesk and Task Management are simulated systems backed by persistent MongoDB records.</p>}
    </div>
  );
}
