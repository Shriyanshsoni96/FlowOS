import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Sparkles, Database, FileText, CircleAlert, Clock, Bot } from 'lucide-react';
import { api, ApiError, BUSY, TERMINAL, type Execution } from '../api';
import { useExecution } from '../hooks';
import { Badge, Button, EmptyState, ErrorState, Panel, SkeletonRows, StatusBadge, cx, fmtDate, relTime, useToast } from '../components/ui';
import { ExecutionTimeline, LifecycleRail } from '../components/Timeline';
import { PlanView } from '../components/PlanView';

export const FLAGSHIP = 'Analyze my workload, identify operational blockers and resolve everything that can be automated.';
const SUGGESTED = [FLAGSHIP, 'What is blocking my client dashboard delivery and what can be done about it?', 'Make sure I do not miss any mandatory training deadlines.', 'Follow up on my pending ERP requests that are overdue.'];

export function useStartCommand() {
  const qc = useQueryClient();
  const toast = useToast();
  const [, setParams] = useSearchParams();
  return useMutation({
    mutationFn: (instruction: string) => api.post<{ id: string }>('/ai/command', { instruction }),
    onSuccess: (r) => { setParams({ exec: r.id }); qc.invalidateQueries({ queryKey: ['executions'] }); },
    onError: (e: Error) => toast({ tone: 'error', title: 'Could not start analysis', body: e.message }),
  });
}

