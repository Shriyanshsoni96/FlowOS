import { IntegrationState } from '../models.js';

export type SystemName = 'erp' | 'lms' | 'helpdesk' | 'tasks';

export class AppError extends Error {
  constructor(public code: 'NOT_FOUND' | 'FORBIDDEN' | 'NOT_ELIGIBLE' | 'UNAVAILABLE' | 'VALIDATION' | 'CONFLICT', message: string, public httpStatus = 400) {
    super(message);
  }
}

/** Wrap every adapter call: enforces simulated-outage switch and records real integration health. */
export async function track<T>(system: SystemName, fn: () => Promise<T>): Promise<T> {
  const state = await IntegrationState.findOne({ system }).lean();
  if (state?.simulateOutage) {
    const msg = `${system.toUpperCase()} service unavailable (simulated outage enabled on Integrations page)`;
    await IntegrationState.updateOne({ system }, { $set: { lastErrorAt: new Date(), lastError: msg }, $inc: { requestCount: 1 } }, { upsert: true });
    throw new AppError('UNAVAILABLE', msg, 503);
  }
  try {
    const out = await fn();
    await IntegrationState.updateOne({ system }, { $set: { lastSuccessAt: new Date() }, $inc: { requestCount: 1 } }, { upsert: true });
    return out;
  } catch (e) {
    if (!(e instanceof AppError) || e.code === 'UNAVAILABLE') {
      await IntegrationState.updateOne({ system }, { $set: { lastErrorAt: new Date(), lastError: String((e as Error).message).slice(0, 300) }, $inc: { requestCount: 1 } }, { upsert: true });
    }
    throw e;
  }
}

export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36).toUpperCase().slice(-5)}${Math.floor(Math.random() * 36 ** 2).toString(36).toUpperCase().padStart(2, '0')}`;

export function strip<T extends Record<string, any>>(doc: T | null): T | null {
  if (!doc) return doc;
  const { _id, demo, ...rest } = doc as any;
  return rest;
}
