import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { adapters, AppError } from '../adapters/index.js';
import { Employee, Blocker, ExecutionPlan, ExecutionLog, Notification, IntegrationState, Briefing } from '../models.js';
import { DEMO_EMPLOYEE_ID, DEMO_IT_SUPPORT_ID, resetDemo } from '../seed.js';
import { itSupport, type Actor } from '../adapters/itSupport.js';
import { analyze } from '../engine/analysis.js';
import { createPlanRecord, runPlanning, retrieveContextViaMcp, syncBlockers } from '../engine/orchestrator.js';
import { authorizePlan, startExecution, executeInBackground, monitorBlockers } from '../engine/executor.js';
import { generateBriefing, aiHealth, newAiMeta } from '../ai/gemini.js';
import { listMcpTools, mcpHealth } from '../mcp/client.js';
import { dbHealth } from '../db.js';
import { env, geminiModelSource, sanitize, simulationControlsEnabled } from '../config.js';
import { READ_TOOLS, WRITE_TOOLS, VERIFY_TOOLS } from '../mcp/toolPolicy.js';

export const api = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
/**
 * DEMO PERSONAS, NOT AUTHENTICATION. The prototype has no login: the X-FlowOS-Persona header selects one of two
 * seeded demo identities. Identity is still resolved server-side (never taken from the body), and permissions come
 * from the persona's employee record in MongoDB. Persona switching is disabled when simulation controls are off.
 */
const PERSONAS = { employee: DEMO_EMPLOYEE_ID, it_support: DEMO_IT_SUPPORT_ID } as const;
type Persona = keyof typeof PERSONAS;
function personaOf(req: Request): Persona {
  const raw = (req.get('x-flowos-persona') ?? 'employee').trim().toLowerCase();
  if (!(raw in PERSONAS)) throw new AppError('VALIDATION', `Unknown demo persona "${raw.slice(0, 30)}"`, 400);
  if (raw !== 'employee' && !simulationControlsEnabled) throw new AppError('FORBIDDEN', 'Demo persona switching is disabled in this environment', 403);
  return raw as Persona;
}
const currentUser = (req: Request) => PERSONAS[personaOf(req)];
/** Routes that act on the employee's own work (AI planning, approvals, execution, re-checks). */
const employeeOnly = (req: Request, _res: Response, next: NextFunction) => {
  try { next(personaOf(req) === 'employee' ? undefined : new AppError('FORBIDDEN', 'This action is only available to the employee persona', 403)); } catch (e) { next(e); }
};
async function actorOf(req: Request): Promise<Actor> {
  const persona = personaOf(req);
  const e = await Employee.findOne({ id: PERSONAS[persona] }).lean();
  if (!e) throw new AppError('NOT_FOUND', 'Persona not seeded. Run npm run seed.', 404);
  return { id: e.id, name: e.name ?? e.id, persona, permissions: (e.permissions ?? []) as string[] };
}
const strip = (d: any) => { if (!d) return d; const { _id, demo, ...r } = d; return r; };
const aiLimiter = rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many AI requests; try again in a minute' } } });

api.use((req, _res, next) => { try { personaOf(req); next(); } catch (e) { next(e); } });

api.get('/health', h(async (_req, res) => {
  res.json({ status: dbHealth.connected ? 'ok' : 'degraded', database: { connected: dbHealth.connected, lastError: dbHealth.lastError }, mcp: { connected: mcpHealth.connected, tools: mcpHealth.toolCount }, ai: { configured: aiHealth.configured, model: aiHealth.model } });
}));

api.get('/employee', h(async (req, res) => {
  const e = await Employee.findOne({ id: currentUser(req) }).lean();
  if (!e) throw new AppError('NOT_FOUND', 'Employee not seeded. Run npm run seed.', 404);
  res.json(strip(e));
}));

