/**
 * Authorize -> Execute -> Verify -> Report -> Monitor.
 */
import { ExecutionPlan, IdempotencyRecord, Blocker, AuditEvent } from '../models.js';
import { callMcpTool } from '../mcp/client.js';
import { generateReport, newAiMeta } from '../ai/gemini.js';
import { sanitize } from '../config.js';
import { analyze } from './analysis.js';
import { logEvent, transition } from './events.js';
import { retrieveContextViaMcp, syncBlockers } from './orchestrator.js';
import { AppError, newId } from '../adapters/common.js';
import { adapters } from '../adapters/index.js';

export async function authorizePlan(executionId: string, userId: string, decisions: { actionId: string; decision: 'APPROVED' | 'REJECTED' }[]) {
  const plan = await ExecutionPlan.findOne({ id: executionId }).lean();
  if (!plan) throw new AppError('NOT_FOUND', `Execution ${executionId} not found`, 404);
  if (plan.userId !== userId) throw new AppError('FORBIDDEN', 'Execution belongs to another employee', 403);
  if (plan.status !== 'AWAITING_AUTHORIZATION') throw new AppError('CONFLICT', `Execution is ${plan.status}; authorization is only accepted while AWAITING_AUTHORIZATION`, 409);
  const byId = new Map(decisions.map((d) => [d.actionId, d.decision]));
  for (const id of byId.keys()) if (!plan.actions.some((a: any) => a.actionId === id)) throw new AppError('VALIDATION', `Unknown action ${id}`, 400);
  const missing = plan.actions.filter((a: any) => a.requiresAuthorization && !byId.has(a.actionId));
  if (missing.length) throw new AppError('VALIDATION', `A decision is required for every action (missing: ${missing.map((a: any) => a.actionId).join(', ')})`, 400);
  const actions = plan.actions.map((a: any) => ({ ...a, authorizationStatus: byId.get(a.actionId) }));
  const approved = actions.filter((a: any) => a.authorizationStatus === 'APPROVED').length;
  // Transition first (compare-and-set): a concurrent duplicate authorization fails here with 409
  // before anything is written to the audit log.
  const res = approved === 0
    ? await transition(executionId, 'AWAITING_AUTHORIZATION', 'REJECTED', 'Employee rejected all actions', {
      actions: actions.map((a: any) => ({ ...a, executionStatus: 'SKIPPED', verificationStatus: 'NOT_APPLICABLE' })), authorizedAt: new Date(), completedAt: new Date(),
    })
    : await transition(executionId, 'AWAITING_AUTHORIZATION', 'AUTHORIZED', `${approved}/${actions.length} action(s) approved`, { actions, authorizedAt: new Date() });
  for (const a of actions) {
    await logEvent(executionId, {
      stage: 'authorize', eventType: a.authorizationStatus === 'APPROVED' ? 'action_approved' : 'action_rejected',
      status: a.authorizationStatus === 'APPROVED' ? 'success' : 'warning', actionId: a.actionId, toolName: a.toolName,
      message: `${a.actionId} ${a.toolName} ${a.authorizationStatus === 'APPROVED' ? 'approved' : 'rejected'} by employee`,
    });
  }
  if (approved === 0) await logEvent(executionId, { stage: 'authorize', eventType: 'plan_rejected', status: 'warning', message: 'All actions rejected — nothing will be executed' });
  return res;
}

/** On startup, close plans orphaned by a server restart so they never block new commands. */
export async function recoverInterruptedExecutions() {
  const orphans = await ExecutionPlan.find({ status: { $in: ['DRAFT', 'EXECUTING'] } }).select('id status').lean();
  for (const p of orphans) {
    try {
      await transition(p.id, p.status as any, 'FAILED', 'Interrupted by server restart', { error: 'Interrupted by server restart before completion', completedAt: new Date() });
      await logEvent(p.id, { stage: p.status === 'DRAFT' ? 'plan' : 'execute', eventType: 'interrupted', status: 'error', message: 'Interrupted by a server restart; marked FAILED. Re-run the command — completed writes are protected by idempotency keys.' });
    } catch { /* state changed concurrently */ }
  }
  return orphans.length;
}

