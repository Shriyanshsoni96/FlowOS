/**
 * FlowOS MCP server — a genuine Model Context Protocol server (stdio transport).
 * Exposes allowlisted enterprise tools backed by the integration adapters.
 * NOTE: stdout is reserved for JSON-RPC; diagnostics go to stderr only.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { connectDb } from '../db.js';
import { sanitize } from '../config.js';
import { adapters, AppError } from '../adapters/index.js';
import { Employee, ExecutionPlan } from '../models.js';
import { writeToolArgs, TOOL_PERMISSION, type WriteToolName } from './toolPolicy.js';
import { verifyActionAgainstDb } from '../engine/verification.js';

const server = new McpServer({ name: 'flowos-enterprise-tools', version: '1.0.0' });

const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: { data } as Record<string, unknown> });
const fail = (e: unknown) => {
  const code = e instanceof AppError ? e.code : 'INTERNAL';
  return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: { code, message: sanitize(e) } }) }] };
};
const wrap = <A,>(fn: (a: A) => Promise<unknown>) => async (a: A) => { try { await connectDb(); return ok(await fn(a)); } catch (e) { return fail(e); } };

const employeeId = z.string().regex(/^EMP-\d+$/).describe('Injected by the FlowOS backend; never chosen by the model');
const authCtx = { employeeId, executionId: z.string().min(3), actionId: z.string().min(1) };

async function requireEmployee(id: string) {
  const emp = await Employee.findOne({ id }).lean();
  if (!emp) throw new AppError('FORBIDDEN', `Unknown employee ${id}`, 403);
  return emp;
}

/**
 * Defense in depth: a write tool runs only if the backend persisted an APPROVED action for this
 * execution, the plan is EXECUTING, the employee owns the plan and holds the permission, and the
 * arguments match the validated, authorized arguments exactly.
 */
async function authorizeWrite(tool: WriteToolName, ctx: { employeeId: string; executionId: string; actionId: string }, args: unknown) {
  const emp = await requireEmployee(ctx.employeeId);
  if (!emp.permissions?.includes(TOOL_PERMISSION[tool])) throw new AppError('FORBIDDEN', `Employee lacks permission ${TOOL_PERMISSION[tool]}`, 403);
  const plan = await ExecutionPlan.findOne({ id: ctx.executionId }).lean();
  if (!plan) throw new AppError('FORBIDDEN', `Execution ${ctx.executionId} not found`, 403);
  if (plan.userId !== ctx.employeeId) throw new AppError('FORBIDDEN', 'Execution belongs to another employee', 403);
  if (plan.status !== 'EXECUTING') throw new AppError('FORBIDDEN', `Execution is ${plan.status}, not EXECUTING`, 403);
  const action = plan.actions.find((x: any) => x.actionId === ctx.actionId);
  if (!action || action.toolName !== tool) throw new AppError('FORBIDDEN', `Action ${ctx.actionId} is not a ${tool} action in this plan`, 403);
  if (action.authorizationStatus !== 'APPROVED') throw new AppError('FORBIDDEN', `Action ${ctx.actionId} was not authorized by the employee (${action.authorizationStatus})`, 403);
  if (JSON.stringify(action.arguments) !== JSON.stringify(args)) throw new AppError('FORBIDDEN', 'Arguments differ from the authorized action', 403);
  return { idempotencyKey: action.idempotencyKey as string };
}

// ---------------- Read tools ----------------
server.registerTool('get_employee_context', {
  description: 'Get the employee profile: role, department, manager, permissions and current time. Use first to understand who you are acting for.',
  inputSchema: { employeeId }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId }) => {
  const e = await requireEmployee(employeeId);
  const { _id, demo, ...rest } = e as any;
  return { ...rest, now: new Date().toISOString() };
}));

server.registerTool('get_pending_tasks', {
  description: 'List project tasks assigned to the employee (Task Management system) with priority, status, due dates and declared dependencies.',
  inputSchema: { employeeId, includeDone: z.boolean().optional() }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId, includeDone }) => (await adapters.tasks.listTasks(employeeId)).filter((t) => includeDone || t.status !== 'done')));

server.registerTool('get_erp_requests', {
  description: 'List the employee\'s ERP requests (software access, expenses, leave, hardware) with approval status, SLA due date, overdue flag and escalation eligibility.',
  inputSchema: { employeeId }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId }) => adapters.erp.listRequests(employeeId)));

server.registerTool('get_lms_courses', {
  description: 'List assigned LMS training courses with mandatory flag, completion status, deadlines and existing reminders.',
  inputSchema: { employeeId }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId }) => adapters.lms.listCourses(employeeId)));

server.registerTool('get_support_tickets', {
  description: 'List the employee\'s IT helpdesk tickets with status and any related ERP request id.',
  inputSchema: { employeeId }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId }) => adapters.helpdesk.listTickets(employeeId)));

server.registerTool('get_task_dependencies', {
  description: 'Resolve each task dependency against live records in ERP/LMS/Helpdesk/Tasks and report whether it is satisfied.',
  inputSchema: { employeeId, taskId: z.string().optional() }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId, taskId }) => adapters.tasks.getDependencies(employeeId, taskId)));

