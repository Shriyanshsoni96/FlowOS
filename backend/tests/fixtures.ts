import { demoData } from '../src/seed.js';
import { enrichRequest } from '../src/adapters/erp.js';
import { enrichCourse } from '../src/adapters/lms.js';
import type { ContextBundle } from '../src/engine/analysis.js';

/** In-memory context built from the seed definition (no database). */
export function fixtureContext(mutate?: (d: ReturnType<typeof demoData>) => void): ContextBundle {
  const d = demoData();
  mutate?.(d);
  const erpRequests = d.erp.map((r) => enrichRequest(r));
  const courses = d.lms.map((c) => enrichCourse(c));
  const sat = (dep: any) => {
    if (dep.type === 'erp_request') { const r = d.erp.find((x) => x.id === dep.refId)!; return { status: r.status, title: r.title, satisfied: r.status === 'fulfilled' }; }
    const t = d.tasks.find((x) => x.id === dep.refId)!; return { status: t.status, title: t.title, satisfied: t.status === 'done' };
  };
  const dependencies = d.tasks.filter((t) => t.dependencies.length).map((t) => {
    const deps = t.dependencies.map((x: any) => ({ ...x, ...sat(x) }));
    return { taskId: t.id, taskTitle: t.title, taskStatus: t.status, dueDate: t.dueDate, dependencies: deps, allSatisfied: deps.every((x: any) => x.satisfied) };
  });
  return { employee: d.employees[0], tasks: d.tasks, erpRequests, courses, tickets: d.tickets, dependencies };
}
