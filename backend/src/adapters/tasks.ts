import { Task, ErpRequest, LmsCourse, SupportTicket } from '../models.js';
import { AppError, track, strip } from './common.js';

export interface TaskManagementAdapter {
  listTasks(userId: string): Promise<any[]>;
  getTask(userId: string, taskId: string): Promise<any>;
  getDependencies(userId: string, taskId?: string): Promise<any[]>;
  addComment(userId: string, taskId: string, text: string, idempotencyKey: string): Promise<any>;
  updateStatus(userId: string, taskId: string, status: string, idempotencyKey: string): Promise<any>;
}

/** Deterministic dependency resolution against live records. */
export async function resolveDependency(dep: { type: string; refId: string; description?: string }) {
  let status = 'unknown', satisfied = false, title = dep.description || dep.refId;
  if (dep.type === 'erp_request') {
    const r = await ErpRequest.findOne({ id: dep.refId }).lean();
    if (r) { status = r.status!; title = r.title!; satisfied = r.status === 'fulfilled'; }
  } else if (dep.type === 'task') {
    const t = await Task.findOne({ id: dep.refId }).lean();
    if (t) { status = t.status!; title = t.title!; satisfied = t.status === 'done'; }
  } else if (dep.type === 'lms_course') {
    const c = await LmsCourse.findOne({ id: dep.refId }).lean();
    if (c) { status = c.status!; title = c.title!; satisfied = c.status === 'completed'; }
  } else if (dep.type === 'support_ticket') {
    const s = await SupportTicket.findOne({ id: dep.refId }).lean();
    if (s) { status = s.status!; title = s.title!; satisfied = ['resolved', 'closed'].includes(s.status!); }
  }
  return { ...dep, title, status, satisfied };
}

async function own(userId: string, taskId: string) {
  const t = await Task.findOne({ id: taskId }).lean();
  if (!t) throw new AppError('NOT_FOUND', `Task ${taskId} not found`, 404);
  if (t.userId !== userId) throw new AppError('FORBIDDEN', `Task ${taskId} is not assigned to the employee`, 403);
  return t;
}

export const mongoTaskAdapter: TaskManagementAdapter = {
  listTasks: (userId) => track('tasks', async () => (await Task.find({ userId }).sort({ dueDate: 1 }).lean()).map(strip)),
  getTask: (userId, taskId) => track('tasks', async () => strip(await own(userId, taskId))),
  getDependencies: (userId, taskId) => track('tasks', async () => {
    const tasks = taskId ? [await own(userId, taskId)] : await Task.find({ userId, 'dependencies.0': { $exists: true } }).lean();
    const out = [];
    for (const t of tasks) {
      const deps = await Promise.all((t.dependencies || []).map((d: any) => resolveDependency(d)));
      out.push({ taskId: t.id, taskTitle: t.title, taskStatus: t.status, dueDate: t.dueDate, dependencies: deps, allSatisfied: deps.every((d) => d.satisfied) });
    }
    return out;
  }),
  addComment: (userId, taskId, text, idempotencyKey) => track('tasks', async () => {
    const t = await own(userId, taskId);
    const existing = (t.comments || []).find((c: any) => c.idempotencyKey === idempotencyKey);
    if (existing) return { duplicate: true, taskId, comment: existing };
    const comment = { author: 'FlowOS (on behalf of employee)', text, at: new Date(), idempotencyKey };
    await Task.updateOne({ id: taskId }, { $push: { comments: comment }, $set: { updatedAt: new Date() } });
    return { duplicate: false, taskId, comment };
  }),
  updateStatus: (userId, taskId, status, idempotencyKey) => track('tasks', async () => {
    const t = await own(userId, taskId);
    if (t.status === status) return { duplicate: true, taskId, status };
    if (['in_progress', 'done'].includes(status)) {
      const deps = await Promise.all((t.dependencies || []).map((d: any) => resolveDependency(d)));
      const unmet = deps.filter((d) => !d.satisfied);
      if (unmet.length) throw new AppError('NOT_ELIGIBLE', `Task ${taskId} cannot move to ${status}: unresolved dependencies ${unmet.map((d) => d.refId).join(', ')}`);
    }
    await Task.updateOne({ id: taskId }, { $set: { status, updatedAt: new Date() } });
    return { duplicate: false, taskId, previousStatus: t.status, status, idempotencyKey };
  }),
};
