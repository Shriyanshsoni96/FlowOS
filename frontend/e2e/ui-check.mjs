// UI verification: navigation, controls, loading states, error states and dashboard accuracy.
// Uses the system Chrome. Read-only against the backend except the "Re-check dependencies" call.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'e2e/output';
mkdirSync(out, { recursive: true });
const BASE = 'http://localhost:5173';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

const PAGES = [['Overview', '/'], ['AI Workspace', '/workspace'], ['My Work', '/work'], ['Blocker Center', '/blockers'], ['Integrations', '/integrations'], ['Execution History', '/history']];

// 1. Navigation via sidebar
await page.goto(BASE, { waitUntil: 'networkidle' });
for (const [label, path] of PAGES) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: label }).click();
  await page.waitForURL(`${BASE}${path}`);
  await page.waitForFunction((t) => document.querySelector('h1')?.textContent === t, label, { timeout: 5000 }).catch(() => {});
  const h1 = await page.locator('h1').first().textContent();
  check(`nav → ${label}`, h1 === label, `url=${path} h1="${h1}"`);
}
// Future-scope items are visibly disabled
const disabledCount = await page.locator('[aria-disabled="true"]').count();
check('future-scope modules disabled (Automations, Knowledge Hub, Settings)', disabledCount === 3, `${disabledCount} disabled`);

// 2. Header: connection status, profile, notifications
await page.goto(BASE, { waitUntil: 'networkidle' });
check('header connection status', await page.getByText('All systems connected').isVisible());
check('header employee profile', await page.getByText('Aarav Mehta').first().isVisible());
await page.getByRole('button', { name: 'Notifications' }).click();
check('notifications popover opens', await page.getByText('Scheduled notifications').isVisible());
await page.getByRole('button', { name: 'Notifications' }).click();

// 3. Sidebar collapse / expand
const aside = page.locator('aside');
await page.getByRole('button', { name: 'Collapse sidebar' }).click();
await page.waitForTimeout(300);
const collapsedW = (await aside.boundingBox()).width;
await page.getByRole('button', { name: 'Expand sidebar' }).click();
await page.waitForTimeout(300);
const expandedW = (await aside.boundingBox()).width;
check('sidebar collapse/expand', collapsedW < 80 && expandedW > 200, `${collapsedW}px → ${expandedW}px`);

// 4. Dashboard accuracy vs API
const dash = await (await fetch('http://localhost:5000/api/dashboard')).json();
await page.goto(BASE, { waitUntil: 'networkidle' });
const verifiedTile = await page.getByText('Verified actions').locator('xpath=preceding-sibling::dd').textContent();
check('overview "Verified actions" matches API', Number(verifiedTile) === dash.automation.actionsSucceeded, `UI=${verifiedTile} API=${dash.automation.actionsSucceeded}`);
const statsLine = await page.getByText(/open tasks ·/).textContent();
check('overview workload stats match analysis', statsLine.includes(`${dash.analysis.stats.openTasks} open tasks`) && statsLine.includes(`${dash.analysis.stats.blockedTasks} blocked`), statsLine);
const noBlockersCard = (await page.getByText('No active blockers').count()) > 0;
check('overview active-blockers card matches API and analysis', noBlockersCard === (dash.blockers.length === 0) && dash.blockers.length === dash.analysis.blockers.length, `card=${noBlockersCard ? 'empty' : 'shows blockers'} api=${dash.blockers.length} analysis=${dash.analysis.blockers.length}`);

// 5. Page interactions
await page.goto(`${BASE}/work`, { waitUntil: 'networkidle' });
const allRows = await page.locator('tbody tr').count();
await page.getByPlaceholder('Search by id, title or dependency').fill('REQ-2041');
const searchRows = await page.locator('tbody tr').count();
check('My Work search filters rows', searchRows >= 1 && searchRows < allRows, `${allRows} → ${searchRows}`);
await page.locator('tbody tr').first().click();
check('My Work item details dialog opens', await page.getByRole('dialog').isVisible());
await page.keyboard.press('Escape');
check('dialog closes on Escape', (await page.getByRole('dialog').count()) === 0);
await page.getByPlaceholder('Search by id, title or dependency').fill('');
await page.getByLabel('Source system').selectOption('LMS');
const lmsBadges = await page.locator('tbody tr td:nth-child(2)').allTextContents();
check('My Work source filter', lmsBadges.length > 0 && lmsBadges.every((t) => t === 'LMS'), lmsBadges.join(','));

await page.goto(`${BASE}/history`, { waitUntil: 'networkidle' });
if (await page.locator('tbody tr').count()) {
  await page.locator('tbody tr').first().click();
  await page.getByText('State transitions').waitFor({ timeout: 8000 });
  check('History execution detail opens with audit log', await page.getByText('Audit log').isVisible());
  await page.getByRole('button', { name: 'Close' }).click();
} else check('History has executions', false, 'no rows');

await page.goto(`${BASE}/integrations`, { waitUntil: 'networkidle' });
check('Integrations shows real vs simulated labels', (await page.getByText('Real', { exact: true }).count()) === 3 && (await page.getByText('Simulated', { exact: true }).count()) === 4);
await page.getByRole('button', { name: 'Reset demo data' }).click();
check('Reset requires confirmation dialog', await page.getByRole('dialog', { name: 'Reset FlowOS demo data?' }).isVisible());
await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

await page.goto(`${BASE}/blockers`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Re-check dependencies' }).click();
await page.getByText('Dependencies re-checked via MCP').waitFor({ timeout: 30000 });
check('Blocker Center re-check gives feedback toast', true);

await page.goto(`${BASE}/workspace`, { waitUntil: 'networkidle' });
check('Workspace Run disabled with empty input', await page.getByRole('button', { name: 'Run command' }).isDisabled());

// 6. Loading states (API delayed) and error states (API failing)
for (const [label, path] of PAGES) {
  await page.route('**/api/**', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
  await page.goto(`${BASE}${path}`);
  await page.waitForTimeout(600);
  const skeletons = await page.locator('.animate-pulse').count();
  check(`loading skeleton: ${label}`, skeletons > 0, `${skeletons} skeleton elements`);
  if (label === 'AI Workspace') await page.screenshot({ path: `${out}/state-loading-workspace.png` });
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  await page.route('**/api/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'DATABASE_UNAVAILABLE', message: 'Simulated outage for UI test' } }) }));
  await page.goto(`${BASE}${path}`);
  const alert = page.getByRole('alert').filter({ hasText: 'Could not load data' }).first();
  const shown = await alert.waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  const msg = shown ? await alert.textContent() : '';
  check(`error state: ${label}`, shown && msg.includes('Simulated outage for UI test'), shown ? 'alert shows API message' : 'no alert');
  if (label === 'My Work') await page.screenshot({ path: `${out}/state-error-mywork.png` });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
}
// Header reflects API being unreachable
await page.route('**/api/**', (route) => route.abort());
await page.goto(BASE);
const unreachable = await page.getByText('API unreachable').first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
check('header shows "API unreachable" when backend is down', unreachable);
await page.unrouteAll({ behavior: 'ignoreErrors' });

check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\nUI CHECK: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
