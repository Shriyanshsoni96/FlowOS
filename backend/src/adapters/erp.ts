import { ErpRequest } from '../models.js';
import { AppError, track, strip } from './common.js';

export interface ERPAdapter {
  listRequests(userId: string): Promise<any[]>;
  getRequest(userId: string, requestId: string): Promise<any>;
  sendFollowUp(userId: string, requestId: string, message: string, idempotencyKey: string): Promise<any>;
  escalateRequest(userId: string, requestId: string, reason: string, idempotencyKey: string): Promise<any>;
}

const PENDING = ['submitted', 'pending_approval'];

export function enrichRequest(r: any, now = new Date()) {
  const overdue = PENDING.includes(r.status) && r.dueDate && new Date(r.dueDate) < now;
  const daysOverdue = overdue ? Math.ceil((now.getTime() - new Date(r.dueDate).getTime()) / 86400000) : 0;
  return {
    ...r, overdue, daysOverdue,
    eligibleForFollowUp: PENDING.includes(r.status),
    eligibleForEscalation: Boolean(overdue && (r.escalationLevel ?? 0) < 1),
  };
}

async function own(userId: string, requestId: string) {
  const r = await ErpRequest.findOne({ id: requestId }).lean();
  if (!r) throw new AppError('NOT_FOUND', `ERP request ${requestId} not found`, 404);
  if (r.userId !== userId) throw new AppError('FORBIDDEN', `ERP request ${requestId} does not belong to the employee`, 403);
  return r;
}

export const mongoErpAdapter: ERPAdapter = {
  listRequests: (userId) => track('erp', async () =>
    (await ErpRequest.find({ userId }).sort({ requestedAt: -1 }).lean()).map((r) => enrichRequest(strip(r)))),
  getRequest: (userId, requestId) => track('erp', async () => enrichRequest(strip(await own(userId, requestId)))),
  sendFollowUp: (userId, requestId, message, idempotencyKey) => track('erp', async () => {
    const r = enrichRequest(await own(userId, requestId));
    const existing = (r.followUps || []).find((f: any) => f.idempotencyKey === idempotencyKey);
    if (existing) return { duplicate: true, requestId, followUp: existing };
    if (!r.eligibleForFollowUp) throw new AppError('NOT_ELIGIBLE', `Request ${requestId} is ${r.status}; follow-ups only allowed on pending requests`);
    const followUp = { kind: 'followup', message, at: new Date(), by: userId, idempotencyKey };
    await ErpRequest.updateOne({ id: requestId }, { $push: { followUps: followUp }, $set: { updatedAt: new Date() } });
    return { duplicate: false, requestId, followUp, notifiedApprover: r.approver };
  }),
  escalateRequest: (userId, requestId, reason, idempotencyKey) => track('erp', async () => {
    const r = enrichRequest(await own(userId, requestId));
    const existing = (r.followUps || []).find((f: any) => f.idempotencyKey === idempotencyKey);
    if (existing) return { duplicate: true, requestId, escalation: existing };
    if (!r.eligibleForEscalation) {
      throw new AppError('NOT_ELIGIBLE', r.escalationLevel >= 1
        ? `Request ${requestId} has already been escalated`
        : `Request ${requestId} is not overdue (status ${r.status}); escalation is not permitted by policy`);
    }
    const escalation = { kind: 'escalation', message: reason, at: new Date(), by: userId, escalatedTo: r.escalationContact, idempotencyKey };
    // Note: escalation never changes approval status — the employee cannot approve their own request.
    await ErpRequest.updateOne({ id: requestId, escalationLevel: { $lt: 1 } }, { $push: { followUps: escalation }, $set: { escalationLevel: 1, updatedAt: new Date() } });
    return { duplicate: false, requestId, escalation, escalatedTo: r.escalationContact, approvalStatusUnchanged: r.status };
  }),
};
