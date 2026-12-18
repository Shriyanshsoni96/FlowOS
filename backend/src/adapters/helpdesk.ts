import { SupportTicket, ErpRequest } from '../models.js';
import { AppError, track, strip, newId } from './common.js';

export interface HelpdeskAdapter {
  listTickets(userId: string): Promise<any[]>;
  getTicket(userId: string, ticketId: string): Promise<any>;
  createTicket(userId: string, input: { title: string; description: string; priority: string; category: string; relatedRequestId?: string }, idempotencyKey: string): Promise<any>;
  addFollowUp(userId: string, ticketId: string, text: string, idempotencyKey: string): Promise<any>;
}

const OPEN = ['open', 'in_progress'];

async function own(userId: string, ticketId: string) {
  const t = await SupportTicket.findOne({ id: ticketId }).lean();
  if (!t) throw new AppError('NOT_FOUND', `Ticket ${ticketId} not found`, 404);
  if (t.userId !== userId) throw new AppError('FORBIDDEN', `Ticket ${ticketId} does not belong to the employee`, 403);
  return t;
}

export const mongoHelpdeskAdapter: HelpdeskAdapter = {
  listTickets: (userId) => track('helpdesk', async () => (await SupportTicket.find({ userId }).sort({ createdAt: -1 }).lean()).map(strip)),
  getTicket: (userId, ticketId) => track('helpdesk', async () => strip(await own(userId, ticketId))),
  createTicket: (userId, input, idempotencyKey) => track('helpdesk', async () => {
    const byKey = await SupportTicket.findOne({ idempotencyKey }).lean();
    if (byKey) return { duplicate: true, ticket: strip(byKey) };
    if (input.relatedRequestId) {
      const req = await ErpRequest.findOne({ id: input.relatedRequestId }).lean();
      if (!req || req.userId !== userId) throw new AppError('FORBIDDEN', `Related request ${input.relatedRequestId} not found for employee`, 403);
      const open = await SupportTicket.findOne({ userId, relatedRequestId: input.relatedRequestId, status: { $in: OPEN } } as any).lean();
      if (open) return { duplicate: true, ticket: strip(open), note: `An open ticket already exists for ${input.relatedRequestId}` };
    }
    const now = new Date();
    const doc: any = await SupportTicket.create({
      id: newId('TKT'), userId, ...input, status: 'open', assignedGroup: input.category === 'access' ? 'IT Access Management' : 'IT Service Desk',
      createdAt: now, updatedAt: now, followUps: [], idempotencyKey, createdBy: 'FlowOS on behalf of employee',
    } as any);
    return { duplicate: false, ticket: strip(doc.toObject()) };
  }),
  addFollowUp: (userId, ticketId, text, idempotencyKey) => track('helpdesk', async () => {
    const t = await own(userId, ticketId);
    const existing = (t.followUps || []).find((f: any) => f.idempotencyKey === idempotencyKey);
    if (existing) return { duplicate: true, ticketId, followUp: existing };
    if (!OPEN.includes(t.status!)) throw new AppError('NOT_ELIGIBLE', `Ticket ${ticketId} is ${t.status}`);
    const followUp = { author: userId, text, at: new Date(), idempotencyKey };
    await SupportTicket.updateOne({ id: ticketId }, { $push: { followUps: followUp }, $set: { updatedAt: new Date() } });
    return { duplicate: false, ticketId, followUp };
  }),
};
