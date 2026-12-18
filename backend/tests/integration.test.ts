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
