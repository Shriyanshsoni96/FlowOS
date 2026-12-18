// IT Support Console browser check: persona switch, live records, fulfil REQ-2041, resolve ticket, employee re-check.
// Writes to the demo data (fulfil + resolve + re-check). Run `npm run demo:reset` in backend afterwards to restore the demo.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'e2e/output';
mkdirSync(out, { recursive: true });
const BASE = 'http://localhost:5173';
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => { if (r.url().includes('/api/it/') && r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.selectOption('#demo-persona', 'it_support');
await page.waitForURL(`${BASE}/it`);
await page.getByText('REQ-2041').first().waitFor({ timeout: 15000 });
const body = await page.locator('main').innerText();
check('IT console shows no load errors', !/Could not load data|Route not found/.test(body));
check('ticket list shows a real ticket linked to REQ-2041', /TKT-[A-Z0-9]+/.test(body) && body.includes('Related: REQ-2041'));
check('software access requests list REQ-2041', body.includes('REQ-2041'));
await page.screenshot({ path: `${out}/it-console-before.png`, fullPage: true });

const fulfil = page.getByRole('button', { name: 'Fulfil access' }).first();
check('Fulfil access available for REQ-2041', await fulfil.count() > 0);
await fulfil.click();
await page.fill('#it-note', 'DataLens Pro licence assigned; SSO group added.');
await page.getByRole('dialog').getByRole('button', { name: 'Fulfil request' }).click();
await page.getByText('REQ-2041 fulfilled').waitFor({ timeout: 10000 });
check('REQ-2041 fulfilled via UI', true);

const resolve = page.getByRole('button', { name: 'Resolve ticket' }).first();
await resolve.click();
await page.fill('#it-note', 'Access granted under REQ-2041; user confirmed login.');
await page.getByRole('dialog').getByRole('button', { name: 'Resolve ticket' }).click();
await page.getByText(/Resolved by Rohan Kapoor/).first().waitFor({ timeout: 10000 });
check('ticket resolved with note', true);
await page.getByText('erp.request.fulfilled').waitFor({ timeout: 10000 });
check('audit trail shows fulfil + resolve', (await page.locator('main').innerText()).includes('helpdesk.ticket.resolved'));
await page.screenshot({ path: `${out}/it-console-after.png`, fullPage: true });

await page.selectOption('#demo-persona', 'employee');
await page.waitForURL(`${BASE}/`);
await page.goto(`${BASE}/blockers`, { waitUntil: 'networkidle' });
const [resp] = await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/blockers/recheck')), page.getByRole('button', { name: 'Re-check dependencies' }).click()]);
const rc = await resp.json();
check('re-check: no active blockers', rc.activeBlockers.length === 0, JSON.stringify(rc.unblockedTasks));
check('re-check: TSK-301 unblocked to todo', rc.unblockedTasks.some((t) => t.taskId === 'TSK-301' && t.status === 'todo'));
const tasks = await (await page.request.get(`${BASE}/api/tasks`)).json();
const t301 = tasks.find((t) => t.id === 'TSK-301');
check('TSK-301 is todo, not done', t301.status === 'todo', t301.status);
check('no page or IT API errors', errors.length === 0, errors.join(' | '));
await page.screenshot({ path: `${out}/it-console-recheck.png`, fullPage: true });
await browser.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
