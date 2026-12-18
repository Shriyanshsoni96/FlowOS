// Visits every page with the system Chrome, captures screenshots and console errors.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'e2e/output';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
for (const [name, path] of [['overview', '/'], ['workspace', '/workspace'], ['mywork', '/work'], ['blockers', '/blockers'], ['integrations', '/integrations'], ['history', '/history']]) {
  await page.goto(`http://localhost:5173${path}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  console.log(name, 'ok', await page.locator('h1').first().textContent());
}
console.log('console errors:', errors.length ? errors : 'none');
await browser.close();
