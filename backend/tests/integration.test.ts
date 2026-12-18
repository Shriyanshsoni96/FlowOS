/**
 * Integration tests: real MongoDB (flowos_test), real MCP server process, real executor.
 * Plans are constructed through the real validator (bypassing only the Gemini proposal step).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { connectDb, disconnectDb } from '../src/db.js';
import { resetDemo, DEMO_EMPLOYEE_ID as U } from '../src/seed.js';
import { listMcpTools, callMcpTool, closeMcp } from '../src/mcp/client.js';
import { retrieveContextViaMcp, createPlanRecord, syncBlockers } from '../src/engine/orchestrator.js';
import { validatePlan, type ProposedAction } from '../src/engine/validator.js';
import { authorizePlan, startExecution, runExecution, monitorBlockers } from '../src/engine/executor.js';
import { analyze } from '../src/engine/analysis.js';
import { transition } from '../src/engine/events.js';
import { ExecutionPlan, SupportTicket, ErpRequest, LmsCourse, IntegrationState, ExecutionLog, Blocker, Task } from '../src/models.js';
import { createApp } from '../src/app.js';
import { env } from '../src/config.js';

const p = (toolName: string, args: unknown, priority = 1): ProposedAction => ({ toolName, argumentsJson: JSON.stringify(args), description: `test ${toolName}`, reason: 'test', expectedOutcome: 'test', priority });
const flagshipProposals = () => [
  p('create_support_ticket', { title: 'Expedite DataLens Pro access (REQ-2041)', description: 'REQ-2041 is overdue and blocks TSK-301 due today.', priority: 'critical', category: 'access', relatedRequestId: 'REQ-2041' }, 1),
  p('escalate_request', { requestId: 'REQ-2041', reason: 'Overdue past SLA and blocking a client deliverable due today.' }, 2),
  p('schedule_reminder', { courseId: 'LMS-501', scheduledAt: new Date(Date.now() + 2 * 3600_000).toISOString(), channel: 'email', note: 'Complete before deadline' }, 3),
];

async function buildPlan(proposals: ProposedAction[]) {
  const id = await createPlanRecord(U, 'test instruction');
  const ctx = await retrieveContextViaMcp(U);
  await syncBlockers(U, analyze(ctx)); // mirrors runPlanning (blockers are persisted during Detect)
  const tools = (await listMcpTools()).map((t) => t.name);
  const { accepted, rejected } = validatePlan(proposals, ctx, tools);
  await transition(id, 'DRAFT', 'AWAITING_AUTHORIZATION', 'test', { actions: accepted, rejectedProposals: rejected });
  return { id, accepted, rejected };
}
async function approveAndRun(id: string, decide: (a: any) => 'APPROVED' | 'REJECTED' = () => 'APPROVED') {
  const plan = (await ExecutionPlan.findOne({ id }).lean())!;
  const auth = await authorizePlan(id, U, plan.actions.map((a: any) => ({ actionId: a.actionId, decision: decide(a) })));
  if (auth.status !== 'AUTHORIZED') return auth;
  await startExecution(id, U);
  await runExecution(id, U);
  return (await ExecutionPlan.findOne({ id }).lean())!;
}

beforeAll(async () => {
  expect(env.MONGODB_DB).toBe('flowos_test');
  await connectDb();
});
afterAll(async () => { await closeMcp(); await disconnectDb(); });
beforeEach(async () => { await resetDemo(); });

describe('database + MCP', () => {
  it('connects to the isolated test database and seeding is idempotent', async () => {
    const { seedDemo } = await import('../src/seed.js');
    await seedDemo(); await seedDemo();
    expect(await ErpRequest.countDocuments({ id: 'REQ-2041' })).toBe(1);
    expect(await Task.countDocuments({ userId: U })).toBe(5);
  });
  it('discovers all tools over MCP and invokes a read tool against persistent records', async () => {
    const tools = await listMcpTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['get_erp_requests', 'create_support_ticket', 'escalate_request', 'schedule_reminder', 'verify_action']));
    const r = await callMcpTool('get_erp_requests', { employeeId: U });
    expect(r.ok).toBe(true);
    expect(r.data.find((x: any) => x.id === 'REQ-2041')).toMatchObject({ status: 'pending_approval', overdue: true, eligibleForEscalation: true });
  });
  it('MCP server refuses write tools without a persisted, approved, executing action', async () => {
    const r = await callMcpTool('create_support_ticket', { employeeId: U, executionId: 'EXE-none', actionId: 'A1', args: { title: 'Sneaky ticket attempt', description: 'should never be created', priority: 'low', category: 'other' } });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('FORBIDDEN');
    expect(await SupportTicket.countDocuments({ title: 'Sneaky ticket attempt' })).toBe(0);
  });
  it('MCP server refuses execution when arguments differ from the authorized ones', async () => {
    const { id } = await buildPlan(flagshipProposals());
    await authorizePlan(id, U, ['A1', 'A2', 'A3'].map((a) => ({ actionId: a, decision: 'APPROVED' as const })));
    await startExecution(id, U);
    const r = await callMcpTool('escalate_request', { employeeId: U, executionId: id, actionId: 'A2', args: { requestId: 'REQ-2038', reason: 'tampered arguments here' } });
    expect(r.ok).toBe(false);
    expect(r.error?.message).toMatch(/Arguments differ|not a escalate_request/);
  });
});

describe('Scenario A — successful execution with verification', () => {
  it('creates ticket, escalates, schedules reminder; verifies in DB; blocker stays unresolved', async () => {
    const { id, accepted } = await buildPlan(flagshipProposals());
    expect(accepted).toHaveLength(3);
    const done = await approveAndRun(id);
    expect(done.actions.map((a: any) => [a.executionStatus, a.verificationStatus])).toEqual([['SUCCEEDED', 'VERIFIED'], ['SUCCEEDED', 'VERIFIED'], ['SUCCEEDED', 'VERIFIED']]);
    const ticket = await SupportTicket.findOne({ relatedRequestId: 'REQ-2041' }).lean();
    expect(ticket?.status).toBe('open');
    const req = await ErpRequest.findOne({ id: 'REQ-2041' }).lean();
    expect(req?.escalationLevel).toBe(1);
    expect(req?.status).toBe('pending_approval'); // employee cannot approve own request
    expect((await LmsCourse.findOne({ id: 'LMS-501' }).lean())?.reminders).toHaveLength(1);
    // Scenario E: escalation succeeded but the dependency is unsatisfied → still blocked.
    expect(done.status).toBe('AWAITING_EXTERNAL_RESOLUTION');
    expect((await Task.findOne({ id: 'TSK-301' }).lean())?.status).toBe('blocked');
    const blocker = await Blocker.findOne({ key: 'dep:TSK-301:erp_request:REQ-2041' }).lean();
    expect(blocker?.status).toBe('mitigation_in_progress');
    expect(blocker?.mitigations?.length).toBeGreaterThanOrEqual(2);
    // Audit log persisted in order with verification events.
    const logs = await ExecutionLog.find({ executionId: id }).sort({ seq: 1 }).lean();
    expect(logs.filter((l) => l.eventType === 'verification_performed')).toHaveLength(3);
    expect(logs.some((l) => l.eventType === 'external_resolution_pending')).toBe(true);
    expect(done.report.generatedBy).toBe('system'); // AI disabled in tests, and labeled as such
  });
});

describe('Scenario B — authorization rejected', () => {
  it('rejected actions are never executed and no data changes', async () => {
    const { id } = await buildPlan(flagshipProposals());
    const res = await approveAndRun(id, () => 'REJECTED');
    expect(res.status).toBe('REJECTED');
    expect(await SupportTicket.countDocuments({ relatedRequestId: 'REQ-2041' })).toBe(0);
    expect((await ErpRequest.findOne({ id: 'REQ-2041' }).lean())?.escalationLevel).toBe(0);
    await expect(startExecution(id, U)).rejects.toThrow(/only AUTHORIZED/);
  });
  it('partial rejection: only approved actions run', async () => {
    const { id } = await buildPlan(flagshipProposals());
    const done = await approveAndRun(id, (a) => (a.toolName === 'escalate_request' ? 'REJECTED' : 'APPROVED'));
    expect(done.actions.find((a: any) => a.toolName === 'escalate_request')?.executionStatus).toBe('SKIPPED');
    expect((await ErpRequest.findOne({ id: 'REQ-2041' }).lean())?.escalationLevel).toBe(0);
    expect(await SupportTicket.countDocuments({ relatedRequestId: 'REQ-2041' })).toBe(1);
  });
  it('cannot execute before authorization, and decisions are required for every action', async () => {
    const { id } = await buildPlan(flagshipProposals());
    await expect(startExecution(id, U)).rejects.toThrow(/only AUTHORIZED/);
    await expect(authorizePlan(id, U, [{ actionId: 'A1', decision: 'APPROVED' }])).rejects.toThrow(/decision is required/);
  });
});

describe('Scenario C — duplicate execution', () => {
  it('re-running the same operations creates no duplicate ticket, escalation or reminder', async () => {
    const first = await buildPlan(flagshipProposals());
    await approveAndRun(first.id);
    // Second plan bypassing validator dedupe (simulates a stale plan) → executor idempotency must stop it.
    const second = await createPlanRecord(U, 'duplicate');
    await transition(second, 'DRAFT', 'AWAITING_AUTHORIZATION', 'test', { actions: first.accepted });
    const done = await approveAndRun(second);
    expect(done.actions.every((a: any) => a.executionStatus === 'DUPLICATE_PREVENTED')).toBe(true);
    expect(await SupportTicket.countDocuments({ relatedRequestId: 'REQ-2041' })).toBe(1);
    expect((await ErpRequest.findOne({ id: 'REQ-2041' }).lean())?.followUps?.filter((f: any) => f.kind === 'escalation')).toHaveLength(1);
    expect((await LmsCourse.findOne({ id: 'LMS-501' }).lean())?.reminders).toHaveLength(1);
  });
  it('validator drops a ticket proposal once a ticket already tracks the request', async () => {
    await approveAndRun((await buildPlan(flagshipProposals())).id);
    const { rejected } = await buildPlan(flagshipProposals());
    expect(rejected.map((r) => r.toolName)).toEqual(expect.arrayContaining(['create_support_ticket', 'escalate_request']));
  });
  it('execute endpoint refuses a second execution of the same plan', async () => {
    const app = createApp();
    const { id } = await buildPlan(flagshipProposals());
    await authorizePlan(id, U, ['A1', 'A2', 'A3'].map((a) => ({ actionId: a, decision: 'APPROVED' as const })));
    await startExecution(id, U);
    const res = await request(app).post(`/api/plans/${id}/execute`);
    expect(res.status).toBe(409);
    await runExecution(id, U);
  });
});

describe('Scenario D — integration failure', () => {
  it('helpdesk outage: ticket fails honestly, other actions still complete', async () => {
    const { id } = await buildPlan(flagshipProposals());
    await IntegrationState.updateOne({ system: 'helpdesk' }, { $set: { simulateOutage: true } });
    try {
      const done = await approveAndRun(id);
      const ticket: any = done.actions.find((a: any) => a.toolName === 'create_support_ticket');
      expect(ticket.executionStatus).toBe('FAILED');
      expect(ticket.verificationStatus).toBe('NOT_APPLICABLE');
      expect(ticket.error).toMatch(/UNAVAILABLE/);
      expect(done.actions.filter((a: any) => a.executionStatus === 'SUCCEEDED')).toHaveLength(2);
      expect(['PARTIALLY_COMPLETED', 'AWAITING_EXTERNAL_RESOLUTION']).toContain(done.status);
      expect(done.statusHistory.map((s: any) => s.to)).toContain('PARTIALLY_COMPLETED');
      expect(await SupportTicket.countDocuments({ relatedRequestId: 'REQ-2041' })).toBe(0);
    } finally {
      await IntegrationState.updateOne({ system: 'helpdesk' }, { $set: { simulateOutage: false } });
    }
  });
  it('a failed action can be safely retried later (no false duplicate)', async () => {
    const first = await buildPlan([flagshipProposals()[0]]);
    await IntegrationState.updateOne({ system: 'helpdesk' }, { $set: { simulateOutage: true } });
    const failed = await approveAndRun(first.id);
    expect(failed.actions[0].executionStatus).toBe('FAILED');
    await IntegrationState.updateOne({ system: 'helpdesk' }, { $set: { simulateOutage: false } });
    const second = await buildPlan([flagshipProposals()[0]]);
    const done = await approveAndRun(second.id);
    expect(done.actions[0].executionStatus).toBe('SUCCEEDED');
    expect(await SupportTicket.countDocuments({ relatedRequestId: 'REQ-2041' })).toBe(1);
  });
  it('REST API returns 503 with an honest error when an integration is down', async () => {
    await IntegrationState.updateOne({ system: 'erp' }, { $set: { simulateOutage: true } });
    const res = await request(createApp()).get('/api/erp/requests');
    await IntegrationState.updateOne({ system: 'erp' }, { $set: { simulateOutage: false } });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UNAVAILABLE');
  });
});

describe('Scenario E — unresolved blocker and monitoring', () => {
  it('blocker resolves only after the dependency is actually fulfilled', async () => {
    const { id } = await buildPlan(flagshipProposals());
    await approveAndRun(id);
    let m = await monitorBlockers(U);
    expect(m.activeBlockers).toHaveLength(1);
    expect(m.closedExecutions).toEqual([]);
    await ErpRequest.updateOne({ id: 'REQ-2041' }, { $set: { status: 'fulfilled' } }); // external approver acts
    m = await monitorBlockers(U);
    expect(m.activeBlockers).toHaveLength(0);
    expect(m.closedExecutions).toContain(id);
    expect((await ExecutionPlan.findOne({ id }).lean())?.status).toBe('VERIFIED');
  });
  it('validator refuses to unblock the task while access is pending', async () => {
    const { rejected } = await buildPlan([p('update_task_status', { taskId: 'TSK-301', status: 'done' })]);
    expect(rejected[0].reasons.join()).toMatch(/unsatisfied/);
    const ctx = await retrieveContextViaMcp(U);
    expect((await syncBlockers(U, analyze(ctx))).length).toBe(1);
  });
});

describe('REST API contracts', () => {
  const app = createApp();
  it('GET endpoints return persistent records', async () => {
    for (const path of ['/api/health', '/api/employee', '/api/tasks', '/api/erp/requests', '/api/lms/courses', '/api/helpdesk/tickets', '/api/blockers', '/api/dashboard', '/api/executions', '/api/integrations']) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(200);
    }
    const tasks = await request(app).get('/api/tasks');
    expect(tasks.body.find((t: any) => t.id === 'TSK-301').resolvedDependencies[0]).toMatchObject({ refId: 'REQ-2041', satisfied: false });
  });
  it('validates input and returns consistent errors', async () => {
    expect((await request(app).post('/api/ai/command').send({ instruction: '' })).status).toBe(400);
    expect((await request(app).post('/api/plans/EXE-nope/authorize').send({ decisions: [{ actionId: 'A1', decision: 'APPROVED' }] })).status).toBe(404);
    expect((await request(app).post('/api/plans/EXE-nope/authorize').send({ decisions: [{ actionId: 'A1', decision: 'MAYBE' }] })).status).toBe(400);
    expect((await request(app).get('/api/executions/EXE-nope')).status).toBe(404);
    const health = await request(app).get('/api/health');
    expect(JSON.stringify(health.body)).not.toMatch(/mongodb\+srv|AIza/);
  });
});

describe('stabilization: reset safety, recovery and concurrency', () => {
  it('demo reset removes only demo:true records and never touches non-demo or unrelated data', async () => {
    const mongoose = (await import('mongoose')).default;
    const db = mongoose.connection.db!;
    await Task.collection.insertOne({ id: 'TSK-REAL-1', userId: U, title: 'Non-demo task', status: 'todo', demo: false } as any);
    await db.collection('unrelated_collection').insertOne({ marker: 'keep-me' });
    await SupportTicket.create({ id: 'TKT-DEMO-X', userId: U, title: 'demo ticket created by tool', status: 'open' } as any); // defaults to demo:true
    try {
      await resetDemo();
      expect(await Task.countDocuments({ id: 'TSK-REAL-1' })).toBe(1);
      expect(await db.collection('unrelated_collection').countDocuments({ marker: 'keep-me' })).toBe(1);
      expect(await SupportTicket.countDocuments({ id: 'TKT-DEMO-X' })).toBe(0);
      expect(await ErpRequest.countDocuments({ id: 'REQ-2041', status: 'pending_approval' })).toBe(1);
    } finally {
      await Task.collection.deleteOne({ id: 'TSK-REAL-1' });
      await db.collection('unrelated_collection').drop().catch(() => {});
    }
  });
  it('a stale in-progress idempotency lock (interrupted run) is taken over without creating duplicates', async () => {
    const { IdempotencyRecord } = await import('../src/models.js');
    const { id, accepted } = await buildPlan([flagshipProposals()[0]]);
    const old = new Date(Date.now() - 10 * 60_000);
    await IdempotencyRecord.create({ key: accepted[0].idempotencyKey, executionId: 'EXE-crashed', actionId: 'A1', toolName: 'create_support_ticket', status: 'in_progress', createdAt: old, updatedAt: old });
    const done = await approveAndRun(id);
    expect(done.actions[0].executionStatus).toBe('SUCCEEDED');
    expect(await SupportTicket.countDocuments({ relatedRequestId: 'REQ-2041' })).toBe(1);
  });
  it('a fresh in-progress lock is respected (no concurrent double write)', async () => {
    const { IdempotencyRecord } = await import('../src/models.js');
    const { id, accepted } = await buildPlan([flagshipProposals()[0]]);
    await IdempotencyRecord.create({ key: accepted[0].idempotencyKey, executionId: 'EXE-other', actionId: 'A1', toolName: 'create_support_ticket', status: 'in_progress', createdAt: new Date(), updatedAt: new Date() });
    const done = await approveAndRun(id);
    expect(done.actions[0].executionStatus).toBe('DUPLICATE_PREVENTED');
    expect(await SupportTicket.countDocuments({ relatedRequestId: 'REQ-2041' })).toBe(0);
  });
  it('executions interrupted by a restart are marked FAILED so they cannot block new commands', async () => {
    const { recoverInterruptedExecutions } = await import('../src/engine/executor.js');
    const id = await createPlanRecord(U, 'interrupted');
    expect(await recoverInterruptedExecutions()).toBeGreaterThanOrEqual(1);
    const p = await ExecutionPlan.findOne({ id }).lean();
    expect(p?.status).toBe('FAILED');
    expect(p?.error).toMatch(/server restart/);
  });
  it('concurrent authorizations: exactly one succeeds and the audit log is written once', async () => {
    const { id } = await buildPlan(flagshipProposals());
    const decisions = ['A1', 'A2', 'A3'].map((a) => ({ actionId: a, decision: 'APPROVED' as const }));
    const results = await Promise.allSettled([authorizePlan(id, U, decisions), authorizePlan(id, U, decisions)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await ExecutionLog.countDocuments({ executionId: id, eventType: 'action_approved' })).toBe(3);
  });
  it('monitoring closes an execution with failed actions as PARTIALLY_COMPLETED, not VERIFIED', async () => {
    const { id } = await buildPlan(flagshipProposals());
    await IntegrationState.updateOne({ system: 'lms' }, { $set: { simulateOutage: true } });
    try { await approveAndRun(id); } finally { await IntegrationState.updateOne({ system: 'lms' }, { $set: { simulateOutage: false } }); }
    expect((await ExecutionPlan.findOne({ id }).lean())?.status).toBe('AWAITING_EXTERNAL_RESOLUTION');
    await ErpRequest.updateOne({ id: 'REQ-2041' }, { $set: { status: 'fulfilled' } });
    const m = await monitorBlockers(U);
    expect(m.closedExecutions).toContain(id);
    expect((await ExecutionPlan.findOne({ id }).lean())?.status).toBe('PARTIALLY_COMPLETED');
  });
});

describe('IT Support Console: external resolution of a blocker (demo personas)', () => {
  const app = createApp();
  const asIt = (r: request.Test) => r.set('X-FlowOS-Persona', 'it_support');

  it('ticket creation -> IT fulfils access and resolves ticket -> re-check verifies, resolves blocker, unblocks (not completes) the task', async () => {
    // 1. Employee workflow: FlowOS creates the ticket and escalates REQ-2041.
    const { id } = await buildPlan(flagshipProposals());
    const run = await approveAndRun(id);
    expect(run.status).toBe('AWAITING_EXTERNAL_RESOLUTION');
    const ticketId = (await SupportTicket.findOne({ userId: U, relatedRequestId: 'REQ-2041', status: 'open' }).lean())!.id;
    expect(ticketId).toMatch(/^TKT-/);

    // 2. IT queue shows the actual ticket with the related ERP request and the dependent task.
    const queue = await asIt(request(app).get('/api/it/queue'));
    expect(queue.status).toBe(200);
    const row = queue.body.find((t: any) => t.id === ticketId);
    expect(row).toMatchObject({ status: 'open', relatedRequestId: 'REQ-2041', requester: { id: U } });
    expect(row.relatedRequest).toMatchObject({ id: 'REQ-2041', status: 'pending_approval', escalationLevel: 1 });
    expect(row.dependentTasks.map((t: any) => t.id)).toContain('TSK-301');
    const reqs = await asIt(request(app).get('/api/it/requests'));
    expect(reqs.body.find((r: any) => r.id === 'REQ-2041')).toMatchObject({ eligibleForFulfilment: true });
    expect(reqs.body.every((r: any) => r.requestType === 'software_access')).toBe(true);

    // 3. Permissions: the employee cannot fulfil their own access or use the IT console; IT cannot run the employee's AI.
    expect((await request(app).post('/api/it/requests/REQ-2041/fulfil').send({ note: 'self-grant attempt' })).status).toBe(403);
    expect((await request(app).get('/api/it/queue')).status).toBe(403);
    expect((await asIt(request(app).post('/api/ai/command')).send({ instruction: 'do something' })).status).toBe(403);
    expect((await asIt(request(app).post('/api/blockers/recheck'))).status).toBe(403);
    expect((await request(app).get('/api/tasks').set('X-FlowOS-Persona', 'admin')).status).toBe(400);
    expect((await asIt(request(app).post('/api/it/requests/REQ-2041/fulfil')).send({ note: 'x' })).status).toBe(400); // note required
    expect((await asIt(request(app).post('/api/it/requests/REQ-2038/fulfil')).send({ note: 'not software access' })).status).toBe(409);
    expect((await ErpRequest.findOne({ id: 'REQ-2041' }).lean())?.status).toBe('pending_approval');

    // Before IT acts, a re-check changes nothing.
    let recheck = await request(app).post('/api/blockers/recheck');
    expect(recheck.body.activeBlockers).toHaveLength(1);
    expect(recheck.body.unblockedTasks).toEqual([]);

    // 4. IT fulfils the access request and resolves the ticket, with notes; both persisted with audit records.
    const ful = await asIt(request(app).post('/api/it/requests/REQ-2041/fulfil')).send({ note: 'DataLens Pro licence assigned; SSO group added.' });
    expect(ful.status).toBe(200);
    expect(ful.body.request).toMatchObject({ status: 'fulfilled', fulfilment: { by: 'EMP-2001', byName: 'Rohan Kapoor' } });
    expect((await asIt(request(app).post('/api/it/requests/REQ-2041/fulfil')).send({ note: 'second time around' })).status).toBe(409);
    const res = await asIt(request(app).post(`/api/it/tickets/${ticketId}/resolve`)).send({ resolutionNote: 'Access granted under REQ-2041; user confirmed login.' });
    expect(res.status).toBe(200);
    expect((await SupportTicket.findOne({ id: ticketId }).lean())).toMatchObject({ status: 'resolved', resolution: { byName: 'Rohan Kapoor', note: 'Access granted under REQ-2041; user confirmed login.' } });
    expect((await asIt(request(app).post(`/api/it/tickets/${ticketId}/resolve`)).send({ resolutionNote: 'resolve it again' })).status).toBe(409);
    const audit = await asIt(request(app).get('/api/it/audit'));
    expect(audit.body.map((a: any) => a.action)).toEqual(expect.arrayContaining(['erp.request.fulfilled', 'helpdesk.ticket.resolved']));
    // The task is untouched by IT: still blocked until FlowOS re-checks.
    expect((await Task.findOne({ id: 'TSK-301' }).lean())?.status).toBe('blocked');

    // 5. Employee re-checks: ERP re-read via MCP, blocker resolved with evidence, task unblocked to "todo" (never "done").
    recheck = await request(app).post('/api/blockers/recheck');
    expect(recheck.status).toBe(200);
    expect(recheck.body.activeBlockers).toHaveLength(0);
    expect(recheck.body.resolvedBlockers[0].evidence.join()).toMatch(/get_request_status\(REQ-2041\).*status=fulfilled, fulfilled by Rohan Kapoor/);
    expect(recheck.body.unblockedTasks).toEqual([expect.objectContaining({ taskId: 'TSK-301', previousStatus: 'blocked', status: 'todo' })]);
    expect(recheck.body.closedExecutions).toContain(id);
    const task = (await Task.findOne({ id: 'TSK-301' }).lean())!;
    expect(task.status).toBe('todo');
    expect(task.comments!.some((c: any) => /Unblocked by FlowOS/.test(c.text!))).toBe(true);
    const blocker = (await Blocker.findOne({ key: 'dep:TSK-301:erp_request:REQ-2041' }).lean())!;
    expect(blocker.status).toBe('resolved');
    expect(blocker.resolutionEvidence!.join()).toMatch(/fulfilled/);
    const exe = (await ExecutionPlan.findOne({ id }).lean())!;
    expect(exe.status).toBe('VERIFIED');
    expect((await ExecutionLog.find({ executionId: id, eventType: { $in: ['dependency_verified', 'task_unblocked'] } }).lean()).length).toBe(2);

    // 6. A second re-check is idempotent: no duplicate unblock, comment or audit.
    recheck = await request(app).post('/api/blockers/recheck');
    expect(recheck.body.unblockedTasks).toEqual([]);
    expect((await Task.findOne({ id: 'TSK-301' }).lean())!.comments!.filter((c: any) => /Unblocked by FlowOS/.test(c.text!))).toHaveLength(1);
  });
});
