import { SupportTicket, ErpRequest, LmsCourse, Task, Notification } from '../models.js';

type Check = { check: string; passed: boolean; observed?: unknown };

/** Re-read persistent records and confirm the expected change actually exists. */
export async function verifyActionAgainstDb(userId: string, action: { toolName: string; arguments: any; idempotencyKey: string; result?: any }) {
  const checks: Check[] = [];
  const a = action.arguments || {};
  const r = action.result || {};
  switch (action.toolName) {
    case 'create_support_ticket': {
      const id = r.ticket?.id;
      const t = id ? await SupportTicket.findOne({ id }).lean() : null;
      checks.push({ check: 'ticket record exists', passed: !!t, observed: id });
      checks.push({ check: 'ticket owned by employee', passed: t?.userId === userId });
      if (a.relatedRequestId) checks.push({ check: 'linked to ERP request', passed: t?.relatedRequestId === a.relatedRequestId, observed: t?.relatedRequestId });
      checks.push({ check: 'ticket is open', passed: ['open', 'in_progress'].includes(String(t?.status)), observed: t?.status });
      break;
    }
    case 'send_followup': case 'escalate_request': {
      const q = await ErpRequest.findOne({ id: a.requestId }).lean();
      const key = r.duplicate ? (r.followUp?.idempotencyKey ?? r.escalation?.idempotencyKey) : action.idempotencyKey;
      const entry = q?.followUps?.find((f: any) => f.idempotencyKey === key);
      checks.push({ check: 'ERP request exists', passed: !!q });
      checks.push({ check: `${action.toolName === 'send_followup' ? 'follow-up' : 'escalation'} persisted on request`, passed: !!entry, observed: entry?.at });
      if (action.toolName === 'escalate_request') checks.push({ check: 'escalation level recorded', passed: (q?.escalationLevel ?? 0) >= 1, observed: q?.escalationLevel });
      break;
    }
    case 'schedule_reminder': {
      const c = await LmsCourse.findOne({ id: a.courseId }).lean();
      const key = r.reminder?.idempotencyKey ?? action.idempotencyKey;
      const rem = c?.reminders?.find((x: any) => x.idempotencyKey === key);
      checks.push({ check: 'reminder persisted on course', passed: !!rem, observed: rem?.scheduledAt });
      checks.push({ check: 'reminder before deadline', passed: !!rem && !!c?.dueDate && new Date(rem.scheduledAt!) <= new Date(c.dueDate) });
      const n = await Notification.findOne({ idempotencyKey: key }).lean();
      checks.push({ check: 'notification scheduled', passed: !!n || !!r.duplicate, observed: n?.id });
      break;
    }
    case 'add_task_comment': {
      const t = await Task.findOne({ id: a.taskId }).lean();
      const key = r.comment?.idempotencyKey ?? action.idempotencyKey;
      checks.push({ check: 'comment persisted on task', passed: !!t?.comments?.find((c: any) => c.idempotencyKey === key) });
      break;
    }
    case 'update_task_status': {
      const t = await Task.findOne({ id: a.taskId }).lean();
      checks.push({ check: `task status is ${a.status}`, passed: t?.status === a.status, observed: t?.status });
      break;
    }
    default:
      checks.push({ check: 'known tool', passed: false, observed: action.toolName });
  }
  return { verified: checks.length > 0 && checks.every((c) => c.passed), checks, verifiedAt: new Date().toISOString() };
}
