import { ExecutionLog, ExecutionPlan } from '../models.js';
import { assertTransition, type PlanState } from './stateMachine.js';

const seqs = new Map<string, number>();

export interface EventInput {
  stage: 'discover' | 'analyze' | 'detect' | 'prioritize' | 'plan' | 'authorize' | 'execute' | 'verify' | 'report' | 'monitor';
  eventType: string; status: 'info' | 'running' | 'success' | 'warning' | 'error'; message: string;
  actionId?: string; toolName?: string; result?: unknown; verification?: unknown; error?: string;
}

/** Persist a real backend event; the UI timeline renders exactly these records. */
export async function logEvent(executionId: string, e: EventInput) {
  if (!seqs.has(executionId)) seqs.set(executionId, await ExecutionLog.countDocuments({ executionId }));
  const seq = seqs.get(executionId)! + 1;
  seqs.set(executionId, seq);
  await ExecutionLog.create({ executionId, seq, timestamp: new Date(), ...e });
}

/** Atomic, validated state transition (compare-and-set on the current state). */
export async function transition(executionId: string, from: PlanState, to: PlanState, reason: string, extra: Record<string, unknown> = {}) {
  assertTransition(from, to);
  const res = await ExecutionPlan.findOneAndUpdate(
    { id: executionId, status: from },
    { $set: { status: to, ...extra }, $push: { statusHistory: { from, to, at: new Date(), reason } } },
    { new: true },
  ).lean();
  if (!res) throw Object.assign(new Error(`Execution ${executionId} is no longer ${from}`), { httpStatus: 409, code: 'STATE_CONFLICT' });
  return res;
}
