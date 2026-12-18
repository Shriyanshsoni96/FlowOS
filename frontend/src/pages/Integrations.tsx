import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Server, Bot, Database, Boxes, RotateCcw, Zap } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { Badge, Button, Dialog, ErrorState, Panel, SkeletonRows, cx, relTime, useToast } from '../components/ui';

export function Integrations() {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirmReset, setConfirmReset] = useState(false);
  const q = useQuery({ queryKey: ['integrations'], queryFn: () => api.get<any>('/integrations'), refetchInterval: 10000 });
  const outage = useMutation({
    mutationFn: (b: { system: string; enabled: boolean }) => api.post('/simulation/outage', b),
    onSuccess: (_r, b) => { qc.invalidateQueries({ queryKey: ['integrations'] }); toast({ tone: b.enabled ? 'warning' : 'success', title: `${b.system.toUpperCase()} outage simulation ${b.enabled ? 'enabled' : 'disabled'}` }); },
    onError: (e: Error) => toast({ tone: 'error', title: 'Could not change simulation', body: e.message }),
  });
  const reset = useMutation({
    mutationFn: () => api.post('/simulation/reset'),
    onSuccess: () => { qc.invalidateQueries(); toast({ tone: 'success', title: 'Demo data reset', body: 'Only FlowOS demo records were removed and reseeded.' }); },
    onError: (e: Error) => toast({ tone: 'error', title: 'Reset failed', body: e.message }),
  });

  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Panel><SkeletonRows rows={6} /></Panel>;
  const d = q.data;
  const Dot = ({ ok }: { ok: boolean }) => <span className={cx('size-2 rounded-full', ok ? 'bg-success' : 'bg-danger')} />;

  return (
    <div className="space-y-5">
      <div className="grid gap-5 md:grid-cols-3">
        <Panel title="MCP server" icon={<Server className="size-4" />} actions={<Badge tone="success">Real</Badge>}>
          <p className="flex items-center gap-2 text-[13px] font-medium"><Dot ok={d.mcp.connected} />{d.mcp.connected ? 'Connected' : 'Disconnected'}</p>
          <p className="mt-1 text-[11.5px] text-muted">{d.mcp.transport} · {d.mcp.tools.length} tools discovered · last call {relTime(d.mcp.lastCallAt)}</p>
          {d.mcp.error && <p className="mt-2 text-[11.5px] text-red-700">{d.mcp.error}</p>}
        </Panel>
        <Panel title="AI provider" icon={<Bot className="size-4" />} actions={<Badge tone="success">Real</Badge>}>
          <p className="flex items-center gap-2 text-[13px] font-medium"><Dot ok={d.ai.configured && !d.ai.lastError} />{d.ai.provider} · <span className="font-mono text-[12px]">{d.ai.model}</span></p>
          <p className="mt-1 text-[11.5px] text-muted">Last success {relTime(d.ai.lastSuccessAt)}{d.ai.lastLatencyMs ? ` · ${(d.ai.lastLatencyMs / 1000).toFixed(1)}s latency` : ''}{!d.ai.lastSuccessAt ? ' (no call since server start)' : ''}</p>
          {d.ai.fallbackModel && <p className="mt-1 text-[11.5px] text-muted">Fallback on timeout (&gt;{Math.round(d.ai.timeoutMs / 1000)}s) or 503/504: <span className="font-mono">{d.ai.fallbackModel}</span> · used {d.ai.fallbackCount}× since start{d.ai.lastModelUsed ? ` · last answered by ${d.ai.lastModelUsed}` : ''}</p>}
          {d.ai.lastError && <p className="mt-2 text-[11.5px] text-red-700">{d.ai.lastError}</p>}
        </Panel>
        <Panel title="Database" icon={<Database className="size-4" />} actions={<Badge tone="success">Real</Badge>}>
          <p className="flex items-center gap-2 text-[13px] font-medium"><Dot ok={d.database.connected} />{d.database.provider}</p>
          <p className="mt-1 text-[11.5px] text-muted">Database <span className="font-mono">{d.database.dbName}</span>{d.database.dnsFallbackUsed ? ' · public DNS fallback active' : ''}</p>
          {d.database.lastError && <p className="mt-2 text-[11.5px] text-red-700">{d.database.lastError}</p>}
        </Panel>
      </div>

      <Panel title="Enterprise systems" icon={<Boxes className="size-4" />} actions={<span className="text-[11px] text-muted">Simulated systems with working APIs and persistent MongoDB records, behind replaceable adapters</span>} bodyClass="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-[12.5px]">
            <thead><tr className="border-b border-line bg-slate-50 text-left text-[11px] text-muted"><th className="px-4 py-2 font-medium">System</th><th className="py-2 font-medium">Mode</th><th className="py-2 font-medium">Health</th><th className="py-2 font-medium">Capabilities (MCP tools)</th><th className="py-2 font-medium">Last success</th><th className="py-2 font-medium">Requests</th><th className="px-4 py-2 font-medium">Fault injection</th></tr></thead>
            <tbody>
              {d.systems.map((s: any) => (
                <tr key={s.id} className="border-b border-line last:border-0 align-top">
                  <td className="px-4 py-3 font-medium">{s.name}<p className="text-[10.5px] font-normal text-muted">{s.backing}</p></td>
                  <td className="py-3"><Badge tone="warning">Simulated</Badge></td>
                  <td className="py-3"><span className="flex items-center gap-1.5"><Dot ok={s.healthy} />{s.simulateOutage ? 'Outage (simulated)' : s.healthy ? 'Healthy' : 'Unavailable'}</span>{s.lastError && <p className="mt-1 max-w-56 text-[10.5px] text-red-700" title={s.lastError}>Last error {relTime(s.lastErrorAt)}: {s.lastError.slice(0, 80)}</p>}</td>
                  <td className="py-3"><div className="flex max-w-72 flex-wrap gap-1">{s.capabilities.map((c: string) => <span key={c} className="rounded bg-slate-100 px-1.5 py-px font-mono text-[10.5px]">{c}</span>)}</div></td>
                  <td className="py-3 text-[11.5px] text-muted">{relTime(s.lastSuccessAt)}</td>
                  <td className="py-3 font-mono text-[11.5px]">{s.requestCount}</td>
                  <td className="px-4 py-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px]">
                      <input type="checkbox" className="peer sr-only" checked={s.simulateOutage} disabled={outage.isPending || !d.simulationControls} onChange={(e) => outage.mutate({ system: s.id, enabled: e.target.checked })} />
                      <span className="relative h-4 w-7 rounded-full bg-slate-300 transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-3 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-danger peer-checked:after:translate-x-3 peer-focus-visible:ring-2 peer-focus-visible:ring-primary" />
                      Simulate outage
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Registered MCP tools" icon={<Zap className="size-4" />} bodyClass="p-0">
        <ul className="grid divide-y divide-line md:grid-cols-2 md:divide-y-0">
          {d.mcp.tools.map((t: any) => (
            <li key={t.name} className="flex items-start gap-2 border-line px-4 py-2.5 md:border-b">
              <Badge tone={t.category === 'write' ? 'primary' : t.category === 'verify' ? 'success' : 'neutral'}>{t.category}</Badge>
              <div className="min-w-0"><p className="font-mono text-[12px] font-medium">{t.name}</p><p className="text-[11.5px] text-muted">{t.description}</p></div>
            </li>
          ))}
        </ul>
      </Panel>

      <div className="flex justify-end">
        <Button variant="danger" icon={<RotateCcw className="size-3.5" />} disabled={!d.simulationControls} title={d.simulationControls ? undefined : 'Simulation controls are disabled in this environment'} onClick={() => setConfirmReset(true)}>Reset demo data</Button>
      </div>
      <Dialog open={confirmReset} onClose={() => setConfirmReset(false)} title="Reset FlowOS demo data?"
        footer={<><Button onClick={() => setConfirmReset(false)}>Cancel</Button><Button variant="primary" loading={reset.isPending} onClick={() => { setConfirmReset(false); reset.mutate(); }}>Reset</Button></>}>
        <p>This deletes only records flagged as FlowOS demo data (tasks, requests, tickets, executions, audit logs) and reseeds the flagship scenario with fresh relative deadlines.</p>
      </Dialog>
    </div>
  );
}
