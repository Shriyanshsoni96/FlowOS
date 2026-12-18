import { getPersona } from './persona';

export class ApiError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers: { 'Content-Type': 'application/json', 'X-FlowOS-Persona': getPersona(), ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the FlowOS API. Is the backend running on port 5000?');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? `Request failed (${res.status})`);
  return body as T;
}

export const api = {
  get: <T,>(p: string) => request<T>(p),
  post: <T,>(p: string, body?: unknown) => request<T>(p, { method: 'POST', body: JSON.stringify(body ?? {}) }),
};

export type PlanStatus = 'DRAFT' | 'AWAITING_AUTHORIZATION' | 'AUTHORIZED' | 'REJECTED' | 'EXECUTING' | 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED' | 'VERIFIED' | 'AWAITING_EXTERNAL_RESOLUTION';

export interface PlanAction {
  actionId: string; toolName: string; description: string; arguments: Record<string, unknown>; reason: string; expectedOutcome: string; priority: number;
  requiresAuthorization: boolean; authorizationStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'NOT_REQUIRED';
  executionStatus: 'PENDING' | 'SKIPPED' | 'EXECUTING' | 'SUCCEEDED' | 'FAILED' | 'DUPLICATE_PREVENTED';
  verificationStatus: 'PENDING' | 'VERIFIED' | 'FAILED' | 'NOT_APPLICABLE';
  idempotencyKey: string; previouslyExecutedIn?: string | null; result?: any; verification?: { verified: boolean; checks: { check: string; passed: boolean; observed?: unknown }[] }; error?: string | null;
}

export interface Execution {
  id: string; instruction: string; status: PlanStatus; intent?: string; aiSummary?: string; aiModel?: string; analysis?: any; retrieval?: any;
  actions: PlanAction[]; rejectedProposals?: { toolName: string; description: string; arguments: unknown; reasons: string[] }[];
  statusHistory?: { from: string | null; to: string; at: string; reason: string }[]; report?: any; unresolvedDependencies?: { key: string; affectedTaskIds: string[]; rootCause: string; status: string }[];
  createdAt: string; authorizedAt?: string; startedAt?: string; completedAt?: string; error?: string;
}

export interface ExecEvent { executionId: string; seq: number; stage: string; eventType: string; status: 'info' | 'running' | 'success' | 'warning' | 'error'; message: string; actionId?: string; toolName?: string; error?: string; verification?: any; result?: any; timestamp: string }

export const TERMINAL: PlanStatus[] = ['REJECTED', 'FAILED', 'VERIFIED', 'AWAITING_EXTERNAL_RESOLUTION', 'COMPLETED', 'PARTIALLY_COMPLETED'];
export const BUSY: PlanStatus[] = ['DRAFT', 'EXECUTING', 'AUTHORIZED'];
