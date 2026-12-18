import { useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LayoutDashboard, Sparkles, ListTodo, OctagonAlert, Plug, History, Workflow, BookOpen, Settings, PanelLeftClose, PanelLeftOpen, Bell, Headset, UserRound } from 'lucide-react';
import { api } from '../api';
import { PERSONA_HOME, PERSONA_LABEL, setPersona, usePersona, type Persona } from '../persona';
import { cx, Tooltip, fmtDate } from './ui';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/workspace', label: 'AI Workspace', icon: Sparkles },
  { to: '/work', label: 'My Work', icon: ListTodo },
  { to: '/blockers', label: 'Blocker Center', icon: OctagonAlert },
  { to: '/integrations', label: 'Integrations', icon: Plug },
  { to: '/history', label: 'Execution History', icon: History },
];
const IT_NAV = [{ to: '/it', label: 'IT Support Console', icon: Headset }];
const FUTURE = [{ label: 'Automations', icon: Workflow }, { label: 'Knowledge Hub', icon: BookOpen }, { label: 'Settings', icon: Settings }];
const TITLES: Record<string, string> = { '/': 'Overview', '/workspace': 'AI Workspace', '/work': 'My Work', '/blockers': 'Blocker Center', '/integrations': 'Integrations', '/history': 'Execution History', '/it': 'IT Support Console' };

