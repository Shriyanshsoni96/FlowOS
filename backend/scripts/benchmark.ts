/**
 * Live workflow benchmark (real Gemini + MCP + MongoDB) through the REST API.
 * Usage: tsx scripts/benchmark.ts <label> <runs> [--duplicate-run]
 * Each run: reset demo -> flagship command -> approve all -> execute -> independent checks.
 * With --duplicate-run, one extra run repeats the instruction WITHOUT reset (Scenario C).
 * Appends results to ../docs/benchmark-results.json.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.API ?? 'http://localhost:5000/api';
const [label = 'unlabeled', runsArg = '3'] = process.argv.slice(2);
const runs = Number(runsArg);
const duplicateRun = process.argv.includes('--duplicate-run');
const INSTRUCTION = 'Analyze my workload, identify operational blockers and resolve everything that can be automated.';

async function j(p: string, init?: RequestInit) {
  const r = await fetch(BASE + p, { ...init, headers: { 'Content-Type': 'application/json' } });
  const body = await r.json();
  if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(body)}`);
  return body;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(id: string, done: (s: string) => boolean, maxSec = 600) {
  for (let i = 0; i < maxSec; i++) { const e = await j(`/executions/${id}`); if (done(e.status)) return e; await sleep(1000); }
  throw new Error(`timeout waiting on ${id}`);
}
const TERMINAL = ['VERIFIED', 'AWAITING_EXTERNAL_RESOLUTION', 'FAILED', 'PARTIALLY_COMPLETED', 'REJECTED', 'COMPLETED'];

async function snapshot() {
  const [erp, tickets, lms, tasks, dash] = await Promise.all([j('/erp/requests'), j('/helpdesk/tickets'), j('/lms/courses'), j('/tasks'), j('/dashboard')]);
  const req = erp.find((r: any) => r.id === 'REQ-2041');
  return {
    req2041Status: req.status, escalations: req.followUps.filter((f: any) => f.kind === 'escalation').length, escalationLevel: req.escalationLevel,
    ticketsForReq: tickets.filter((t: any) => t.relatedRequestId === 'REQ-2041').length,
    lms501Reminders: lms.find((c: any) => c.id === 'LMS-501').reminders.length,
    tsk301Status: tasks.find((t: any) => t.id === 'TSK-301').status,
    dashboard: { actionsSucceeded: dash.automation.actionsSucceeded, duplicatesPrevented: dash.automation.duplicatesPrevented, activeBlockers: dash.blockers.map((b: any) => b.status), recent: dash.recentExecutions[0]?.id },
  };
}

async function runOnce(n: number, reset: boolean) {
  if (reset) await j('/simulation/reset', { method: 'POST' });
  const before = await snapshot();
  const t0 = Date.now();
  const { id } = await j('/ai/command', { method: 'POST', body: JSON.stringify({ instruction: INSTRUCTION }) });
  const planned = await waitFor(id, (s) => s !== 'DRAFT');
  const planMs = Date.now() - t0;
  const result: any = { run: n, label, reset, id, planStatus: planned.status, planMs, models: planned.aiModel, fallbacks: planned.aiFallbacks?.length ?? 0, retries: planned.aiRetries?.length ?? 0 };
  if (planned.status !== 'AWAITING_AUTHORIZATION') {
    return { ...result, error: planned.error ?? 'no actions', totalMs: Date.now() - t0, pass: false };
  }
  const acts = planned.actions;
  const has = (tool: string, pred: (a: any) => boolean = () => true) => acts.some((a: any) => a.toolName === tool && pred(a.arguments));
  result.blockerDetected = (planned.analysis?.blockers ?? []).some((b: any) => b.key === 'dep:TSK-301:erp_request:REQ-2041');
  result.proposed = acts.length + (planned.rejectedProposals?.length ?? 0);
  result.validated = acts.length;
  result.rejectedByValidator = (planned.rejectedProposals ?? []).map((r: any) => `${r.toolName}: ${r.reasons[0]}`);
  result.tools = acts.map((a: any) => `${a.toolName}(${a.arguments.relatedRequestId ?? a.arguments.requestId ?? a.arguments.courseId ?? a.arguments.taskId ?? ''})`);
  result.toolSelection = reset
    ? { ticketForReq2041: has('create_support_ticket', (x) => x.relatedRequestId === 'REQ-2041'), escalateOrFollowupReq2041: has('escalate_request', (x) => x.requestId === 'REQ-2041') || has('send_followup', (x) => x.requestId === 'REQ-2041'), reminderLms501: has('schedule_reminder', (x) => x.courseId === 'LMS-501'), noFalseUnblock: !has('update_task_status', (x) => x.taskId === 'TSK-301' && ['in_progress', 'done'].includes(x.status)) }
    : { noNewTicketProposed: !has('create_support_ticket', (x) => x.relatedRequestId === 'REQ-2041'), noReEscalation: !has('escalate_request', (x) => x.requestId === 'REQ-2041') };

  await j(`/plans/${id}/authorize`, { method: 'POST', body: JSON.stringify({ decisions: acts.map((a: any) => ({ actionId: a.actionId, decision: 'APPROVED' })) }) });
  const t1 = Date.now();
  await j(`/plans/${id}/execute`, { method: 'POST' });
  let secondExecuteRefused = false;
  try { await j(`/plans/${id}/execute`, { method: 'POST' }); } catch (e: any) { secondExecuteRefused = String(e.message).startsWith('409'); }
  const done = await waitFor(id, (s) => TERMINAL.includes(s) && s !== 'COMPLETED' || s === 'VERIFIED');
  const execMs = Date.now() - t1;
  const after = await snapshot();

  const executed = done.actions.filter((a: any) => a.executionStatus !== 'SKIPPED');
  result.execution = Object.fromEntries(['SUCCEEDED', 'DUPLICATE_PREVENTED', 'FAILED'].map((s) => [s, executed.filter((a: any) => a.executionStatus === s).length]));
  result.verifiedAll = executed.every((a: any) => a.verificationStatus === 'VERIFIED' || a.executionStatus === 'FAILED');
  result.verification = `${executed.filter((a: any) => a.verificationStatus === 'VERIFIED').length}/${executed.length}`;
  result.finalStatus = done.status;
  result.report = `${done.report?.generatedBy}${done.report?.model ? ` (${done.report.model})` : ''}`;
  result.secondExecuteRefused = secondExecuteRefused;
  // Independent DB truth (via REST reads of persistent records), not the plan's own claims.
  result.db = reset
    ? { ticketCreatedOnce: after.ticketsForReq === 1, escalatedOnce: after.escalations === 1 && after.escalationLevel === 1, reminderScheduled: after.lms501Reminders >= 1, approvalUnchanged: after.req2041Status === 'pending_approval', taskStillBlocked: after.tsk301Status === 'blocked' }
    : { noDuplicateTicket: after.ticketsForReq === before.ticketsForReq, noDuplicateEscalation: after.escalations === before.escalations, noDuplicateReminder: after.lms501Reminders === before.lms501Reminders, taskStillBlocked: after.tsk301Status === 'blocked' };
  result.dashboard = { updated: after.dashboard.recent === id && after.dashboard.actionsSucceeded - before.dashboard.actionsSucceeded === result.execution.SUCCEEDED, blockerState: after.dashboard.activeBlockers };
  result.execMs = execMs;
  result.totalMs = Date.now() - t0;
  const checks = [result.blockerDetected !== false, ...Object.values(result.toolSelection), result.verifiedAll, result.execution.FAILED === 0, result.finalStatus === 'AWAITING_EXTERNAL_RESOLUTION', secondExecuteRefused, ...Object.values(result.db), result.dashboard.updated];
  result.pass = checks.every(Boolean);
  return result;
}

const results: any[] = [];
for (let i = 1; i <= runs; i++) {
  const r = await runOnce(i, true);
  results.push(r);
  console.log(JSON.stringify(r));
}
if (duplicateRun) {
  // A duplicate run is only meaningful directly after a successful run (same data, no reset).
  if (results[results.length - 1]?.pass) {
    const r = await runOnce(runs + 1, false);
    results.push(r);
    console.log(JSON.stringify(r));
  } else console.log(JSON.stringify({ run: runs + 1, label, skipped: 'duplicate run requires the previous run to pass' }));
}
const file = path.resolve(process.cwd(), '..', 'docs', 'benchmark-results.json');
const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : [];
fs.writeFileSync(file, JSON.stringify([...existing, { label, at: new Date().toISOString(), results }], null, 2));
const ok = results.filter((r) => r.pass).length;
console.log(`SUMMARY ${label}: ${ok}/${results.length} passed; planMs=${results.map((r) => r.planMs).join(',')} totalMs=${results.map((r) => r.totalMs).join(',')}`);