const STALE_LOCK_MS = 2 * 60_000;

async function setAction(executionId: string, actionId: string, patch: Record<string, unknown>) {
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) set[`actions.$.${k}`] = v;
  await ExecutionPlan.updateOne({ id: executionId, 'actions.actionId': actionId }, { $set: set });
}

/** Atomically move AUTHORIZED -> EXECUTING; a second call gets 409, preventing double execution. */
export async function startExecution(executionId: string, userId: string) {
  const plan = await ExecutionPlan.findOne({ id: executionId }).lean();
  if (!plan) throw new AppError('NOT_FOUND', `Execution ${executionId} not found`, 404);
  if (plan.userId !== userId) throw new AppError('FORBIDDEN', 'Execution belongs to another employee', 403);
  if (plan.status !== 'AUTHORIZED') throw new AppError('CONFLICT', `Execution is ${plan.status}; only AUTHORIZED plans can be executed`, 409);
  await transition(executionId, 'AUTHORIZED', 'EXECUTING', 'Execution started', { startedAt: new Date() });
  return plan;
}

export async function runExecution(executionId: string, userId: string) {
  const plan = (await ExecutionPlan.findOne({ id: executionId }).lean())!;
  const outcomes: any[] = [];
  for (const action of [...plan.actions].sort((a: any, b: any) => a.priority - b.priority) as any[]) {
    if (action.authorizationStatus !== 'APPROVED') {
      await setAction(executionId, action.actionId, { executionStatus: 'SKIPPED', verificationStatus: 'NOT_APPLICABLE' });
      await logEvent(executionId, { stage: 'execute', eventType: 'action_skipped', status: 'info', actionId: action.actionId, toolName: action.toolName, message: `${action.actionId} ${action.toolName} not executed (rejected by employee)` });
      outcomes.push({ actionId: action.actionId, tool: action.toolName, status: 'SKIPPED', reason: 'rejected by employee' });
      continue;
    }
    await setAction(executionId, action.actionId, { executionStatus: 'EXECUTING', startedAt: new Date() });
    await logEvent(executionId, { stage: 'execute', eventType: 'tool_executing', status: 'running', actionId: action.actionId, toolName: action.toolName, message: `Executing ${action.toolName} via MCP — ${action.description}` });

    // Idempotency reservation (unique index). Prior success => duplicate prevented, no second write.
    let prior: any = null;
    try {
      await IdempotencyRecord.create({ key: action.idempotencyKey, executionId, actionId: action.actionId, toolName: action.toolName, status: 'in_progress', createdAt: new Date(), updatedAt: new Date() });
    } catch (e: any) {
      if (e?.code !== 11000) throw e;
      prior = await IdempotencyRecord.findOne({ key: action.idempotencyKey }).lean();
      const staleLock = prior?.status === 'in_progress' && Date.now() - new Date(prior.updatedAt ?? prior.createdAt ?? 0).getTime() > STALE_LOCK_MS;
      if (prior?.status === 'failed' || staleLock) {
        // Safe retry: a failed attempt wrote nothing; a stale lock comes from an interrupted run, and every
        // adapter also dedupes on the idempotency key, so re-invoking cannot create a second record.
        const took = await IdempotencyRecord.updateOne({ key: action.idempotencyKey, status: prior!.status, updatedAt: prior!.updatedAt }, { $set: { executionId, actionId: action.actionId, status: 'in_progress', updatedAt: new Date() } });
        if (took.modifiedCount === 1) prior = null;
      }
    }

    let status: string, result: any = null, error: string | undefined;
    if (prior) {
      status = 'DUPLICATE_PREVENTED';
      result = { duplicate: true, priorExecutionId: prior.executionId, ...(prior.result ?? {}) };
      await logEvent(executionId, { stage: 'execute', eventType: 'duplicate_prevented', status: 'warning', actionId: action.actionId, toolName: action.toolName, message: `Duplicate prevented: identical ${action.toolName} already ${prior.status === 'succeeded' ? 'completed' : 'in progress'} in ${prior.executionId}`, result });
    } else {
      const r = await callMcpTool(action.toolName, { employeeId: userId, executionId, actionId: action.actionId, args: action.arguments });
      if (r.ok) {
        result = r.data;
        status = r.data?.duplicate ? 'DUPLICATE_PREVENTED' : 'SUCCEEDED';
        await IdempotencyRecord.updateOne({ key: action.idempotencyKey }, { $set: { status: 'succeeded', result, updatedAt: new Date() } });
        await logEvent(executionId, {
          stage: 'execute', eventType: status === 'SUCCEEDED' ? 'action_completed' : 'duplicate_prevented', status: status === 'SUCCEEDED' ? 'success' : 'warning',
          actionId: action.actionId, toolName: action.toolName, result,
          message: status === 'SUCCEEDED'
            ? `${action.toolName} completed${result?.ticket?.id ? ` — created ${result.ticket.id}` : result?.notificationId ? ` — notification ${result.notificationId}` : ''}`
            : `${action.toolName}: existing record found, no duplicate created${result?.note ? ` (${result.note})` : ''}`,
        });
      } else {
        status = 'FAILED'; error = `${r.error?.code}: ${r.error?.message}`;
        await IdempotencyRecord.updateOne({ key: action.idempotencyKey }, { $set: { status: 'failed', result: { error }, updatedAt: new Date() } });
        await logEvent(executionId, { stage: 'execute', eventType: 'action_failed', status: 'error', actionId: action.actionId, toolName: action.toolName, message: `${action.toolName} failed — ${r.error?.message}`, error });
      }
    }
    await setAction(executionId, action.actionId, { executionStatus: status, result, error: error ?? null, completedAt: new Date() });

    // VERIFY — independent re-read via MCP verification tool.
    let verification: any = null, verificationStatus = 'NOT_APPLICABLE';
    if (status === 'FAILED') await setAction(executionId, action.actionId, { verificationStatus: 'NOT_APPLICABLE' });
    else {
      const v = await callMcpTool('verify_action', { employeeId: userId, executionId, actionId: action.actionId });
      verification = v.ok ? v.data : { verified: false, error: v.error?.message };
      verificationStatus = verification.verified ? 'VERIFIED' : 'FAILED';
      await logEvent(executionId, {
        stage: 'verify', eventType: 'verification_performed', status: verification.verified ? 'success' : 'error', actionId: action.actionId, toolName: action.toolName, verification,
        message: verification.verified
          ? `Verified ${action.toolName}: ${verification.checks.map((c: any) => c.check).join(', ')}`
          : `Verification FAILED for ${action.toolName}${verification.error ? `: ${verification.error}` : ''}`,
      });
      await setAction(executionId, action.actionId, { verificationStatus, verification });
    }
    outcomes.push({ actionId: action.actionId, tool: action.toolName, arguments: action.arguments, status, verificationStatus, error, result: summarizeResult(result) });
  }

  // MONITOR — re-derive blockers from fresh records; a mitigation is not a resolution.
  let activeBlockers: any[] = [], monitorOk = true;
  try {
    const ctx = await retrieveContextViaMcp(userId);
    await syncBlockers(userId, analyze(ctx));
    for (const o of outcomes.filter((o) => ['SUCCEEDED', 'DUPLICATE_PREVENTED'].includes(o.status))) {
      const ref = o.arguments?.relatedRequestId ?? o.arguments?.requestId ?? o.arguments?.taskId;
      if (!ref) continue;
      await Blocker.updateMany({ userId, status: { $ne: 'resolved' }, $or: [{ 'rootCauseRef.id': ref }, { affectedTaskIds: ref }] }, {
        $set: { status: 'mitigation_in_progress', updatedAt: new Date() },
        $push: { mitigations: { executionId, actionId: o.actionId, toolName: o.tool, summary: `${o.tool} ${o.status === 'SUCCEEDED' ? 'executed' : '(already existed)'}`, at: new Date() } },
      });
    }
    activeBlockers = await Blocker.find({ userId, status: { $ne: 'resolved' } }).lean();
    for (const b of activeBlockers) {
      await logEvent(executionId, { stage: 'monitor', eventType: 'external_resolution_pending', status: 'warning', message: `Still blocked: ${b.affectedTaskIds.join(', ')} — ${b.rootCause}. Mitigations do not resolve the dependency; monitoring continues.` });
    }
  } catch (e) {
    monitorOk = false;
    // Fall back to last known blockers; never claim resolution we could not check.
    activeBlockers = await Blocker.find({ userId, status: { $ne: 'resolved' } }).lean();
    await logEvent(executionId, { stage: 'monitor', eventType: 'monitor_failed', status: 'error', message: `Could not re-check blockers (using last known state): ${sanitize(e)}` });
  }

  const executed = outcomes.filter((o) => o.status !== 'SKIPPED');
  const failed = executed.filter((o) => o.status === 'FAILED' || o.verificationStatus === 'FAILED');
  const final = failed.length === executed.length ? 'FAILED' : failed.length ? 'PARTIALLY_COMPLETED' : 'COMPLETED';
  const unresolved = activeBlockers.map((b) => ({ key: b.key, affectedTaskIds: b.affectedTaskIds, rootCause: b.rootCause, status: b.status }));

  // REPORT — Gemini writes from verified facts only; deterministic fallback is labeled as such.
  const facts = { instruction: plan.instruction, outcomes, finalStatus: final, unresolvedDependencies: unresolved };
  let report: any;
  try {
    await logEvent(executionId, { stage: 'report', eventType: 'report_generating', status: 'running', message: 'Gemini is writing the execution summary from verified results' });
    if (process.env.FLOWOS_REPORT_AI === 'off') throw new Error('AI report disabled by configuration (FLOWOS_REPORT_AI=off)');
    const meta = newAiMeta();
    const inherited: any[] = (plan as any).aiFallbacks ?? [];
    meta.fallbacks.push(...inherited); // primary already timed out in this execution: stay on the fallback model
    const content = await generateReport(facts, meta);
    for (const r of meta.retries) {
      await logEvent(executionId, { stage: 'report', eventType: 'ai_retry', status: 'warning', message: `${r.model} is overloaded (503); report retry ${r.attempt} after ${r.delayMs / 1000}s` });
    }
    for (const f of meta.fallbacks.slice(inherited.length)) {
      await logEvent(executionId, { stage: 'report', eventType: 'ai_model_fallback', status: 'warning', message: `${f.from} did not respond in time; report written by fallback model ${f.to}` });
    }
    report = { ...content, generatedBy: 'gemini', model: meta.models[meta.models.length - 1], facts };
  } catch (e) {
    report = {
      generatedBy: 'system', aiError: sanitize(e), headline: `Execution ${final.toLowerCase().replace('_', ' ')}`, summary: 'AI summary unavailable — showing verified facts only.',
      completed: outcomes.filter((o) => o.status === 'SUCCEEDED' && o.verificationStatus === 'VERIFIED').map((o) => `${o.tool} (${o.actionId}) verified`),
      failed: failed.map((o) => `${o.tool} (${o.actionId}): ${o.error ?? 'verification failed'}`),
      stillBlocked: unresolved.map((u) => `${u.affectedTaskIds.join(', ')}: ${u.rootCause}`), nextSteps: [], facts,
    };
  }
  await ExecutionPlan.updateOne({ id: executionId }, { $set: { report } });
  // Terminal transitions happen only after the report is stored, so clients polling while EXECUTING see the final state at once.
  await transition(executionId, 'EXECUTING', final as any, `${executed.length - failed.length}/${executed.length} approved action(s) succeeded and verified`, { completedAt: new Date(), unresolvedDependencies: unresolved });
  await logEvent(executionId, { stage: 'report', eventType: 'report_ready', status: final === 'FAILED' ? 'error' : final === 'COMPLETED' ? 'success' : 'warning', message: `Report ready (${report.generatedBy === 'gemini' ? `AI-generated from verified facts by ${report.model}` : 'system fallback: AI unavailable'})` });

  if (final === 'FAILED') return;
  if (unresolved.length) await transition(executionId, final as any, 'AWAITING_EXTERNAL_RESOLUTION', `${unresolved.length} business dependency(ies) remain unresolved`);
  else if (final === 'COMPLETED' && monitorOk) await transition(executionId, 'COMPLETED', 'VERIFIED', 'All actions verified and no blockers remain');
}

