import { useState } from 'react';
import { Check, ShieldCheck, ShieldAlert, X, Play, Ban, Wrench, Copy, Lock } from 'lucide-react';
import type { Execution, PlanAction } from '../api';
import { Badge, Button, Dialog, StatusBadge, cx, humanize } from './ui';

const TOOL_LABEL: Record<string, string> = {
  create_support_ticket: 'Create IT support ticket', send_followup: 'Send ERP follow-up', escalate_request: 'Escalate ERP request',
  schedule_reminder: 'Schedule training reminder', add_task_comment: 'Comment on task', update_task_status: 'Update task status',
};
const TOOL_SYSTEM: Record<string, string> = { create_support_ticket: 'IT Helpdesk', send_followup: 'ERP', escalate_request: 'ERP', schedule_reminder: 'LMS', add_task_comment: 'Task Mgmt', update_task_status: 'Task Mgmt' };

export function ArgList({ args }: { args: Record<string, unknown> }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-[11.5px]">
      {Object.entries(args).map(([k, v]) => (
        <div key={k} className="contents"><dt className="font-mono text-muted">{k}</dt><dd className="break-words text-ink">{String(v)}</dd></div>
      ))}
    </dl>
  );
}

function ActionRow({ a, decision, onDecide, editable }: { a: PlanAction; decision?: 'APPROVED' | 'REJECTED'; onDecide?: (d: 'APPROVED' | 'REJECTED') => void; editable: boolean }) {
  const [open, setOpen] = useState(false);
  const shown = editable ? decision : a.authorizationStatus;
  return (
    <li className={cx('rounded-md border bg-white', shown === 'APPROVED' ? 'border-emerald-200' : shown === 'REJECTED' ? 'border-slate-200 opacity-75' : 'border-line')}>
      <div className="flex flex-wrap items-start gap-3 p-3">
        <span className="mt-0.5 font-mono text-[11px] font-semibold text-primary">{a.actionId}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] font-semibold">{TOOL_LABEL[a.toolName] ?? a.toolName}</span>
            <Badge>{TOOL_SYSTEM[a.toolName]}</Badge>
            <Badge tone="primary" title="Write tools always require employee authorization"><Lock className="size-3" />Requires authorization</Badge>
            {a.previouslyExecutedIn && <Badge tone="warning" title="An identical operation already succeeded"><Copy className="size-3" />Already done in {a.previouslyExecutedIn}</Badge>}
          </div>
          <p className="mt-1 text-[12.5px] text-ink">{a.description}</p>
          <p className="mt-0.5 text-xs text-muted"><span className="font-medium text-slate-600">Why: </span>{a.reason}</p>
          <button className="mt-1 text-[11px] font-medium text-primary hover:underline" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'} tool call details</button>
          {open && (
            <div className="mt-2 space-y-2 rounded bg-slate-50 p-2.5">
              <p className="font-mono text-[11px] text-muted">mcp.tools/call → {a.toolName}</p>
              <ArgList args={a.arguments} />
              <p className="text-[11px] text-muted"><span className="font-medium">Expected outcome:</span> {a.expectedOutcome}</p>
              <p className="font-mono text-[10.5px] text-slate-400">idempotency {a.idempotencyKey}</p>
              {a.result && <pre className="max-h-40 overflow-auto rounded bg-white p-2 font-mono text-[10.5px] text-slate-600 ring-1 ring-line">{JSON.stringify(a.result, null, 2)}</pre>}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          {editable && onDecide ? (
            <div className="flex gap-1" role="group" aria-label={`Decision for ${a.actionId}`}>
              <Button size="sm" variant={decision === 'APPROVED' ? 'primary' : 'success'} icon={<Check className="size-3.5" />} aria-pressed={decision === 'APPROVED'} onClick={() => onDecide('APPROVED')}>Approve</Button>
              <Button size="sm" variant={decision === 'REJECTED' ? 'primary' : 'danger'} className={decision === 'REJECTED' ? '!bg-slate-700' : ''} icon={<X className="size-3.5" />} aria-pressed={decision === 'REJECTED'} onClick={() => onDecide('REJECTED')}>Reject</Button>
            </div>
          ) : (
            <>
              <StatusBadge status={a.authorizationStatus} label={a.authorizationStatus === 'PENDING' ? 'Awaiting decision' : humanize(a.authorizationStatus)} />
              {a.executionStatus !== 'PENDING' && <StatusBadge status={a.executionStatus} />}
              {a.verificationStatus === 'VERIFIED' && <Badge tone="success"><ShieldCheck className="size-3" />Verified in DB</Badge>}
              {a.verificationStatus === 'FAILED' && <Badge tone="danger"><ShieldAlert className="size-3" />Verification failed</Badge>}
            </>
          )}
        </div>
      </div>
      {a.error && <p className="border-t border-red-100 bg-red-50 px-3 py-1.5 text-xs text-red-700">{a.error}</p>}
    </li>
  );
}

export function PlanView({ exec, onAuthorize, onExecute, busy }: { exec: Execution; onAuthorize: (d: { actionId: string; decision: 'APPROVED' | 'REJECTED' }[]) => void; onExecute: () => void; busy: boolean }) {
  const editable = exec.status === 'AWAITING_AUTHORIZATION';
  const [decisions, setDecisions] = useState<Record<string, 'APPROVED' | 'REJECTED'>>({});
  const [confirm, setConfirm] = useState(false);
  const all = exec.actions.every((a) => decisions[a.actionId]);
  const approved = exec.actions.filter((a) => decisions[a.actionId] === 'APPROVED');
  const set = (id: string, d: 'APPROVED' | 'REJECTED') => setDecisions((x) => ({ ...x, [id]: d }));
  const setAll = (d: 'APPROVED' | 'REJECTED') => setDecisions(Object.fromEntries(exec.actions.map((a) => [a.actionId, d])));

  return (
    <div className="space-y-3">
      {exec.aiSummary && <p className="text-[13px] leading-relaxed text-ink">{exec.aiSummary}</p>}
      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-primary-soft px-3 py-2 text-xs text-indigo-900">
          <span className="flex items-center gap-1.5"><ShieldCheck className="size-4" />Review each action. Nothing runs until you authorize it.</span>
          <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setAll('APPROVED')}>Approve all</Button><Button size="sm" variant="ghost" onClick={() => setAll('REJECTED')}>Reject all</Button></span>
        </div>
      )}
      <ol className="space-y-2">{exec.actions.map((a) => <ActionRow key={a.actionId} a={a} editable={editable} decision={decisions[a.actionId]} onDecide={(d) => set(a.actionId, d)} />)}</ol>

      {!!exec.rejectedProposals?.length && (
        <details className="rounded-md border border-amber-200 bg-amber-50/60 p-2.5 text-xs">
          <summary className="cursor-pointer font-medium text-amber-900"><Ban className="mr-1 inline size-3.5" />{exec.rejectedProposals.length} AI proposal(s) blocked by the policy validator</summary>
          <ul className="mt-2 space-y-1.5">{exec.rejectedProposals.map((r, i) => <li key={i}><span className="font-mono">{r.toolName}</span> — {r.reasons.join('; ')}</li>)}</ul>
        </details>
      )}
      {!!exec.analysis?.notAutomatable?.length && (
        <details className="rounded-md border border-line bg-slate-50 p-2.5 text-xs">
          <summary className="cursor-pointer font-medium text-slate-700"><Wrench className="mr-1 inline size-3.5" />Requires a person — not automatable ({exec.analysis.notAutomatable.length})</summary>
          <ul className="mt-2 space-y-1.5">{exec.analysis.notAutomatable.map((n: any, i: number) => <li key={i}><span className="font-medium">{n.item}:</span> {n.reason}</li>)}</ul>
        </details>
      )}

      {editable && (
        <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
          <span className="mr-auto text-xs text-muted">{Object.keys(decisions).length}/{exec.actions.length} decided · {approved.length} approved</span>
          <Button variant="primary" disabled={!all} loading={busy} onClick={() => setConfirm(true)} icon={<ShieldCheck className="size-4" />}>Submit decisions</Button>
        </div>
      )}
      {exec.status === 'AUTHORIZED' && (
        <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
          <span className="mr-auto text-xs text-muted">{exec.actions.filter((a) => a.authorizationStatus === 'APPROVED').length} action(s) authorized. Rejected actions will not run.</span>
          <Button variant="primary" loading={busy} onClick={onExecute} icon={<Play className="size-4" />}>Execute authorized actions</Button>
        </div>
      )}
      <Dialog open={confirm} onClose={() => setConfirm(false)} title="Confirm authorization"
        footer={<><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => { setConfirm(false); onAuthorize(exec.actions.map((a) => ({ actionId: a.actionId, decision: decisions[a.actionId] }))); }}>Confirm</Button></>}>
        <p className="mb-3 text-muted">FlowOS will act in enterprise systems on your behalf for the approved actions only.</p>
        <ul className="space-y-1.5">
          {exec.actions.map((a) => <li key={a.actionId} className="flex items-center justify-between gap-2"><span><span className="font-mono text-xs text-primary">{a.actionId}</span> {TOOL_LABEL[a.toolName]}</span><StatusBadge status={decisions[a.actionId] ?? 'PENDING'} /></li>)}
        </ul>
        {approved.length === 0 && <p className="mt-3 rounded bg-slate-100 p-2 text-xs">All actions rejected — the plan will be closed and nothing will be executed.</p>}
      </Dialog>
    </div>
  );
}
