import { describe, it, expect } from 'vitest';
import { analyze } from '../src/engine/analysis.js';
import { validatePlan, type ProposedAction } from '../src/engine/validator.js';
import { canTransition, assertTransition } from '../src/engine/stateMachine.js';
import { idempotencyKeyFor, WRITE_TOOLS } from '../src/mcp/toolPolicy.js';
import { sanitize } from '../src/config.js';
import { fixtureContext } from './fixtures.js';

const ALL_TOOLS = [...WRITE_TOOLS, 'get_employee_context'];
const p = (toolName: string, args: unknown, priority = 1): ProposedAction => ({ toolName, argumentsJson: JSON.stringify(args), description: 'd', reason: 'r', expectedOutcome: 'e', priority });

describe('deterministic analysis', () => {
  it('detects the overdue software-access request blocking the deliverable', () => {
    const a = analyze(fixtureContext());
    expect(a.blockers).toHaveLength(1);
    const b = a.blockers[0];
    expect(b.affectedTaskIds).toEqual(['TSK-301']);
    expect(b.rootCauseRef).toEqual({ type: 'erp_request', id: 'REQ-2041' });
    expect(b.severity).toBe('critical');
    expect(b.linkedTicketId).toBeNull();
    expect(b.recommendedActions).toEqual(expect.arrayContaining(['create_support_ticket', 'escalate_request']));
  });
  it('does not treat normal internal sequencing as a blocker', () => {
    expect(analyze(fixtureContext()).blockers.some((b) => b.affectedTaskIds.includes('TSK-305'))).toBe(false);
  });
  it('flags mandatory training due within 24h as a risk eligible for a reminder', () => {
    const r = analyze(fixtureContext()).risks.find((x) => x.ref === 'LMS-501');
    expect(r?.eligibleActions).toContain('schedule_reminder');
  });
  it('prioritizes the blocked deliverable first', () => {
    expect(analyze(fixtureContext()).priorities[0].ref).toBe('TSK-301');
  });
  it('blocker disappears only when the dependency is actually fulfilled', () => {
    const escalatedOnly = fixtureContext((d) => { d.erp[0].escalationLevel = 1; });
    expect(analyze(escalatedOnly).blockers).toHaveLength(1);
    const fulfilled = fixtureContext((d) => { d.erp[0].status = 'fulfilled'; });
    expect(analyze(fulfilled).blockers).toHaveLength(0);
  });
  it('recommends a follow-up instead of escalation once already escalated, and no ticket if one is linked', () => {
    const ctx = fixtureContext((d) => {
      d.erp[0].escalationLevel = 1;
      d.tickets.push({ id: 'TKT-1', userId: 'EMP-1001', title: 't', description: 'd', priority: 'high', status: 'open', category: 'access', relatedRequestId: 'REQ-2041', assignedGroup: 'x', createdAt: new Date(), updatedAt: new Date(), followUps: [], createdBy: 'x' } as any);
    });
    const b = analyze(ctx).blockers[0];
    expect(b.recommendedActions).not.toContain('create_support_ticket');
    expect(b.recommendedActions).not.toContain('escalate_request');
    expect(b.recommendedActions).toContain('send_followup');
  });
});

