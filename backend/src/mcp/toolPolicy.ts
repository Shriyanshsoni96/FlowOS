import { z } from 'zod';
import crypto from 'node:crypto';

/** Business-argument schemas for write tools. Shared by planner validation and the MCP server. */
export const writeToolArgs = {
  create_support_ticket: z.object({
    title: z.string().min(5).max(160),
    description: z.string().min(10).max(2000),
    priority: z.enum(['critical', 'high', 'medium', 'low']),
    category: z.enum(['access', 'hardware', 'software', 'network', 'other']),
    relatedRequestId: z.string().regex(/^REQ-\w+$/).optional(),
  }).strict(),
  send_followup: z.object({ requestId: z.string().regex(/^REQ-\w+$/), message: z.string().min(10).max(1000) }).strict(),
  escalate_request: z.object({ requestId: z.string().regex(/^REQ-\w+$/), reason: z.string().min(10).max(1000) }).strict(),
  schedule_reminder: z.object({
    courseId: z.string().regex(/^LMS-\w+$/), scheduledAt: z.string().datetime({ offset: true }),
    channel: z.enum(['email', 'in_app']), note: z.string().max(500).optional(),
  }).strict(),
  add_task_comment: z.object({ taskId: z.string().regex(/^TSK-\w+$/), text: z.string().min(5).max(1000) }).strict(),
  update_task_status: z.object({ taskId: z.string().regex(/^TSK-\w+$/), status: z.enum(['todo', 'in_progress', 'blocked', 'done']) }).strict(),
} as const;

export type WriteToolName = keyof typeof writeToolArgs;
export const WRITE_TOOLS = Object.keys(writeToolArgs) as WriteToolName[];
export const READ_TOOLS = ['get_employee_context', 'get_pending_tasks', 'get_erp_requests', 'get_lms_courses', 'get_support_tickets', 'get_task_dependencies'] as const;
export const VERIFY_TOOLS = ['verify_action', 'get_request_status', 'get_ticket_status'] as const;

/** Permission each write tool requires from the employee record. */
export const TOOL_PERMISSION: Record<WriteToolName, string> = {
  create_support_ticket: 'helpdesk:create', send_followup: 'erp:followup', escalate_request: 'erp:escalate',
  schedule_reminder: 'lms:reminder', add_task_comment: 'tasks:comment', update_task_status: 'tasks:update_own',
};

export const TOOL_SYSTEM: Record<WriteToolName, 'erp' | 'lms' | 'helpdesk' | 'tasks'> = {
  create_support_ticket: 'helpdesk', send_followup: 'erp', escalate_request: 'erp',
  schedule_reminder: 'lms', add_task_comment: 'tasks', update_task_status: 'tasks',
};

/**
 * Deterministic idempotency key built from business identity (not LLM wording),
 * so the same operation proposed in a later execution is recognised as a duplicate.
 */
export function idempotencyKeyFor(userId: string, tool: WriteToolName, args: any): string {
  const day = (iso?: string) => (iso ? new Date(iso) : new Date()).toISOString().slice(0, 10);
  const identity: Record<WriteToolName, () => string> = {
    create_support_ticket: () => args.relatedRequestId ? `req:${args.relatedRequestId}` : `title:${String(args.title).toLowerCase().trim()}`,
    send_followup: () => `req:${args.requestId}:${day()}`,
    escalate_request: () => `req:${args.requestId}`,
    schedule_reminder: () => `course:${args.courseId}:${day(args.scheduledAt)}`,
    add_task_comment: () => `task:${args.taskId}:${day()}`,
    update_task_status: () => `task:${args.taskId}:${args.status}`,
  };
  return crypto.createHash('sha256').update(`${userId}|${tool}|${identity[tool]()}`).digest('hex').slice(0, 32);
}
