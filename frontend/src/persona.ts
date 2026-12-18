import { useSyncExternalStore } from 'react';

/**
 * DEMO PERSONA SWITCHER, NOT AUTHENTICATION.
 * The prototype has no login. The selected persona is sent as the X-FlowOS-Persona header; the backend
 * maps it to a seeded employee record and enforces that record's permissions.
 */
export type Persona = 'employee' | 'it_support';
export const PERSONA_LABEL: Record<Persona, string> = { employee: 'Employee · Software Developer', it_support: 'IT Support' };
export const PERSONA_HOME: Record<Persona, string> = { employee: '/', it_support: '/it' };

const KEY = 'flowos.demoPersona';
const listeners = new Set<() => void>();
const read = (): Persona => {
  try { return localStorage.getItem(KEY) === 'it_support' ? 'it_support' : 'employee'; } catch { return 'employee'; }
};
let current: Persona = read();

export const getPersona = () => current;
export function setPersona(p: Persona) {
  current = p;
  try { localStorage.setItem(KEY, p); } catch { /* storage unavailable: keep in memory */ }
  listeners.forEach((l) => l());
}
export function usePersona() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getPersona);
}
