/**
 * Discover → Analyze → Detect → Prioritize → Plan → (await) Authorize.
 */
import type { FunctionDeclaration } from '@google/genai';
import { ExecutionPlan, Blocker } from '../models.js';
import { listMcpTools, callMcpTool } from '../mcp/client.js';
import { READ_TOOLS, WRITE_TOOLS } from '../mcp/toolPolicy.js';
import { retrieveWithFunctionCalling, generatePlan, newAiMeta, type AiMeta } from '../ai/gemini.js';
import { env, sanitize } from '../config.js';
import { analyze, type ContextBundle, type Analysis } from './analysis.js';
import { validatePlan } from './validator.js';
import { logEvent, transition } from './events.js';
import { IdempotencyRecord } from '../models.js';

const TOOL_TO_FIELD: Record<string, keyof ContextBundle> = {
  get_employee_context: 'employee', get_pending_tasks: 'tasks', get_erp_requests: 'erpRequests',
  get_lms_courses: 'courses', get_support_tickets: 'tickets', get_task_dependencies: 'dependencies',
};

export function newExecutionId() {
  return `EXE-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
}

export async function createPlanRecord(userId: string, instruction: string) {
  const id = newExecutionId();
  await ExecutionPlan.create({ id, userId, instruction, status: 'DRAFT', actions: [], createdAt: new Date(), aiModel: env.GEMINI_MODEL, statusHistory: [{ from: null, to: 'DRAFT', at: new Date(), reason: 'Instruction received' }] });
  return id;
}

/** Build Gemini function declarations from tools discovered on the MCP server (identity removed). */
export function toDeclarations(tools: any[]): FunctionDeclaration[] {
  return tools.filter((t) => (READ_TOOLS as readonly string[]).includes(t.name)).map((t) => {
    const schema = JSON.parse(JSON.stringify(t.inputSchema ?? { type: 'object', properties: {} }));
    delete schema.properties?.employeeId; delete schema.$schema;
    schema.required = (schema.required ?? []).filter((r: string) => r !== 'employeeId');
    return { name: t.name, description: t.description, parametersJsonSchema: schema };
  });
}

/** Retrieve the full context through MCP (no AI). Used by monitoring and briefing. */
export async function retrieveContextViaMcp(userId: string): Promise<ContextBundle> {
  const bundle: any = {};
  for (const name of READ_TOOLS) {
    const args: any = { employeeId: userId };
    if (name === 'get_pending_tasks') args.includeDone = true;
    const r = await callMcpTool(name, args);
    if (!r.ok) throw Object.assign(new Error(`${name} failed: ${r.error?.message}`), { code: r.error?.code });
    bundle[TOOL_TO_FIELD[name]] = r.data;
  }
  return bundle as ContextBundle;
}

/** Persist detected blockers; resolve ones whose dependency is now satisfied. Returns the active set. */
export async function syncBlockers(userId: string, analysis: Analysis) {
  const now = new Date();
  const detectedKeys = analysis.blockers.map((b) => b.key);
  for (const b of analysis.blockers) {
    await Blocker.updateOne({ key: b.key }, {
      $set: { userId, affectedTaskIds: b.affectedTaskIds, rootCause: b.rootCause, rootCauseRef: b.rootCauseRef, source: b.source, severity: b.severity, evidence: b.evidence, recommendedActions: b.recommendedActions, updatedAt: now, resolvedAt: null },
      $setOnInsert: { detectedAt: now, mitigations: [], demo: true, status: 'active' },
    }, { upsert: true });
    // Re-opened blockers return to active/mitigation state.
    await Blocker.updateOne({ key: b.key, status: 'resolved' }, { $set: { status: 'active' } });
  }
  await Blocker.updateMany({ userId, status: { $ne: 'resolved' }, key: { $nin: detectedKeys } }, { $set: { status: 'resolved', resolvedAt: now, updatedAt: now } });
  return Blocker.find({ userId, status: { $ne: 'resolved' } }).lean();
}

/** Write AI retries/fallbacks since the last call to the audit timeline (so the UI never hides provider trouble). */
async function logFallbacks(executionId: string, meta: AiMeta, cursor: { f: number; r: number }) {
  const stageOf = (s: string) => (s === 'retrieval' ? 'discover' : s === 'report' ? 'report' : 'plan') as any;
  for (const r of meta.retries.slice(cursor.r)) {
    await logEvent(executionId, { stage: stageOf(r.stage), eventType: 'ai_retry', status: 'warning', message: `${r.model} is overloaded (503); retry ${r.attempt} of ${r.stage} after ${r.delayMs / 1000}s` });
  }
  for (const f of meta.fallbacks.slice(cursor.f)) {
    await logEvent(executionId, { stage: stageOf(f.stage), eventType: 'ai_model_fallback', status: 'warning', message: `${f.from} unavailable (${f.reason.slice(0, 90)}); retried ${f.stage} with fallback model ${f.to}` });
  }
  cursor.r = meta.retries.length; cursor.f = meta.fallbacks.length;
}
export const describeModels = (meta: AiMeta) => [...new Set(meta.models)].join(' + ') || env.GEMINI_MODEL;

export async function runPlanning(executionId: string, userId: string, instruction: string) {
  const meta = newAiMeta();
  const cursor = { f: 0, r: 0 };
  try {
    // DISCOVER — genuine MCP discovery, then Gemini chooses read tools via function calling.
    const tools = await listMcpTools();
    await logEvent(executionId, { stage: 'discover', eventType: 'tools_discovered', status: 'success', message: `Discovered ${tools.length} tools on MCP server (${tools.filter((t) => (READ_TOOLS as readonly string[]).includes(t.name)).length} read, ${tools.filter((t) => (WRITE_TOOLS as readonly string[]).includes(t.name)).length} write)` });
    const bundle: Partial<ContextBundle> = {};
    const toolLog: any[] = [];
    const exec = async (name: string, args: Record<string, unknown>) => {
      if (!(READ_TOOLS as readonly string[]).includes(name)) {
        await logEvent(executionId, { stage: 'discover', eventType: 'tool_blocked', status: 'warning', toolName: name, message: `Blocked AI request for non-read tool ${name} during retrieval` });
        return { error: 'Only read tools are available during retrieval' };
      }
      const r = await callMcpTool(name, { ...args, employeeId: userId }); // identity injected, never model-chosen
      toolLog.push({ tool: name, by: 'gemini', ok: r.ok, at: new Date().toISOString() });
      if (r.ok) bundle[TOOL_TO_FIELD[name]] = r.data;
      await logEvent(executionId, { stage: 'discover', eventType: 'records_fetched', status: r.ok ? 'success' : 'error', toolName: name,
        message: r.ok ? `${name}: ${Array.isArray(r.data) ? `${r.data.length} record(s)` : 'retrieved'} (requested by Gemini)` : `${name} failed: ${r.error?.message}`, error: r.error?.message });
      return r.ok ? r.data : { error: r.error };
    };
    await logEvent(executionId, { stage: 'discover', eventType: 'ai_retrieval_started', status: 'running', message: `Gemini (${env.GEMINI_MODEL}) is selecting enterprise data to retrieve` });
    const retrieval = await retrieveWithFunctionCalling(instruction, toDeclarations(tools), exec, 3, (called) => READ_TOOLS.every((t) => called.has(t)), meta);
    await logFallbacks(executionId, meta, cursor);
    for (const name of READ_TOOLS) {
      const field = TOOL_TO_FIELD[name];
      if (bundle[field] !== undefined) continue;
      const args: any = { employeeId: userId };
      if (name === 'get_pending_tasks') args.includeDone = true;
      const r = await callMcpTool(name, args);
      toolLog.push({ tool: name, by: 'system', ok: r.ok, at: new Date().toISOString() });
      if (!r.ok) {
        await logEvent(executionId, { stage: 'discover', eventType: 'records_fetched', status: 'error', toolName: name, message: `${name} failed: ${r.error?.message}`, error: r.error?.message });
        throw new Error(`Required context unavailable: ${name} failed (${r.error?.message})`);
      }
      bundle[field] = r.data;
      await logEvent(executionId, { stage: 'discover', eventType: 'records_fetched', status: 'success', toolName: name, message: `${name}: ${Array.isArray(r.data) ? `${r.data.length} record(s)` : 'retrieved'} (completed by FlowOS for deterministic analysis)` });
    }
    const ctx = bundle as ContextBundle;
    await logEvent(executionId, { stage: 'discover', eventType: 'context_retrieved', status: 'success', message: `Context retrieved for ${ctx.employee.name} (${ctx.employee.role})${retrieval.intent ? ` — intent: ${retrieval.intent}` : ''}` });

    // ANALYZE / DETECT / PRIORITIZE — deterministic.
    const analysis = analyze(ctx);
    await logEvent(executionId, { stage: 'analyze', eventType: 'dependencies_analyzed', status: 'success', message: `Analyzed ${ctx.dependencies.reduce((n, d) => n + d.dependencies.length, 0)} dependencies across ${ctx.dependencies.length} task(s)` });
    for (const b of analysis.blockers) await logEvent(executionId, { stage: 'detect', eventType: 'blocker_detected', status: 'warning', message: `Blocker (${b.severity}): ${b.rootCause} → blocks ${b.affectedTaskIds.join(', ')}`, result: b });
    for (const r of analysis.risks) await logEvent(executionId, { stage: 'detect', eventType: 'risk_detected', status: 'warning', message: r.message });
    if (!analysis.blockers.length) await logEvent(executionId, { stage: 'detect', eventType: 'no_blockers', status: 'info', message: 'No unresolved dependency blockers detected' });
    await syncBlockers(userId, analysis);
    await logEvent(executionId, { stage: 'prioritize', eventType: 'prioritized', status: 'success', message: `Top priorities: ${analysis.priorities.slice(0, 3).map((p) => `${p.ref} (${p.score})`).join(', ')}` });

    // PLAN — Gemini structured output, then deterministic validation.
    const writeTools = tools.filter((t) => (WRITE_TOOLS as readonly string[]).includes(t.name));
    const catalog = writeTools.map((t) => JSON.stringify({ name: t.name, description: t.description, args: (t.inputSchema as any)?.properties?.args })).join('\n');
    await logEvent(executionId, { stage: 'plan', eventType: 'plan_generating', status: 'running', message: 'Gemini is generating a structured execution plan' });
    const aiPlan = await generatePlan(instruction, JSON.stringify(ctx), JSON.stringify({ blockers: analysis.blockers, risks: analysis.risks, priorities: analysis.priorities.slice(0, 8), erpEligibility: ctx.erpRequests.map((r) => ({ id: r.id, status: r.status, overdue: r.overdue, eligibleForFollowUp: r.eligibleForFollowUp, eligibleForEscalation: r.eligibleForEscalation })) }), catalog, writeTools.map((t) => t.name), meta);
    await logFallbacks(executionId, meta, cursor);
    const { accepted, rejected } = validatePlan(aiPlan.actions ?? [], ctx, tools.map((t) => t.name));
    // Flag actions that an earlier execution already performed (duplicate prevention preview).
    const prior = await IdempotencyRecord.find({ key: { $in: accepted.map((a) => a.idempotencyKey) }, status: 'succeeded' }).lean();
    const priorKeys = new Map(prior.map((p) => [p.key, p.executionId]));
    const actions = accepted.map((a) => ({ ...a, previouslyExecutedIn: priorKeys.get(a.idempotencyKey) ?? null }));
    await logEvent(executionId, { stage: 'plan', eventType: 'plan_generated', status: 'success', message: `Plan generated: ${aiPlan.actions?.length ?? 0} proposed, ${accepted.length} validated, ${rejected.length} rejected by policy` });
    for (const r of rejected) await logEvent(executionId, { stage: 'plan', eventType: 'proposal_rejected', status: 'warning', toolName: r.toolName, message: `Validator rejected ${r.toolName}: ${r.reasons.join('; ')}` });

    const update = {
      intent: aiPlan.intent, aiSummary: aiPlan.situationSummary, analysis: { ...analysis, notAutomatable: aiPlan.notAutomatable ?? [] },
      retrieval: { toolCalls: toolLog, aiIntent: retrieval.intent }, actions, rejectedProposals: rejected,
      aiModel: describeModels(meta), aiFallbacks: meta.fallbacks, aiRetries: meta.retries,
    };
    if (actions.length) {
      await transition(executionId, 'DRAFT', 'AWAITING_AUTHORIZATION', 'Validated plan requires employee authorization', update);
      await logEvent(executionId, { stage: 'authorize', eventType: 'awaiting_authorization', status: 'info', message: `Awaiting employee authorization for ${actions.length} action(s)` });
    } else {
      await transition(executionId, 'DRAFT', 'COMPLETED', 'No automatable actions', { ...update, completedAt: new Date() });
      await logEvent(executionId, { stage: 'report', eventType: 'no_actions', status: 'info', message: 'No eligible automated actions were identified' });
    }
  } catch (e) {
    const msg = sanitize(e);
    await logFallbacks(executionId, meta, cursor).catch(() => {});
    await logEvent(executionId, { stage: 'plan', eventType: 'planning_failed', status: 'error', message: `Planning failed: ${msg}`, error: msg }).catch(() => {});
    await transition(executionId, 'DRAFT', 'FAILED', 'Planning failed', { error: msg, completedAt: new Date(), aiFallbacks: meta.fallbacks }).catch(() => {});
  }
}