describe('plan validator', () => {
  const ctx = fixtureContext();
  const future = new Date(Date.now() + 3600_000).toISOString();
  it('accepts the flagship actions and assigns ids + idempotency keys', () => {
    const { accepted, rejected } = validatePlan([
      p('create_support_ticket', { title: 'Expedite DataLens access', description: 'REQ-2041 is overdue and blocks TSK-301', priority: 'critical', category: 'access', relatedRequestId: 'REQ-2041' }, 1),
      p('escalate_request', { requestId: 'REQ-2041', reason: 'Overdue 2 days, blocks client release' }, 2),
      p('schedule_reminder', { courseId: 'LMS-501', scheduledAt: future, channel: 'email' }, 3),
    ], ctx, ALL_TOOLS);
    expect(rejected).toEqual([]);
    expect(accepted.map((a) => a.actionId)).toEqual(['A1', 'A2', 'A3']);
    expect(accepted.every((a) => a.requiresAuthorization && a.authorizationStatus === 'PENDING' && a.idempotencyKey.length === 32)).toBe(true);
  });
  it('rejects tools that are not allowlisted (e.g. an approval tool)', () => {
    const { accepted, rejected } = validatePlan([p('approve_request', { requestId: 'REQ-2041' })], ctx, ALL_TOOLS);
    expect(accepted).toEqual([]);
    expect(rejected[0].reasons[0]).toMatch(/allowlist/);
  });
  it('rejects tools not discovered on the MCP server', () => {
    const { rejected } = validatePlan([p('send_followup', { requestId: 'REQ-2041', message: 'Please review this request' })], ctx, ['get_employee_context']);
    expect(rejected[0].reasons[0]).toMatch(/not discovered/);
  });
  it('rejects escalation of a request that is not overdue', () => {
    const { rejected } = validatePlan([p('escalate_request', { requestId: 'REQ-2038', reason: 'Please approve my expense' })], ctx, ALL_TOOLS);
    expect(rejected[0].reasons.join()).toMatch(/not eligible for escalation/);
  });
  it('rejects unblocking a task whose dependency is unsatisfied', () => {
    const { rejected } = validatePlan([p('update_task_status', { taskId: 'TSK-301', status: 'in_progress' })], ctx, ALL_TOOLS);
    expect(rejected[0].reasons.join()).toMatch(/unsatisfied/);
  });
  it('rejects records the employee does not own and invalid / extra arguments', () => {
    const { rejected } = validatePlan([
      p('send_followup', { requestId: 'REQ-9999', message: 'hello there approver' }),
      p('send_followup', { requestId: 'REQ-2041', message: 'hello there approver', sql: 'drop' }),
      { ...p('send_followup', {}), argumentsJson: '{not json' },
    ], ctx, ALL_TOOLS);
    expect(rejected).toHaveLength(3);
    expect(rejected[0].reasons.join()).toMatch(/not found/);
    expect(rejected[1].reasons.join()).toMatch(/Invalid arguments/);
    expect(rejected[2].reasons.join()).toMatch(/not valid JSON/);
  });
  it('strips model-supplied identity and rejects past/late reminders', () => {
    const { accepted, rejected } = validatePlan([
      p('add_task_comment', { taskId: 'TSK-301', text: 'Escalated access request', employeeId: 'EMP-6666' }),
      p('schedule_reminder', { courseId: 'LMS-501', scheduledAt: new Date(Date.now() - 86400_000).toISOString(), channel: 'email' }),
      p('schedule_reminder', { courseId: 'LMS-501', scheduledAt: new Date(Date.now() + 9 * 86400_000).toISOString(), channel: 'email' }),
    ], ctx, ALL_TOOLS);
    expect(accepted[0].arguments).not.toHaveProperty('employeeId');
    expect(rejected.map((r) => r.reasons.join())).toEqual([expect.stringMatching(/past/), expect.stringMatching(/after the course deadline/)]);
  });
  it('drops duplicate actions within one plan even with different wording', () => {
    const { accepted, rejected } = validatePlan([
      p('escalate_request', { requestId: 'REQ-2041', reason: 'Overdue and blocking delivery' }),
      p('escalate_request', { requestId: 'REQ-2041', reason: 'Different words, same escalation' }),
    ], ctx, ALL_TOOLS);
    expect(accepted).toHaveLength(1);
    expect(rejected[0].reasons[0]).toMatch(/Duplicate/);
  });
  it('rejects a ticket when an open ticket already tracks the request', () => {
    const ctx2 = fixtureContext((d) => { d.tickets.push({ id: 'TKT-9', userId: 'EMP-1001', title: 'x', description: 'x', priority: 'high', status: 'open', category: 'access', relatedRequestId: 'REQ-2041', assignedGroup: 'x', createdAt: new Date(), updatedAt: new Date(), followUps: [], createdBy: 'x' } as any); });
    const { rejected } = validatePlan([p('create_support_ticket', { title: 'Expedite access', description: 'Blocked deliverable needs access', priority: 'high', category: 'access', relatedRequestId: 'REQ-2041' })], ctx2, ALL_TOOLS);
    expect(rejected[0].reasons[0]).toMatch(/already tracks/);
  });
  it('rejects tools the employee lacks permission for', () => {
    const ctx3 = fixtureContext((d) => { d.employees[0].permissions = ['erp:read']; });
    const { rejected } = validatePlan([p('send_followup', { requestId: 'REQ-2041', message: 'Please review this request' })], ctx3, ALL_TOOLS);
    expect(rejected[0].reasons[0]).toMatch(/lacks permission/);
  });
});

describe('state machine', () => {
  it('allows the flagship path', () => {
    for (const [a, b] of [['DRAFT', 'AWAITING_AUTHORIZATION'], ['AWAITING_AUTHORIZATION', 'AUTHORIZED'], ['AUTHORIZED', 'EXECUTING'], ['EXECUTING', 'COMPLETED'], ['COMPLETED', 'AWAITING_EXTERNAL_RESOLUTION'], ['AWAITING_EXTERNAL_RESOLUTION', 'VERIFIED']] as const) expect(canTransition(a, b)).toBe(true);
  });
  it('forbids skipping authorization or re-executing', () => {
    expect(canTransition('AWAITING_AUTHORIZATION', 'EXECUTING')).toBe(false);
    expect(canTransition('DRAFT', 'EXECUTING')).toBe(false);
    expect(canTransition('REJECTED', 'EXECUTING')).toBe(false);
    expect(canTransition('COMPLETED', 'EXECUTING')).toBe(false);
    expect(() => assertTransition('VERIFIED', 'EXECUTING')).toThrow(/Invalid/);
  });
});

describe('idempotency keys and sanitization', () => {
  it('keys depend on business identity, not LLM wording', () => {
    const a = idempotencyKeyFor('EMP-1001', 'escalate_request', { requestId: 'REQ-2041', reason: 'one' });
    const b = idempotencyKeyFor('EMP-1001', 'escalate_request', { requestId: 'REQ-2041', reason: 'two' });
    const c = idempotencyKeyFor('EMP-1001', 'escalate_request', { requestId: 'REQ-2038', reason: 'one' });
    expect(a).toBe(b); expect(a).not.toBe(c);
    expect(idempotencyKeyFor('EMP-1001', 'create_support_ticket', { title: 'A', relatedRequestId: 'REQ-2041' })).toBe(idempotencyKeyFor('EMP-1001', 'create_support_ticket', { title: 'B', relatedRequestId: 'REQ-2041' }));
  });
  it('redacts credentials from error text', () => {
    // Fake values assembled at runtime so secret scanners do not flag the test file.
    const fakeUri = ['mongodb+srv://', 'user:pass', '@cluster0.x.mongodb.net'].join('');
    const fakeKey = 'AIza' + 'SyA1234567890abcdefghijklmnop';
    const s = sanitize(new Error(`failed ${fakeUri} and key ${fakeKey}`));
    expect(s).not.toMatch(/user:pass/); expect(s).not.toMatch(/AIzaSy/);
  });
});