api.get('/tasks', h(async (req, res) => {
  const u = currentUser(req);
  const [tasks, deps] = await Promise.all([adapters.tasks.listTasks(u), adapters.tasks.getDependencies(u)]);
  const depMap = new Map(deps.map((d) => [d.taskId, d.dependencies]));
  res.json(tasks.map((t) => ({ ...t, resolvedDependencies: depMap.get(t.id) ?? [] })));
}));
api.get('/erp/requests', h(async (req, res) => res.json(await adapters.erp.listRequests(currentUser(req)))));
api.get('/lms/courses', h(async (req, res) => res.json(await adapters.lms.listCourses(currentUser(req)))));
api.get('/helpdesk/tickets', h(async (req, res) => res.json(await adapters.helpdesk.listTickets(currentUser(req)))));

async function directContext(u: string) {
  const [employee, tasks, erpRequests, courses, tickets, dependencies] = await Promise.all([
    Employee.findOne({ id: u }).lean(), adapters.tasks.listTasks(u), adapters.erp.listRequests(u), adapters.lms.listCourses(u), adapters.helpdesk.listTickets(u), adapters.tasks.getDependencies(u)]);
  return { employee: strip(employee), tasks, erpRequests, courses, tickets, dependencies };
}

api.get('/blockers', h(async (req, res) => {
  const u = currentUser(req);
  // Keep the persisted blocker set consistent with live records (detection is deterministic and idempotent).
  await syncBlockers(u, analyze((await directContext(u)) as any));
  const blockers = await Blocker.find({ userId: u }).sort({ status: 1, updatedAt: -1 }).lean();
  res.json(blockers.map(strip));
}));

api.post('/blockers/recheck', employeeOnly, h(async (req, res) => {
  const out = await monitorBlockers(currentUser(req));
  res.json({ activeBlockers: out.activeBlockers.map(strip), resolvedBlockers: out.resolvedBlockers, unblockedTasks: out.unblockedTasks, closedExecutions: out.closedExecutions, analyzedAt: out.analysis.analyzedAt });
}));

api.get('/dashboard', h(async (req, res) => {
  const u = currentUser(req);
  const ctx = await directContext(u);
  const analysis = analyze(ctx as any);
  await syncBlockers(u, analysis); // the blockers card and the stats line come from the same live analysis
  const [blockers, recent, notifications, briefing, stats] = await Promise.all([
    Blocker.find({ userId: u, status: { $ne: 'resolved' } }).lean(),
    ExecutionPlan.find({ userId: u }).sort({ createdAt: -1 }).limit(5).select('id instruction status createdAt completedAt actions.executionStatus actions.toolName').lean(),
    Notification.find({ userId: u }).sort({ createdAt: -1 }).limit(10).lean(),
    Briefing.findOne({ userId: u }).sort({ generatedAt: -1 }).lean(),
    ExecutionPlan.aggregate([{ $match: { userId: u } }, { $unwind: '$actions' }, { $group: { _id: '$actions.executionStatus', n: { $sum: 1 } } }]),
  ]);
  const actionStats = Object.fromEntries(stats.map((s: any) => [s._id, s.n]));
  res.json({ employee: ctx.employee, analysis, blockers: blockers.map(strip), recentExecutions: recent.map(strip), notifications: notifications.map(strip), briefing: strip(briefing),
    automation: { executions: await ExecutionPlan.countDocuments({ userId: u }), actionsSucceeded: actionStats.SUCCEEDED ?? 0, duplicatesPrevented: actionStats.DUPLICATE_PREVENTED ?? 0, actionsFailed: actionStats.FAILED ?? 0 },
    upcomingTraining: ctx.courses.filter((c: any) => c.status !== 'completed').slice(0, 4) });
}));

