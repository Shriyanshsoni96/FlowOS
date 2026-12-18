import { ErpRequest, SupportTicket, Employee, Task, AuditEvent } from '../models.js';
import { AppError, track, strip, newId } from './common.js';
import { enrichRequest } from './erp.js';

/**
 * IT Support operations (simulated ERP / helpdesk back office).
 * These are human actions by an IT persona, never exposed to the AI or the MCP server.
 * Every change is written together with an audit_events record.
 */
export const FULFILLABLE_TYPES = ['software_access'];
const FULFILLABLE_STATUSES = ['submitted', 'pending_approval', 'approved'];
const OPEN_TICKET = ['open', 'in_progress'];

export interface Actor { id: string; name: string; persona: string; permissions: string[] }

export function requirePermission(actor: Actor, permission: string) {
  if (!actor.permissions.includes(permission)) throw new AppError('FORBIDDEN', `${actor.name} lacks permission ${permission}`, 403);
}

async function audit(actor: Actor, e: { action: string; targetType: string; targetId: string; subjectUserId?: string | null; before?: any; after?: any; note?: string }) {
  const doc = await AuditEvent.create({ id: newId('AUD'), actorId: actor.id, actorName: actor.name, persona: actor.persona, at: new Date(), ...e });
  return strip(doc.toObject());
}

const dependentTasks = async (requestId: string) =>
  (await Task.find({ 'dependencies.type': 'erp_request', 'dependencies.refId': requestId }).select('id title status priority dueDate userId').lean()).map(strip);

export const itSupport = {
  /** Tickets in the IT queue, with requester, the related ERP request and the tasks that depend on it. */
  queue: (actor: Actor) => track('helpdesk', async () => {
    requirePermission(actor, 'it:tickets:read');
    const tickets = await SupportTicket.find({}).sort({ createdAt: -1 }).limit(100).lean();
    const userIds = [...new Set(tickets.map((t) => t.userId))];
    const people = new Map((await Employee.find({ id: { $in: userIds } } as any).select('id name role department').lean()).map((e) => [e.id, strip(e)]));
    return Promise.all(tickets.map(async (t) => {
      const req = t.relatedRequestId ? await ErpRequest.findOne({ id: t.relatedRequestId }).lean() : null;
      return { ...strip(t), requester: people.get(t.userId!) ?? null, relatedRequest: req ? enrichRequest(strip(req)) : null, dependentTasks: req ? await dependentTasks(req.id) : [] };
    }));
  }),

  /** Software access requests visible to IT, with eligibility for fulfilment. */
  requests: (actor: Actor) => track('erp', async () => {
    requirePermission(actor, 'it:requests:read');
    const rows = await ErpRequest.find({ requestType: { $in: FULFILLABLE_TYPES } } as any).sort({ requestedAt: -1 }).limit(100).lean();
    const people = new Map((await Employee.find({ id: { $in: rows.map((r) => r.userId) } } as any).select('id name role').lean()).map((e) => [e.id, strip(e)]));
    return Promise.all(rows.map(async (r) => ({
      ...enrichRequest(strip(r)), requester: people.get(r.userId!) ?? null, dependentTasks: await dependentTasks(r.id),
      eligibleForFulfilment: FULFILLABLE_STATUSES.includes(r.status!) && r.userId !== actor.id,
    })));
  }),

  fulfilRequest: (actor: Actor, requestId: string, note: string) => track('erp', async () => {
    requirePermission(actor, 'it:access:fulfil');
    const r = await ErpRequest.findOne({ id: requestId }).lean();
    if (!r) throw new AppError('NOT_FOUND', `ERP request ${requestId} not found`, 404);
    if (!FULFILLABLE_TYPES.includes(r.requestType!)) throw new AppError('NOT_ELIGIBLE', `${requestId} is a ${r.requestType} request; IT Support can only fulfil software access requests`, 409);
    if (r.userId === actor.id) throw new AppError('FORBIDDEN', 'Segregation of duties: you cannot fulfil your own request', 403);
    if (!FULFILLABLE_STATUSES.includes(r.status!)) throw new AppError('NOT_ELIGIBLE', `${requestId} is ${r.status}; only pending or approved requests can be fulfilled`, 409);
    const at = new Date();
    const fulfilment = { by: actor.id, byName: actor.name, note, at };
    // Conditional update: a concurrent fulfil (or status change) cannot be applied twice.
    const updated = await ErpRequest.findOneAndUpdate({ id: requestId, status: r.status }, { $set: { status: 'fulfilled', fulfilment, updatedAt: at } }, { returnDocument: 'after' }).lean();
    if (!updated) throw new AppError('CONFLICT', `${requestId} changed while it was being fulfilled; reload and try again`, 409);
    const auditEvent = await audit(actor, { action: 'erp.request.fulfilled', targetType: 'erp_request', targetId: requestId, subjectUserId: r.userId, before: { status: r.status }, after: { status: 'fulfilled' }, note });
    return { request: enrichRequest(strip(updated)), audit: auditEvent };
  }),

  resolveTicket: (actor: Actor, ticketId: string, note: string) => track('helpdesk', async () => {
    requirePermission(actor, 'it:tickets:resolve');
    const t = await SupportTicket.findOne({ id: ticketId }).lean();
    if (!t) throw new AppError('NOT_FOUND', `Ticket ${ticketId} not found`, 404);
    if (!OPEN_TICKET.includes(t.status!)) throw new AppError('NOT_ELIGIBLE', `Ticket ${ticketId} is already ${t.status}`, 409);
    const at = new Date();
    const resolution = { by: actor.id, byName: actor.name, note, at };
    const updated = await SupportTicket.findOneAndUpdate({ id: ticketId, status: t.status },
      { $set: { status: 'resolved', resolution, updatedAt: at }, $push: { followUps: { author: actor.name, text: `Resolved: ${note}`, at } } }, { returnDocument: 'after' }).lean();
    if (!updated) throw new AppError('CONFLICT', `Ticket ${ticketId} changed while it was being resolved; reload and try again`, 409);
    const auditEvent = await audit(actor, { action: 'helpdesk.ticket.resolved', targetType: 'support_ticket', targetId: ticketId, subjectUserId: t.userId, before: { status: t.status }, after: { status: 'resolved' }, note });
    return { ticket: strip(updated), audit: auditEvent };
  }),

  auditLog: async (actor: Actor) => {
    requirePermission(actor, 'it:tickets:read');
    return (await AuditEvent.find({}).sort({ at: -1 }).limit(30).lean()).map(strip);
  },
};
