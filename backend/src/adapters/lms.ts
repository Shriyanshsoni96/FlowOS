import { LmsCourse, Notification } from '../models.js';
import { AppError, track, strip, newId } from './common.js';

export interface LMSAdapter {
  listCourses(userId: string): Promise<any[]>;
  getCourse(userId: string, courseId: string): Promise<any>;
  scheduleReminder(userId: string, courseId: string, scheduledAt: Date, channel: string, note: string, idempotencyKey: string): Promise<any>;
}

export function enrichCourse(c: any, now = new Date()) {
  const hoursUntilDue = c.dueDate ? Math.round((new Date(c.dueDate).getTime() - now.getTime()) / 3600000) : null;
  return { ...c, hoursUntilDue, overdue: c.status !== 'completed' && hoursUntilDue !== null && hoursUntilDue < 0 };
}

async function own(userId: string, courseId: string) {
  const c = await LmsCourse.findOne({ id: courseId }).lean();
  if (!c) throw new AppError('NOT_FOUND', `Course ${courseId} not found`, 404);
  if (c.userId !== userId) throw new AppError('FORBIDDEN', `Course ${courseId} is not assigned to the employee`, 403);
  return c;
}

export const mongoLmsAdapter: LMSAdapter = {
  listCourses: (userId) => track('lms', async () =>
    (await LmsCourse.find({ userId }).sort({ dueDate: 1 }).lean()).map((c) => enrichCourse(strip(c)))),
  getCourse: (userId, courseId) => track('lms', async () => enrichCourse(strip(await own(userId, courseId)))),
  scheduleReminder: (userId, courseId, scheduledAt, channel, note, idempotencyKey) => track('lms', async () => {
    const c = await own(userId, courseId);
    const existing = (c.reminders || []).find((r: any) => r.idempotencyKey === idempotencyKey);
    if (existing) return { duplicate: true, courseId, reminder: existing };
    if (c.status === 'completed') throw new AppError('NOT_ELIGIBLE', `Course ${courseId} is already completed`);
    if (c.dueDate && scheduledAt > new Date(c.dueDate)) throw new AppError('VALIDATION', `Reminder time is after the course deadline`);
    // Business-level dedupe: one reminder per course per calendar day.
    const day = scheduledAt.toISOString().slice(0, 10);
    const sameDay = (c.reminders || []).find((r: any) => r.scheduledAt && new Date(r.scheduledAt).toISOString().slice(0, 10) === day);
    if (sameDay) return { duplicate: true, courseId, reminder: sameDay, note: 'A reminder already exists for this course on that day' };
    const reminder = { scheduledAt, channel, note, idempotencyKey, createdAt: new Date() };
    await LmsCourse.updateOne({ id: courseId }, { $push: { reminders: reminder } });
    const notification = await Notification.create({
      id: newId('NTF'), userId, type: 'training_reminder', status: 'scheduled', scheduledAt,
      message: `Reminder: complete "${c.title}" (due ${new Date(c.dueDate!).toLocaleString('en-US')})`,
      relatedRef: { type: 'lms_course', id: courseId }, idempotencyKey, createdAt: new Date(),
    });
    return { duplicate: false, courseId, reminder, notificationId: notification.id };
  }),
};
