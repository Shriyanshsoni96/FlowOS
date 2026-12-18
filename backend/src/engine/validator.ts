/**
 * Plan validation. The LLM proposes; this deterministic layer decides what is allowed.
 * Pure function: no DB access, so it can be unit-tested in isolation.
 */
import { writeToolArgs, WRITE_TOOLS, TOOL_PERMISSION, idempotencyKeyFor, type WriteToolName } from '../mcp/toolPolicy.js';
import type { ContextBundle } from './analysis.js';

export interface ProposedAction { toolName: string; description: string; argumentsJson: string; reason: string; expectedOutcome: string; priority: number }
export interface ValidatedAction {
  actionId: string; toolName: WriteToolName; description: string; arguments: Record<string, unknown>;
  reason: string; expectedOutcome: string; priority: number; requiresAuthorization: true;
  authorizationStatus: 'PENDING'; executionStatus: 'PENDING'; verificationStatus: 'PENDING'; idempotencyKey: string;
}
export interface RejectedProposal { toolName: string; description: string; arguments: unknown; reasons: string[] }

const MAX_ACTIONS = 8;

export function validatePlan(proposals: ProposedAction[], ctx: ContextBundle, discoveredTools: string[], now = new Date()) {
  const accepted: ValidatedAction[] = [];
  const rejected: RejectedProposal[] = [];
  const keys = new Set<string>();
  const userId = ctx.employee.id;
  const perms: string[] = ctx.employee.permissions ?? [];
  const sorted = [...proposals].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));

  for (const p of sorted) {
    const reasons: string[] = [];
    let args: any = undefined;
    const tool = p.toolName as WriteToolName;
    if (!WRITE_TOOLS.includes(tool)) reasons.push(`Tool "${p.toolName}" is not on the write-tool allowlist`);
    else if (!discoveredTools.includes(tool)) reasons.push(`Tool "${p.toolName}" was not discovered on the MCP server`);
    else if (!perms.includes(TOOL_PERMISSION[tool])) reasons.push(`Employee lacks permission ${TOOL_PERMISSION[tool]}`);

    if (!reasons.length) {
      try { args = JSON.parse(p.argumentsJson); } catch { reasons.push('Arguments are not valid JSON'); }
      if (args && typeof args === 'object' && 'args' in args && Object.keys(args).length === 1) args = args.args; // tolerate wrapping
      if (args && typeof args === 'object') {
        for (const k of ['employeeId', 'executionId', 'actionId']) delete args[k]; // identity is injected server-side
        const parsed = writeToolArgs[tool].safeParse(args);
        if (!parsed.success) reasons.push(`Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`);
        else args = parsed.data;
      }
    }

    if (!reasons.length) reasons.push(...businessRules(tool, args, ctx, now));

    if (!reasons.length) {
      const key = idempotencyKeyFor(userId, tool, args);
      if (keys.has(key)) reasons.push('Duplicate of another action in this plan');
      else if (accepted.length >= MAX_ACTIONS) reasons.push(`Plan exceeds ${MAX_ACTIONS} actions`);
      else {
        keys.add(key);
        accepted.push({
          actionId: `A${accepted.length + 1}`, toolName: tool, description: p.description, arguments: args,
          reason: p.reason, expectedOutcome: p.expectedOutcome, priority: accepted.length + 1, requiresAuthorization: true,
          authorizationStatus: 'PENDING', executionStatus: 'PENDING', verificationStatus: 'PENDING', idempotencyKey: key,
        });
        continue;
      }
    }
    rejected.push({ toolName: p.toolName, description: p.description, arguments: args ?? p.argumentsJson, reasons });
  }
  return { accepted, rejected };
}

function businessRules(tool: WriteToolName, a: any, ctx: ContextBundle, now: Date): string[] {
  const r: string[] = [];
  const req = (id: string) => ctx.erpRequests.find((x) => x.id === id);
  const task = (id: string) => ctx.tasks.find((x) => x.id === id);
  switch (tool) {
    case 'create_support_ticket':
      if (a.relatedRequestId) {
        if (!req(a.relatedRequestId)) r.push(`Request ${a.relatedRequestId} not found in the employee's ERP records`);
        const open = ctx.tickets.find((t) => t.relatedRequestId === a.relatedRequestId && ['open', 'in_progress'].includes(t.status));
        if (open) r.push(`Open ticket ${open.id} already tracks ${a.relatedRequestId}`);
      }
      break;
    case 'send_followup': {
      const q = req(a.requestId);
      if (!q) r.push(`Request ${a.requestId} not found in the employee's ERP records`);
      else if (!q.eligibleForFollowUp) r.push(`Request ${a.requestId} is ${q.status}; follow-up not eligible`);
      break;
    }
    case 'escalate_request': {
      const q = req(a.requestId);
      if (!q) r.push(`Request ${a.requestId} not found in the employee's ERP records`);
      else if (!q.eligibleForEscalation) r.push(`Request ${a.requestId} is not eligible for escalation (must be overdue, pending and not already escalated)`);
      break;
    }
    case 'schedule_reminder': {
      const c = ctx.courses.find((x) => x.id === a.courseId);
      const when = new Date(a.scheduledAt);
      if (!c) r.push(`Course ${a.courseId} is not assigned to the employee`);
      else {
        if (c.status === 'completed') r.push(`Course ${a.courseId} is already completed`);
        if (when.getTime() < now.getTime() - 60000) r.push('Reminder time is in the past');
        if (c.dueDate && when > new Date(c.dueDate)) r.push('Reminder time is after the course deadline');
      }
      break;
    }
    case 'add_task_comment':
      if (!task(a.taskId)) r.push(`Task ${a.taskId} is not assigned to the employee`);
      break;
    case 'update_task_status': {
      const t = task(a.taskId);
      if (!t) { r.push(`Task ${a.taskId} is not assigned to the employee`); break; }
      if (['in_progress', 'done'].includes(a.status)) {
        const dep = ctx.dependencies.find((d) => d.taskId === a.taskId);
        const unmet = (dep?.dependencies ?? []).filter((d: any) => !d.satisfied);
        if (unmet.length) r.push(`Cannot set ${a.taskId} to ${a.status}: dependencies ${unmet.map((d: any) => d.refId).join(', ')} are unsatisfied`);
      }
      break;
    }
  }
  return r;
}
