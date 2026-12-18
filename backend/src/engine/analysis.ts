/**
 * Deterministic analysis: dependency resolution, blocker detection, risks and prioritisation.
 * Pure functions over retrieved records — no LLM, no database access.
 */
export interface ContextBundle {
  employee: any; tasks: any[]; erpRequests: any[]; courses: any[]; tickets: any[]; dependencies: any[];
}

export interface DetectedBlocker {
  key: string; affectedTaskIds: string[]; rootCause: string; rootCauseRef: { type: string; id: string };
  source: string; severity: 'critical' | 'high' | 'medium' | 'low'; evidence: string[]; recommendedActions: string[];
  linkedTicketId: string | null;
}

const SOURCE_NAME: Record<string, string> = { erp_request: 'ERP', task: 'Task Management', lms_course: 'LMS', support_ticket: 'IT Helpdesk' };
const PRI_WEIGHT: Record<string, number> = { critical: 40, high: 28, medium: 16, low: 6 };
const hoursUntil = (d: any, now: Date) => (d ? (new Date(d).getTime() - now.getTime()) / 3600000 : Infinity);

export function analyze(ctx: ContextBundle, now = new Date()) {
  const blockers: DetectedBlocker[] = [];
  const taskById = new Map(ctx.tasks.map((t) => [t.id, t]));
  const reqById = new Map(ctx.erpRequests.map((r) => [r.id, r]));
  const openTickets = ctx.tickets.filter((t) => ['open', 'in_progress'].includes(t.status));

  for (const dep of ctx.dependencies) {
    const task = taskById.get(dep.taskId) ?? { id: dep.taskId, title: dep.taskTitle, status: dep.taskStatus, dueDate: dep.dueDate, priority: 'medium' };
    if (task.status === 'done') continue;
    for (const d of dep.dependencies ?? []) {
      if (d.satisfied) continue;
      const evidence: string[] = [`${task.id} "${task.title}" is ${task.status}, due ${new Date(task.dueDate).toISOString()}`];
      const recommended: string[] = [];
      let linkedTicketId: string | null = null;
      let rootCause = `${task.id} depends on ${d.refId} (${d.title}) which is ${d.status}`;
      if (d.type === 'task') {
        const upstream = taskById.get(d.refId);
        // Internal sequencing is only a blocker if the upstream task is overdue.
        if (!upstream || hoursUntil(upstream.dueDate, now) > 0) continue;
        evidence.push(`Upstream task ${d.refId} is overdue`);
      }
      if (d.type === 'erp_request') {
        const r = reqById.get(d.refId);
        if (r) {
          evidence.push(`ERP ${r.id} status=${r.status}, requested ${new Date(r.requestedAt).toISOString().slice(0, 10)}, SLA due ${new Date(r.dueDate).toISOString().slice(0, 10)}`);
          if (r.overdue) evidence.push(`ERP ${r.id} is ${r.daysOverdue} day(s) past its SLA`);
          const ticket = openTickets.find((t) => t.relatedRequestId === r.id);
          linkedTicketId = ticket?.id ?? null;
          evidence.push(ticket ? `Open IT ticket ${ticket.id} already tracks ${r.id}` : `No IT support ticket references ${r.id}`);
          rootCause = `${r.requestType === 'software_access' ? 'Software access' : 'ERP request'} ${r.id} ("${r.title}") is ${r.status}${r.overdue ? `, ${r.daysOverdue} day(s) overdue` : ''}${ticket ? '' : ', with no IT support ticket'}`;
          if (!ticket) recommended.push('create_support_ticket');
          if (r.eligibleForEscalation) recommended.push('escalate_request');
          else if (r.eligibleForFollowUp) recommended.push('send_followup');
          recommended.push('add_task_comment');
        }
      }
      const h = hoursUntil(task.dueDate, now);
      const severity: DetectedBlocker['severity'] = h <= 24 || task.priority === 'critical' ? 'critical' : h <= 72 || task.priority === 'high' ? 'high' : 'medium';
      blockers.push({
        key: `dep:${task.id}:${d.type}:${d.refId}`, affectedTaskIds: [task.id], rootCause,
        rootCauseRef: { type: d.type, id: d.refId }, source: SOURCE_NAME[d.type] ?? d.type, severity, evidence,
        recommendedActions: recommended, linkedTicketId,
      });
    }
  }

  const risks: { ref: string; kind: string; message: string; severity: string; eligibleActions: string[] }[] = [];
  for (const c of ctx.courses) {
    if (c.status === 'completed' || !c.mandatory) continue;
    const h = hoursUntil(c.dueDate, now);
    if (h <= 72) {
      const hasReminder = (c.reminders ?? []).some((r: any) => new Date(r.scheduledAt) > now);
      risks.push({ ref: c.id, kind: 'training_deadline', severity: h <= 24 ? 'critical' : 'high',
        message: `Mandatory course ${c.id} "${c.title}" (${c.durationMinutes} min) is ${c.status}, due in ${Math.max(0, Math.round(h))}h${hasReminder ? ' (reminder scheduled)' : ', no reminder scheduled'}`,
        eligibleActions: hasReminder ? [] : ['schedule_reminder'] });
    }
  }
  for (const r of ctx.erpRequests) {
    if (r.overdue && !blockers.some((b) => b.rootCauseRef.id === r.id)) {
      risks.push({ ref: r.id, kind: 'overdue_request', severity: 'medium', message: `ERP ${r.id} "${r.title}" is ${r.daysOverdue} day(s) overdue`, eligibleActions: r.eligibleForEscalation ? ['escalate_request', 'send_followup'] : ['send_followup'] });
    }
  }

  // Prioritisation: priority weight + deadline proximity + blocking impact.
  const priorities = [
    ...ctx.tasks.filter((t) => t.status !== 'done').map((t) => {
      const h = hoursUntil(t.dueDate, now);
      const blocked = blockers.some((b) => b.affectedTaskIds.includes(t.id));
      const score = PRI_WEIGHT[t.priority] + (h <= 0 ? 35 : h <= 24 ? 30 : h <= 72 ? 15 : 3) + (blocked ? 20 : 0);
      return { ref: t.id, system: 'Task Management', title: t.title, score, dueDate: t.dueDate, why: [`${t.priority} priority`, h <= 24 ? 'due within 24h' : h <= 72 ? 'due within 3 days' : 'later deadline', ...(blocked ? ['blocked by unresolved dependency'] : [])] };
    }),
    ...ctx.courses.filter((c) => c.status !== 'completed').map((c) => {
      const h = hoursUntil(c.dueDate, now);
      const score = (c.mandatory ? 25 : 5) + (h <= 24 ? 30 : h <= 48 ? 25 : h <= 168 ? 10 : 2);
      return { ref: c.id, system: 'LMS', title: c.title, score, dueDate: c.dueDate, why: [c.mandatory ? 'mandatory training' : 'optional training', h <= 48 ? 'due within 48h' : 'later deadline'] };
    }),
    ...ctx.erpRequests.filter((r) => r.overdue).map((r) => ({ ref: r.id, system: 'ERP', title: r.title, score: 30 + Math.min(20, r.daysOverdue * 5), dueDate: r.dueDate, why: [`${r.daysOverdue} day(s) overdue`, 'awaiting approval'] })),
  ].sort((a, b) => b.score - a.score);

  return {
    analyzedAt: now.toISOString(), blockers, risks, priorities,
    stats: {
      openTasks: ctx.tasks.filter((t) => t.status !== 'done').length,
      blockedTasks: new Set(blockers.flatMap((b) => b.affectedTaskIds)).size,
      pendingRequests: ctx.erpRequests.filter((r) => ['submitted', 'pending_approval'].includes(r.status)).length,
      overdueRequests: ctx.erpRequests.filter((r) => r.overdue).length,
      openTickets: openTickets.length,
      trainingDueSoon: risks.filter((r) => r.kind === 'training_deadline').length,
    },
  };
}
export type Analysis = ReturnType<typeof analyze>;