export async function executeInBackground(executionId: string, userId: string) {
  runExecution(executionId, userId).catch(async (e) => {
    const msg = sanitize(e);
    await logEvent(executionId, { stage: 'execute', eventType: 'execution_crashed', status: 'error', message: `Execution error: ${msg}`, error: msg }).catch(() => {});
    await transition(executionId, 'EXECUTING', 'FAILED', 'Unhandled execution error', { error: msg, completedAt: new Date() }).catch(() => {});
  });
}

/** Monitoring pass: re-check blockers and close executions whose dependencies are now satisfied. */
const VERIFY_TOOL_FOR: Record<string, { tool: string; arg: string }> = {
  erp_request: { tool: 'get_request_status', arg: 'requestId' }, support_ticket: { tool: 'get_ticket_status', arg: 'ticketId' },
};

/**
 * Re-check dependencies against live records (via MCP). Deterministic, no AI:
 *  - blockers whose dependency is now satisfied are resolved, with evidence re-read through an MCP verify tool;
 *  - tasks in status "blocked" whose dependencies are ALL satisfied move back to "todo" (never to "done");
 *  - executions waiting on external resolution are closed.
 */
export async function monitorBlockers(userId: string) {
  const before = await Blocker.find({ userId, status: { $ne: 'resolved' } }).lean();
  const ctx = await retrieveContextViaMcp(userId);
  const analysis = analyze(ctx);
  const active = await syncBlockers(userId, analysis);
  const activeKeys = new Set(active.map((b) => b.key));

  // 1. Evidence for every blocker this re-check resolved.
  const resolvedBlockers: { key: string; rootCauseRef: any; affectedTaskIds: string[]; evidence: string[] }[] = [];
  for (const b of before.filter((x) => !activeKeys.has(x.key))) {
    const ref: any = b.rootCauseRef ?? {};
    const evidence: string[] = [];
    const v = VERIFY_TOOL_FOR[ref.type];
    if (v) {
      const out = await callMcpTool(v.tool, { employeeId: userId, [v.arg]: ref.id });
      const rec: any = out.data;
      evidence.push(out.ok
        ? `${v.tool}(${ref.id}) re-read at ${new Date().toISOString()}: status=${rec?.status}${rec?.fulfilment?.byName ? `, fulfilled by ${rec.fulfilment.byName}` : ''}${rec?.resolution?.byName ? `, resolved by ${rec.resolution.byName}` : ''}`
        : `${v.tool}(${ref.id}) could not be re-read: ${out.error}`);
    } else {
      evidence.push(`${ref.type} ${ref.id} no longer blocks (dependency satisfied on re-check)`);
    }
    await Blocker.updateOne({ key: b.key }, { $set: { resolutionEvidence: evidence } });
    resolvedBlockers.push({ key: b.key, rootCauseRef: ref, affectedTaskIds: b.affectedTaskIds ?? [], evidence });
  }

  // 2. Unblock tasks whose dependencies are now all satisfied. The task returns to "todo"; completing it stays with the employee.
  const unblockedTasks: { taskId: string; previousStatus: string; status: string; satisfiedDependencies: string[] }[] = [];
  for (const dep of ctx.dependencies ?? []) {
    if (dep.taskStatus !== 'blocked' || !dep.allSatisfied) continue;
    const refs = (dep.dependencies ?? []).map((d: any) => `${d.refId} (${d.status})`);
    const key = `unblock:${dep.taskId}:${(dep.dependencies ?? []).map((d: any) => d.refId).join(',')}`;
    await adapters.tasks.updateStatus(userId, dep.taskId, 'todo', key);
    await adapters.tasks.addComment(userId, dep.taskId, `Unblocked by FlowOS monitoring: dependencies verified satisfied (${refs.join(', ')}). Status set to To do; the task itself is not completed.`, `${key}:comment`);
    const after: any = await adapters.tasks.getTask(userId, dep.taskId); // verify by re-reading the record
    if (after?.status !== 'todo') continue;
    await AuditEvent.create({ id: newId('AUD'), actorId: 'system:flowos-monitor', actorName: 'FlowOS monitoring', persona: 'system', action: 'task.unblocked', targetType: 'task', targetId: dep.taskId, subjectUserId: userId, before: { status: 'blocked' }, after: { status: 'todo' }, note: `Dependencies satisfied: ${refs.join(', ')}`, at: new Date() });
    unblockedTasks.push({ taskId: dep.taskId, previousStatus: 'blocked', status: after.status, satisfiedDependencies: refs });
  }

  // 3. Close executions that were waiting on these dependencies.
  const waiting = await ExecutionPlan.find({ userId, status: 'AWAITING_EXTERNAL_RESOLUTION' }).lean();
  const closed: string[] = [];
  for (const p of waiting) {
    if ((p.unresolvedDependencies ?? []).every((u: any) => !activeKeys.has(u.key))) {
      for (const r of resolvedBlockers.filter((r) => (p.unresolvedDependencies ?? []).some((u: any) => u.key === r.key))) {
        await logEvent(p.id, { stage: 'verify', eventType: 'dependency_verified', status: 'success', message: `Verified ${r.rootCauseRef.id} via MCP: ${r.evidence.join('; ')}` });
      }
      for (const t of unblockedTasks.filter((t) => (p.unresolvedDependencies ?? []).some((u: any) => (u.key as string).startsWith(`dep:${t.taskId}:`)))) {
        await logEvent(p.id, { stage: 'monitor', eventType: 'task_unblocked', status: 'success', message: `${t.taskId} moved from blocked to To do (not completed): ${t.satisfiedDependencies.join(', ')}` });
      }
      // Dependency resolution must not hide failed actions: such executions close as PARTIALLY_COMPLETED.
      const hadFailures = p.actions.some((a: any) => a.executionStatus === 'FAILED' || a.verificationStatus === 'FAILED');
      const to = hadFailures ? 'PARTIALLY_COMPLETED' : 'VERIFIED';
      await transition(p.id, 'AWAITING_EXTERNAL_RESOLUTION', to, `Monitoring confirmed all dependencies are now satisfied${hadFailures ? ' (some actions had failed)' : ''}`);
      await logEvent(p.id, { stage: 'monitor', eventType: 'dependency_resolved', status: hadFailures ? 'warning' : 'success', message: `Monitoring confirmed the blocking dependency is satisfied; execution ${hadFailures ? 'closed as partially completed (failed actions remain)' : 'verified'}` });
      closed.push(p.id);
    }
  }
  return { analysis, activeBlockers: active, resolvedBlockers, unblockedTasks, closedExecutions: closed };
}

function summarizeResult(r: any) {
  if (!r) return null;
  if (r.ticket) return { ticketId: r.ticket.id, duplicate: !!r.duplicate };
  if (r.notificationId || r.reminder) return { notificationId: r.notificationId, scheduledAt: r.reminder?.scheduledAt, duplicate: !!r.duplicate };
  if (r.escalation) return { escalatedTo: r.escalatedTo ?? r.escalation.escalatedTo, duplicate: !!r.duplicate };
  if (r.followUp) return { notified: r.notifiedApprover, duplicate: !!r.duplicate };
  if (r.comment) return { comment: true, duplicate: !!r.duplicate };
  return { duplicate: !!r.duplicate, ...('status' in r ? { status: r.status } : {}) };
}