// ---------------- Write tools (authorization-gated) ----------------
server.registerTool('create_support_ticket', {
  description: 'Create an IT helpdesk ticket, optionally linked to an ERP request (e.g. to chase a stalled access request). Deduplicated: one open ticket per ERP request.',
  inputSchema: { ...authCtx, args: writeToolArgs.create_support_ticket }, annotations: { readOnlyHint: false, idempotentHint: true },
}, wrap(async ({ employeeId, executionId, actionId, args }) => {
  const { idempotencyKey } = await authorizeWrite('create_support_ticket', { employeeId, executionId, actionId }, args);
  return adapters.helpdesk.createTicket(employeeId, args, idempotencyKey);
}));

server.registerTool('send_followup', {
  description: 'Send a follow-up message to the approver of a pending ERP request. Does not change approval status.',
  inputSchema: { ...authCtx, args: writeToolArgs.send_followup }, annotations: { readOnlyHint: false, idempotentHint: true },
}, wrap(async ({ employeeId, executionId, actionId, args }) => {
  const { idempotencyKey } = await authorizeWrite('send_followup', { employeeId, executionId, actionId }, args);
  return adapters.erp.sendFollowUp(employeeId, args.requestId, args.message, idempotencyKey);
}));

server.registerTool('escalate_request', {
  description: 'Escalate an OVERDUE pending ERP request to its escalation contact (policy: only overdue, max once). Cannot approve the request.',
  inputSchema: { ...authCtx, args: writeToolArgs.escalate_request }, annotations: { readOnlyHint: false, idempotentHint: true },
}, wrap(async ({ employeeId, executionId, actionId, args }) => {
  const { idempotencyKey } = await authorizeWrite('escalate_request', { employeeId, executionId, actionId }, args);
  return adapters.erp.escalateRequest(employeeId, args.requestId, args.reason, idempotencyKey);
}));

server.registerTool('schedule_reminder', {
  description: 'Schedule a training reminder for an assigned LMS course before its deadline. One reminder per course per day.',
  inputSchema: { ...authCtx, args: writeToolArgs.schedule_reminder }, annotations: { readOnlyHint: false, idempotentHint: true },
}, wrap(async ({ employeeId, executionId, actionId, args }) => {
  const { idempotencyKey } = await authorizeWrite('schedule_reminder', { employeeId, executionId, actionId }, args);
  return adapters.lms.scheduleReminder(employeeId, args.courseId, new Date(args.scheduledAt), args.channel, args.note ?? '', idempotencyKey);
}));

server.registerTool('add_task_comment', {
  description: 'Add a status comment to a task the employee owns (e.g. record blocker status for stakeholders).',
  inputSchema: { ...authCtx, args: writeToolArgs.add_task_comment }, annotations: { readOnlyHint: false, idempotentHint: true },
}, wrap(async ({ employeeId, executionId, actionId, args }) => {
  const { idempotencyKey } = await authorizeWrite('add_task_comment', { employeeId, executionId, actionId }, args);
  return adapters.tasks.addComment(employeeId, args.taskId, args.text, idempotencyKey);
}));

server.registerTool('update_task_status', {
  description: 'Update status of a task the employee owns. Moving to in_progress/done is refused while dependencies are unsatisfied.',
  inputSchema: { ...authCtx, args: writeToolArgs.update_task_status }, annotations: { readOnlyHint: false, idempotentHint: true },
}, wrap(async ({ employeeId, executionId, actionId, args }) => {
  const { idempotencyKey } = await authorizeWrite('update_task_status', { employeeId, executionId, actionId }, args);
  return adapters.tasks.updateStatus(employeeId, args.taskId, args.status, idempotencyKey);
}));

// ---------------- Verification tools ----------------
server.registerTool('verify_action', {
  description: 'Independently re-read persistent records to verify an executed action produced its expected change.',
  inputSchema: { employeeId, executionId: z.string(), actionId: z.string() }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId, executionId, actionId }) => {
  const plan = await ExecutionPlan.findOne({ id: executionId, userId: employeeId }).lean();
  const action = plan?.actions.find((x: any) => x.actionId === actionId);
  if (!action) throw new AppError('NOT_FOUND', `Action ${actionId} not found in ${executionId}`, 404);
  return verifyActionAgainstDb(employeeId, action as any);
}));

server.registerTool('get_request_status', {
  description: 'Get the live status of one ERP request.', inputSchema: { employeeId, requestId: z.string() }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId, requestId }) => adapters.erp.getRequest(employeeId, requestId)));

server.registerTool('get_ticket_status', {
  description: 'Get the live status of one helpdesk ticket.', inputSchema: { employeeId, ticketId: z.string() }, annotations: { readOnlyHint: true },
}, wrap(async ({ employeeId, ticketId }) => adapters.helpdesk.getTicket(employeeId, ticketId)));


const transport = new StdioServerTransport();
await server.connect(transport);
console.error('[flowos-mcp] server ready on stdio');
connectDb().catch((e) => console.error('[flowos-mcp] db connect failed:', sanitize(e)));