api.get('/integrations', h(async (_req, res) => {
  const states = await IntegrationState.find().lean();
  let tools: any[] = [], mcpError: string | null = null;
  try { tools = await listMcpTools(); } catch (e) { mcpError = sanitize(e); }
  const cap: Record<string, string[]> = {
    erp: ['get_erp_requests', 'send_followup', 'escalate_request', 'get_request_status'], lms: ['get_lms_courses', 'schedule_reminder'],
    helpdesk: ['get_support_tickets', 'create_support_ticket', 'get_ticket_status'], tasks: ['get_pending_tasks', 'get_task_dependencies', 'add_task_comment', 'update_task_status'],
  };
  const label: Record<string, string> = { erp: 'ERP', lms: 'LMS', helpdesk: 'IT Helpdesk', tasks: 'Task Management' };
  res.json({
    simulationControls: simulationControlsEnabled,
    systems: ['erp', 'lms', 'helpdesk', 'tasks'].map((s) => {
      const st: any = states.find((x) => x.system === s) ?? {};
      return { id: s, name: label[s], mode: 'simulated', backing: 'MongoDB Atlas (persistent)', healthy: !st.simulateOutage && dbHealth.connected, simulateOutage: !!st.simulateOutage, lastSuccessAt: st.lastSuccessAt ?? null, lastErrorAt: st.lastErrorAt ?? null, lastError: st.lastError ?? null, requestCount: st.requestCount ?? 0, capabilities: cap[s] };
    }),
    mcp: { mode: 'real', transport: 'stdio (child process)', connected: mcpHealth.connected, error: mcpError ?? mcpHealth.lastError, lastCallAt: mcpHealth.lastCallAt, tools: tools.map((t) => ({ name: t.name, description: t.description, category: (WRITE_TOOLS as readonly string[]).includes(t.name) ? 'write' : (VERIFY_TOOLS as readonly string[]).includes(t.name) ? 'verify' : (READ_TOOLS as readonly string[]).includes(t.name) ? 'read' : 'other' })) },
    ai: { mode: 'real', provider: 'Google Gemini', model: env.GEMINI_MODEL, fallbackModel: aiHealth.fallbackModel, lastModelUsed: aiHealth.lastModelUsed, fallbackCount: aiHealth.fallbackCount, timeoutMs: env.GEMINI_TIMEOUT_MS, modelSource: geminiModelSource, configured: aiHealth.configured, lastSuccessAt: aiHealth.lastSuccessAt, lastError: aiHealth.lastError, lastLatencyMs: aiHealth.lastLatencyMs },
    database: { mode: 'real', provider: 'MongoDB Atlas', connected: dbHealth.connected, dbName: env.MONGODB_DB, lastError: dbHealth.lastError, dnsFallbackUsed: dbHealth.dnsFallbackUsed },
  });
}));

/** Explicitly labeled simulation controls (fault injection / external actor), for demo and testing. */
api.use('/simulation', (_req, _res, next) => next(simulationControlsEnabled ? undefined : new AppError('NOT_FOUND', 'Simulation controls are disabled in this environment', 404)));
api.post('/simulation/outage', h(async (req, res) => {
  const body = z.object({ system: z.enum(['erp', 'lms', 'helpdesk', 'tasks']), enabled: z.boolean() }).parse(req.body);
  await IntegrationState.updateOne({ system: body.system }, { $set: { simulateOutage: body.enabled } }, { upsert: true });
  res.json({ system: body.system, simulateOutage: body.enabled });
}));
api.post('/simulation/reset', h(async (_req, res) => res.json({ reset: await resetDemo() })));

/** IT Support Console (demo persona). Permissions are checked against the actor's employee record. */
const noteSchema = (field: string) => z.object({ [field]: z.string().trim().min(5, 'Add a note of at least 5 characters').max(1000) });
api.get('/it/queue', h(async (req, res) => res.json(await itSupport.queue(await actorOf(req)))));
api.get('/it/requests', h(async (req, res) => res.json(await itSupport.requests(await actorOf(req)))));
api.get('/it/audit', h(async (req, res) => res.json(await itSupport.auditLog(await actorOf(req)))));
api.post('/it/requests/:id/fulfil', h(async (req, res) => {
  const { note } = noteSchema('note').parse(req.body) as { note: string };
  res.json(await itSupport.fulfilRequest(await actorOf(req), String(req.params.id), note));
}));
api.post('/it/tickets/:id/resolve', h(async (req, res) => {
  const { resolutionNote } = noteSchema('resolutionNote').parse(req.body) as { resolutionNote: string };
  res.json(await itSupport.resolveTicket(await actorOf(req), String(req.params.id), resolutionNote));
}));

