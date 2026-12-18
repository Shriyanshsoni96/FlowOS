export const PLAN_STATES = ['DRAFT', 'AWAITING_AUTHORIZATION', 'AUTHORIZED', 'REJECTED', 'EXECUTING', 'COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'VERIFIED', 'AWAITING_EXTERNAL_RESOLUTION'] as const;
export type PlanState = typeof PLAN_STATES[number];

const TRANSITIONS: Record<PlanState, PlanState[]> = {
  DRAFT: ['AWAITING_AUTHORIZATION', 'COMPLETED', 'FAILED'],
  AWAITING_AUTHORIZATION: ['AUTHORIZED', 'REJECTED'],
  AUTHORIZED: ['EXECUTING'],
  REJECTED: [],
  EXECUTING: ['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED'],
  COMPLETED: ['VERIFIED', 'AWAITING_EXTERNAL_RESOLUTION'],
  PARTIALLY_COMPLETED: ['AWAITING_EXTERNAL_RESOLUTION'],
  FAILED: [],
  VERIFIED: [],
  AWAITING_EXTERNAL_RESOLUTION: ['VERIFIED', 'PARTIALLY_COMPLETED'],
};

export function canTransition(from: PlanState, to: PlanState) { return TRANSITIONS[from]?.includes(to) ?? false; }
export function assertTransition(from: PlanState, to: PlanState) {
  if (!canTransition(from, to)) throw Object.assign(new Error(`Invalid plan state transition ${from} → ${to}`), { httpStatus: 409, code: 'INVALID_STATE' });
}