export function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const persona = usePersona();
  const isIt = persona === 'it_support';
  const health = useQuery({ queryKey: ['health'], queryFn: () => api.get<any>('/health'), refetchInterval: 15000, retry: false });
  const employee = useQuery({ queryKey: ['employee'], queryFn: () => api.get<any>('/employee'), retry: 1 });
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<any>('/dashboard'), retry: 1, enabled: !isIt });
  const integrations = useQuery({ queryKey: ['integrations'], queryFn: () => api.get<any>('/integrations'), retry: 1 });
  const switchingAllowed = integrations.data?.simulationControls !== false;
  const switchPersona = (p: Persona) => {
    if (p === persona) return;
    setPersona(p);
    qc.clear(); // never show one persona's cached data to the other
    nav(PERSONA_HOME[p]);
  };
  const notifications: any[] = dash.data?.notifications ?? [];
  const h = health.data;
  const conn = health.isError ? { tone: 'bg-danger', label: 'API unreachable' } : !h ? { tone: 'bg-slate-300', label: 'Checking…' }
    : h.database.connected && h.mcp.connected ? { tone: 'bg-success', label: 'All systems connected' } : { tone: 'bg-warning', label: `${!h.database.connected ? 'Database offline' : ''}${!h.mcp.connected ? ' MCP offline' : ''}`.trim() };
  const title = TITLES[loc.pathname] ?? 'FlowOS';
  // Route guard for the demo personas (the backend enforces the real permission checks).
  if (isIt && loc.pathname !== '/it') return <Navigate to="/it" replace />;
  if (!isIt && loc.pathname === '/it') return <Navigate to="/" replace />;

  return (
    <div className="flex h-full">
      <aside className={cx('flex shrink-0 flex-col bg-sidebar text-slate-300 transition-[width] duration-150', collapsed ? 'w-14' : 'w-56')}>
        <div className="flex h-14 items-center gap-2.5 border-b border-white/10 px-3.5">
          <img src="/favicon.svg" alt="" className="size-7" />
          {!collapsed && <div className="leading-tight"><p className="text-sm font-semibold tracking-tight text-white">FlowOS</p><p className="text-[10px] text-slate-400">Intent → completed action</p></div>}
        </div>
        <nav className="flex-1 space-y-0.5 p-2" aria-label="Main">
          {(isIt ? IT_NAV : NAV).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} title={collapsed ? n.label : undefined}
              className={({ isActive }) => cx('flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors', isActive ? 'bg-white/10 font-medium text-white' : 'hover:bg-white/5 hover:text-white')}>
              <n.icon className="size-4 shrink-0" />{!collapsed && n.label}
            </NavLink>
          ))}
          {!collapsed && !isIt && <p className="px-2.5 pt-5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Future scope</p>}
          {!isIt && FUTURE.map((n) => (
            <div key={n.label} aria-disabled="true" title={`${n.label} — not part of this prototype`} className="flex h-9 cursor-not-allowed items-center gap-2.5 rounded-md px-2.5 text-[13px] text-slate-600">
              <n.icon className="size-4 shrink-0" />{!collapsed && <>{n.label}<span className="ml-auto rounded bg-white/5 px-1 text-[9px] uppercase">P1</span></>}
            </div>
          ))}
        </nav>
        <button onClick={() => setCollapsed(!collapsed)} className="flex h-10 items-center gap-2 border-t border-white/10 px-4 text-xs text-slate-400 hover:text-white" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" />Collapse</>}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-4 border-b border-line bg-white px-6">
          <h1 className="text-[15px] font-semibold tracking-tight">{title}</h1>
          <div className="ml-auto flex items-center gap-4">
            <div className="flex items-center gap-1.5 rounded-md border border-dashed border-amber-300 bg-amber-50/60 py-0.5 pr-1 pl-2" title="Demonstration mechanism only — switches between two seeded demo identities. This is not production authentication.">
              {isIt ? <Headset className="size-3.5 text-amber-700" /> : <UserRound className="size-3.5 text-amber-700" />}
              <label htmlFor="demo-persona" className="text-[10.5px] font-semibold uppercase tracking-wide text-amber-800">Demo persona</label>
              <select id="demo-persona" aria-label="Demo persona (demonstration only, not authentication)" value={persona} disabled={!switchingAllowed}
                onChange={(e) => switchPersona(e.target.value as Persona)} className="h-6 rounded border-0 bg-transparent text-xs font-medium text-ink focus:ring-1 focus:ring-primary disabled:opacity-60">
                {(Object.keys(PERSONA_LABEL) as Persona[]).map((p) => <option key={p} value={p}>{PERSONA_LABEL[p]}</option>)}
              </select>
              <span className="rounded bg-amber-200/70 px-1 text-[9px] font-semibold uppercase text-amber-900">Not auth</span>
            </div>
            <Tooltip label={h ? `DB ${h.database.connected ? 'connected' : 'offline'} · MCP ${h.mcp.tools} tools · AI ${h.ai.model}` : conn.label}>
              <span className="flex items-center gap-1.5 text-xs text-muted"><span className={cx('size-2 rounded-full', conn.tone)} />{conn.label}</span>
            </Tooltip>
            {!isIt && <div className="relative">
              <button onClick={() => setNotifOpen(!notifOpen)} aria-label="Notifications" aria-expanded={notifOpen} className="relative rounded-md p-1.5 text-muted hover:bg-slate-100 hover:text-ink">
                <Bell className="size-4" />
                {notifications.filter((n) => n.status === 'scheduled').length > 0 && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />}
              </button>
              {notifOpen && (
                <div className="absolute right-0 z-30 mt-2 w-80 rounded-lg border border-line bg-white shadow-lg">
                  <p className="border-b border-line px-3 py-2 text-xs font-semibold">Scheduled notifications</p>
                  <ul className="max-h-72 overflow-y-auto">
                    {notifications.length === 0 && <li className="px-3 py-4 text-center text-xs text-muted">No notifications</li>}
                    {notifications.map((n) => <li key={n.id} className="border-b border-line px-3 py-2 last:border-0"><p className="text-xs">{n.message}</p><p className="mt-0.5 text-[10.5px] text-muted">{n.status} · {fmtDate(n.scheduledAt)} · <span className="font-mono">{n.id}</span></p></li>)}
                  </ul>
                </div>
              )}
            </div>}
            {employee.data && (
              <div className="flex items-center gap-2 border-l border-line pl-4">
                <span className="flex size-7 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-semibold text-indigo-700">{employee.data.name.split(' ').map((p: string) => p[0]).join('')}</span>
                <div className="hidden leading-tight sm:block"><p className="text-xs font-medium">{employee.data.name}</p><p className="text-[10.5px] text-muted">{employee.data.role}</p></div>
              </div>
            )}
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto"><div className="mx-auto max-w-[1400px] p-6"><Outlet /></div></main>
      </div>
    </div>
  );
}