export function Workspace() {
  const [params, setParams] = useSearchParams();
  const execId = params.get('exec');
  const [text, setText] = useState('');
  const start = useStartCommand();
  const history = useQuery({ queryKey: ['executions'], queryFn: () => api.get<Execution[]>('/executions'), refetchInterval: 5000 });
  const busyElsewhere = history.data?.some((e) => BUSY.includes(e.status) && e.status !== 'AUTHORIZED');

  const submit = (instruction: string) => { if (!instruction.trim() || start.isPending) return; start.mutate(instruction.trim()); setText(''); };

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_300px]">
      <div className="min-w-0 space-y-5">
        <Panel bodyClass="p-0">
          <form onSubmit={(e) => { e.preventDefault(); submit(text); }} className="p-4">
            <label htmlFor="cmd" className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold"><Sparkles className="size-4 text-primary" />What should FlowOS take care of?</label>
            <div className="flex items-end gap-2 rounded-lg border border-line bg-white p-2 focus-within:border-primary focus-within:ring-2 focus-within:ring-indigo-100">
              <textarea id="cmd" rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(text); } }}
                placeholder="Describe an outcome, e.g. “Resolve whatever is blocking my deliverable due today”" className="flex-1 resize-none bg-transparent px-1 text-[13.5px] outline-none placeholder:text-slate-400" />
              <Button type="submit" variant="primary" loading={start.isPending} disabled={!text.trim() || busyElsewhere} aria-label="Run command" icon={<ArrowUp className="size-4" />}>Run</Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {SUGGESTED.map((s) => (
                <button key={s} type="button" disabled={start.isPending || busyElsewhere} onClick={() => submit(s)} className="rounded-full border border-line bg-slate-50 px-2.5 py-1 text-left text-[11.5px] text-slate-700 hover:border-indigo-200 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50">{s}</button>
              ))}
            </div>
            {busyElsewhere && <p className="mt-2 text-[11.5px] text-muted">Another execution is in progress — wait for it to reach a decision point.</p>}
          </form>
        </Panel>
        {execId ? <ExecutionWorkspace id={execId} /> : (
          <Panel><EmptyState icon={<Bot className="size-8" />} title="No command selected" hint="Run a command above or open a previous conversation. Every step below is driven by real backend events: MCP tool calls, Gemini reasoning, your authorization and database verification." /></Panel>
        )}
      </div>

      <aside className="space-y-3">
        <Panel title="Conversation history" icon={<Clock className="size-4" />} bodyClass="p-0">
          {history.isLoading ? <div className="p-3"><SkeletonRows rows={4} /></div> : history.isError ? <div className="p-3"><ErrorState error={history.error} /></div> : !history.data?.length ? <p className="p-4 text-xs text-muted">No conversations yet.</p> : (
            <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto">
              {history.data.map((e) => (
                <li key={e.id}>
                  <button onClick={() => setParams({ exec: e.id })} className={cx('w-full px-3 py-2.5 text-left hover:bg-slate-50', e.id === execId && 'bg-indigo-50/60')}>
                    <p className="line-clamp-2 text-[12px] text-ink">{e.instruction}</p>
                    <div className="mt-1 flex items-center justify-between gap-2"><span className="id-tag">{relTime(e.createdAt)}</span><StatusBadge status={e.status} /></div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </aside>
    </div>
  );
}

export function ExecutionWorkspace({ id }: { id: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { exec, events, live } = useExecution(id);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['execution', id] }); qc.invalidateQueries({ queryKey: ['events', id] }); qc.invalidateQueries({ queryKey: ['executions'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); qc.invalidateQueries({ queryKey: ['blockers'] }); };
  const authorize = useMutation({
    mutationFn: (decisions: { actionId: string; decision: string }[]) => api.post<Execution>(`/plans/${id}/authorize`, { decisions }),
    onSuccess: (r) => { refresh(); toast({ tone: r.status === 'REJECTED' ? 'info' : 'success', title: r.status === 'REJECTED' ? 'All actions rejected' : 'Authorization recorded', body: r.status === 'REJECTED' ? 'Nothing will be executed.' : 'Review and execute the authorized actions.' }); },
    onError: (e: Error) => toast({ tone: 'error', title: 'Authorization failed', body: e.message }),
  });
  const execute = useMutation({
    mutationFn: () => api.post(`/plans/${id}/execute`),
    onSuccess: () => { refresh(); toast({ tone: 'info', title: 'Executing via MCP', body: 'Follow live progress in the timeline.' }); },
    onError: (e: Error) => { refresh(); toast({ tone: 'error', title: 'Execution not started', body: e instanceof ApiError && e.status === 409 ? `Already handled: ${e.message}` : e.message }); },
  });

  // When an execution reaches a final state, refresh every view derived from enterprise records.
  const lastStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const st = exec.data?.status;
    if (st && st !== lastStatus.current && lastStatus.current && TERMINAL.includes(st)) {
      for (const k of ['dashboard', 'blockers', 'executions', 'tasks', 'erp', 'lms', 'tickets', 'integrations']) qc.invalidateQueries({ queryKey: [k] });
    }
    lastStatus.current = st;
  }, [exec.data?.status, qc]);

  if (exec.isLoading) return <Panel><SkeletonRows rows={6} /></Panel>;
  if (exec.isError) return <ErrorState error={exec.error} onRetry={() => exec.refetch()} />;
  const x = exec.data!;
  const evs = events.data ?? [];
  const ctxCalls: any[] = x.retrieval?.toolCalls ?? [];
  const showResult = ['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'VERIFIED', 'AWAITING_EXTERNAL_RESOLUTION', 'REJECTED'].includes(x.status);

  return (
    <div className="space-y-5">
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Employee instruction</p>
            <p className="mt-0.5 text-[14px] font-medium text-ink">“{x.instruction}”</p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted"><span className="font-mono">{x.id}</span>· {fmtDate(x.createdAt)} · <Bot className="size-3" />{x.aiModel}</p>
          </div>
          <div className="flex items-center gap-2">{live && <span className="flex items-center gap-1 text-[11px] text-primary"><span className="live-dot size-1.5 rounded-full bg-primary" />Live</span>}<StatusBadge status={x.status} /></div>
        </div>
        <div className="mt-4"><LifecycleRail events={evs} live={live} /></div>
        {x.status === 'FAILED' && x.error && <div className="mt-3"><ErrorState error={new Error(x.error)} /></div>}
      </Panel>

      <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <div className="min-w-0 space-y-5">
          {x.status === 'DRAFT' && (
            <Panel title="Working" icon={<Sparkles className="size-4" />}>
              <p className="text-[13px] text-muted">Gemini is retrieving records through MCP and preparing a plan. Large-model responses can take a minute or two; progress appears in the timeline as it happens.</p>
            </Panel>
          )}
          {!!x.actions.length && (
            <Panel title="Execution plan" icon={<FileText className="size-4" />} actions={x.intent && <Badge tone="primary">AI-generated · policy-validated</Badge>}>
              <PlanView key={x.status} exec={x} busy={authorize.isPending || execute.isPending} onAuthorize={(d) => authorize.mutate(d)} onExecute={() => execute.mutate()} />
            </Panel>
          )}
          {showResult && <ResultSummary x={x} />}
          {x.analysis && (
            <Panel title="Retrieved context" icon={<Database className="size-4" />}>
              <div className="flex flex-wrap gap-1.5">
                {ctxCalls.map((c, i) => <Badge key={i} tone={c.ok ? 'neutral' : 'danger'} title={c.by === 'gemini' ? 'Requested by Gemini via function calling' : 'Completed by FlowOS for deterministic analysis'}><span className="font-mono">{c.tool}</span>{c.by === 'gemini' ? ' · AI' : ' · system'}</Badge>)}
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-3 text-center sm:grid-cols-6">
                {Object.entries(x.analysis.stats ?? {}).map(([k, v]) => <div key={k} className="rounded border border-line py-2"><dd className="text-base font-semibold">{String(v)}</dd><dt className="text-[10.5px] text-muted">{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt></div>)}
              </dl>
              {x.analysis.blockers?.map((b: any) => (
                <div key={b.key} className="mt-3 rounded-md border border-red-200 bg-red-50/50 p-3">
                  <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-red-800"><CircleAlert className="size-4" />Detected blocker · {b.severity}</p>
                  <p className="mt-1 text-[12.5px]">{b.rootCause}</p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[11.5px] text-slate-600">{b.evidence.map((ev: string) => <li key={ev}>{ev}</li>)}</ul>
                </div>
              ))}
            </Panel>
          )}
        </div>
        <Panel title="Live execution timeline" icon={<Clock className="size-4" />} actions={<span className="text-[11px] text-muted">{evs.length} persisted events</span>} className="self-start">
          {events.isLoading ? <SkeletonRows rows={5} /> : events.isError ? <ErrorState error={events.error} /> : <ExecutionTimeline events={evs} live={live} />}
        </Panel>
      </div>
    </div>
  );
}

function ResultSummary({ x }: { x: Execution }) {
  const r = x.report;
  const tone = x.status === 'VERIFIED' ? 'border-emerald-200 bg-emerald-50/50' : x.status === 'FAILED' ? 'border-red-200 bg-red-50/50' : x.status === 'REJECTED' ? 'border-line bg-slate-50' : 'border-amber-200 bg-amber-50/40';
  return (
    <section className={cx('rounded-lg border p-4', tone)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold">{x.status === 'REJECTED' ? 'Plan rejected — nothing was executed' : r?.headline ?? 'Execution summary'}</h2>
        {r && <Badge tone={r.generatedBy === 'gemini' ? 'primary' : 'warning'}>{r.generatedBy === 'gemini' ? 'AI summary of verified facts' : 'System summary (AI unavailable)'}</Badge>}
      </div>
      {r?.summary && <p className="mt-1.5 text-[12.5px] leading-relaxed">{r.summary}</p>}
      {r && (
        <div className="mt-3 grid gap-3 text-[12px] sm:grid-cols-2">
          {[['Completed', r.completed, 'text-emerald-800'], ['Failed', r.failed, 'text-red-700'], ['Still blocked', r.stillBlocked, 'text-amber-800'], ['Next steps', r.nextSteps, 'text-slate-700']].map(([label, items, cls]: any) => items?.length ? (
            <div key={label}><p className={cx('font-semibold', cls)}>{label}</p><ul className="mt-1 list-disc space-y-0.5 pl-4">{items.map((i: string) => <li key={i}>{i}</li>)}</ul></div>
          ) : null)}
        </div>
      )}
      {!!x.unresolvedDependencies?.length && (
        <div className="mt-3 rounded border border-amber-300 bg-white p-2.5 text-[12px]">
          <p className="font-semibold text-amber-800">Monitoring unresolved dependencies</p>
          {x.unresolvedDependencies.map((u) => <p key={u.key} className="mt-0.5"><span className="font-mono">{u.affectedTaskIds.join(', ')}</span> remains blocked — {u.rootCause}</p>)}
        </div>
      )}
    </section>
  );
}