api.post('/ai/briefing', aiLimiter, employeeOnly, h(async (req, res) => {
  const u = currentUser(req);
  const ctx = await retrieveContextViaMcp(u);
  const analysis = analyze(ctx);
  await syncBlockers(u, analysis);
  const meta = newAiMeta();
  const content = await generateBriefing(JSON.stringify(ctx), JSON.stringify({ blockers: analysis.blockers, risks: analysis.risks, priorities: analysis.priorities.slice(0, 6), stats: analysis.stats }), meta);
  const doc = await Briefing.create({ userId: u, content, model: meta.models.join(' + ') + (meta.fallbacks.length ? ' (fallback)' : ''), generatedAt: new Date() });
  res.json(strip(doc.toObject()));
}));

api.post('/ai/command', aiLimiter, employeeOnly, h(async (req, res) => {
  const { instruction } = z.object({ instruction: z.string().trim().min(3).max(1000) }).parse(req.body);
  const u = currentUser(req);
  const active = await ExecutionPlan.findOne({ userId: u, status: { $in: ['DRAFT', 'EXECUTING'] }, createdAt: { $gt: new Date(Date.now() - 5 * 60_000) } }).lean();
  if (active) throw new AppError('CONFLICT', `Execution ${active.id} is still ${active.status}; wait for it to finish`, 409);
  const id = await createPlanRecord(u, instruction);
  void runPlanning(id, u, instruction);
  res.status(202).json({ id, status: 'DRAFT' });
}));

const decisionsSchema = z.object({ decisions: z.array(z.object({ actionId: z.string().min(1), decision: z.enum(['APPROVED', 'REJECTED']) })).min(1).max(20) });
api.post('/plans/:id/authorize', employeeOnly, h(async (req, res) => {
  const { decisions } = decisionsSchema.parse(req.body);
  res.json(strip(await authorizePlan(String(req.params.id), currentUser(req), decisions)));
}));
api.post('/plans/:id/execute', employeeOnly, h(async (req, res) => {
  const u = currentUser(req);
  await startExecution(String(req.params.id), u);
  executeInBackground(String(req.params.id), u);
  res.status(202).json({ id: req.params.id, status: 'EXECUTING' });
}));

api.get('/executions', h(async (req, res) => {
  res.json((await ExecutionPlan.find({ userId: currentUser(req) }).sort({ createdAt: -1 }).limit(50).select('-analysis -retrieval').lean()).map(strip));
}));
api.get('/executions/:id', h(async (req, res) => {
  const p = await ExecutionPlan.findOne({ id: String(req.params.id) }).lean();
  if (!p) throw new AppError('NOT_FOUND', 'Execution not found', 404);
  if (p.userId !== currentUser(req)) throw new AppError('FORBIDDEN', 'Execution belongs to another employee', 403);
  res.json(strip(p));
}));
api.get('/executions/:id/events', h(async (req, res) => {
  const p = await ExecutionPlan.findOne({ id: String(req.params.id) }).select('userId').lean();
  if (!p) throw new AppError('NOT_FOUND', 'Execution not found', 404);
  if (p.userId !== currentUser(req)) throw new AppError('FORBIDDEN', 'Execution belongs to another employee', 403);
  const after = Number(req.query.after ?? 0) || 0;
  res.json((await ExecutionLog.find({ executionId: String(req.params.id), seq: { $gt: after } }).sort({ seq: 1 }).lean()).map(strip));
}));

api.use((_req, _res, next) => next(new AppError('NOT_FOUND', 'Route not found', 404)));

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof z.ZodError) return res.status(400).json({ error: { code: 'VALIDATION', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') } });
  if (err instanceof AppError) return res.status(err.httpStatus).json({ error: { code: err.code, message: err.message } });
  if (err?.httpStatus) return res.status(err.httpStatus).json({ error: { code: err.code ?? 'ERROR', message: sanitize(err) } });
  if (/MongoDB|ECONN|buffering timed out|Server selection/i.test(String(err?.message))) return res.status(503).json({ error: { code: 'DATABASE_UNAVAILABLE', message: sanitize(err) } });
  console.error('[api] unhandled:', sanitize(err));
  return res.status(500).json({ error: { code: 'INTERNAL', message: sanitize(err) } });
}
