#!/usr/bin/env node
/**
 * FASE 10 — Smoke E2E en navegador real (Playwright / Chromium headless).
 *
 * Criterio de gate: 0 pageerror, 0 errores de consola y 0 pantallas en blanco
 * en las rutas raíz QR de www.reforest.al (equivalentes locales):
 *   /$, /peter, /_, /streik, /striek→/streik, /pruef, /[código-desconocido],
 *   /golden-hour/streik y /golden-hour/$.
 *
 * Verificaciones específicas Fase 10:
 *  - Cada página QR carga con su CTA de enraizamiento (1 dm²) y sin errores.
 *  - /streik y /pruef muestran el titular de campaña resuelta (o el fallback).
 *  - /:code (router universal raíz) redirige a /golden-hour/[code].
 *  - /striek redirige a /streik.
 *
 * Uso: node scripts/e2e-phase10.mjs [--port 5410]
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv.find((a, i) => process.argv[i - 1] === '--port') || 5410);
const BASE = `http://localhost:${PORT}`;
const OUT = path.join(ROOT, 'docs', 'audits', 'e2e-phase10-results.json');

const results = { startedAt: new Date().toISOString(), base: BASE, routes: [], checks: {}, pageErrors: [], consoleErrors: [], summary: {} };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const res = await fetch(url); if (res.ok) return true; } catch { /* aún no */ }
    await wait(500);
  }
  return false;
}

async function checkRoute(page, route) {
  const entry = { route, pageErrors: [], consoleErrors: [], blank: false, finalUrl: '', textLen: 0, text: '' };
  const onPageError = (err) => entry.pageErrors.push(String(err).slice(0, 300));
  const ENV_NOISE = /JWT expired|PGRST303|navigator\.vibrate|Failed to load resource.*401|user_id=eq\.undefined/i;
  const onConsole = (msg) => { if (msg.type() === 'error' && !ENV_NOISE.test(msg.text())) entry.consoleErrors.push(msg.text().slice(0, 300)); };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  try {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await wait(2600);
    entry.finalUrl = page.url();
    const text = await page.evaluate(() => (document.body?.innerText || '').trim());
    entry.textLen = text.length;
    entry.text = text.slice(0, 400);
    entry.blank = text.length < 20;
    entry.ok = !entry.blank && entry.pageErrors.length === 0;
  } catch (err) {
    entry.ok = false;
    entry.pageErrors.push('NAV_ERROR: ' + String(err).slice(0, 200));
  }
  page.off('pageerror', onPageError);
  page.off('console', onConsole);
  results.routes.push(entry);
  results.pageErrors.push(...entry.pageErrors.map((e) => `${route}: ${e}`));
  results.consoleErrors.push(...entry.consoleErrors.map((e) => `${route}: ${e}`));
  console.log(`${entry.ok ? '✅' : '❌'} [${page.viewportSize()?.width}px] ${route} → ${entry.finalUrl.replace(BASE, '')} (texto=${entry.textLen}, pageerrors=${entry.pageErrors.length}, consoleErrors=${entry.consoleErrors.length})`);
  return entry;
}

const main = async () => {
  console.log(`[e2e-phase10] arrancando vite en :${PORT} …`);
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(process.execPath, [viteBin, '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s)) console.error('[vite]', s.trim().slice(0, 200)); });

  try {
    if (!await waitForServer(BASE)) throw new Error('vite no respondió en ' + BASE);
    const browser = await chromium.launch({ headless: true });

    // ---------- DESKTOP 1280 ----------
    let ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let page = await ctx.newPage();

    // Rutas raíz QR Fase 10
    for (const r of ['/', '/$', '/peter', '/_', '/streik', '/pruef', '/golden-hour/streik', '/golden-hour/$', '/xyz9q']) await checkRoute(page, r);

    // /striek → redirige a /streik
    const striek = await checkRoute(page, '/striek');
    results.checks.striek_redirects_to_streik = striek.finalUrl.includes('/streik');

    // /:code desconocido → router universal → /golden-hour/[code]
    const unknown = results.routes.find((r) => r.route === '/xyz9q');
    results.checks.root_dynamic_router_redirects_golden_hour = !!unknown && unknown.finalUrl.includes('/golden-hour/');

    // Páginas QR con CTA de enraizamiento (1 dm²) y proporción del billete
    for (const r of ['/$', '/peter', '/_', '/streik', '/pruef']) {
      const entry = results.routes.find((x) => x.route === r);
      results.checks[`cta_root_${r.replace(/[^a-z$]/g, '')}`] = /dm²|1 dm|enraizar|verwurzeln|root/i.test(entry?.text || '');
      results.checks[`url_canonica_${r.replace(/[^a-z$]/g, '')}`] = (entry?.text || '').includes('reforest.al');
    }

    // /streik muestra titular de campaña (resuelto o fallback) y badge del billete
    const streik = results.routes.find((r) => r.route === '/streik');
    results.checks.streik_headline = /streik|clima|klima|dm²/i.test(streik?.text || '');
    const pruef = results.routes.find((r) => r.route === '/pruef');
    results.checks.pruef_headline = /pruef|audit|dm²/i.test(pruef?.text || '');

    // Golden Hour de campaña streik: badge dm² y CTA a /genesis-quest
    try {
      await page.goto(BASE + '/golden-hour/streik', { waitUntil: 'domcontentloaded' });
      await wait(2600);
      const gh = await page.evaluate(() => ({ text: document.body.innerText, forms: document.querySelectorAll('form,input,textarea,select').length }));
      results.checks.golden_hour_streik_dm2 = /dm²/i.test(gh.text);
      results.checks.golden_hour_streik_sin_formularios = gh.forms === 0;
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => /perfil|profil|profile|descubrir/i.test(b.innerText));
        if (btn) btn.click();
      });
      await wait(1500);
      results.checks.golden_hour_streik_cta = page.url().replace(BASE, '');
    } catch (e) { results.checks.golden_hour_error = String(e); }

    await ctx.close();

    // ---------- MOBILE 375 ----------
    ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    page = await ctx.newPage();
    for (const r of ['/', '/$', '/streik', '/pruef']) await checkRoute(page, r);
    results.checks.mobile_horizontal_overflow_px = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await ctx.close();

    await browser.close();

    results.finishedAt = new Date().toISOString();
    const pageErrorCount = results.pageErrors.length;
    const consoleErrCount = results.consoleErrors.length;
    const blankCount = results.routes.filter((r) => r.blank).length;
    const failed = results.routes.filter((r) => !r.ok).map((r) => r.route);
    results.summary = {
      routes: results.routes.length,
      pageErrors: pageErrorCount, consoleErrors: consoleErrCount, blankScreens: blankCount, failedRoutes: failed,
      striek_redirect: results.checks.striek_redirects_to_streik,
      root_dynamic_router: results.checks.root_dynamic_router_redirects_golden_hour,
      qr_pages_ok: ['/$', '/peter', '/_', '/streik', '/pruef'].every((r) => results.routes.find((x) => x.route === r)?.ok),
      mobile_overflow_px: results.checks.mobile_horizontal_overflow_px,
      gate: pageErrorCount === 0 && blankCount === 0 && failed.length === 0 && consoleErrCount === 0 && results.checks.striek_redirects_to_streik && results.checks.root_dynamic_router_redirects_golden_hour ? 'PASS ✅' : 'FAIL ❌',
    };
    writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log('\n[e2e-phase10] RESUMEN:', JSON.stringify(results.summary, null, 2));
    console.log(`[e2e-phase10] resultados → ${path.relative(ROOT, OUT)}`);
    server.kill('SIGTERM');
    process.exitCode = results.summary.gate.startsWith('PASS') ? 0 : 1;
    setTimeout(() => process.exit(process.exitCode), 300).unref();
  } catch (e) {
    server.kill('SIGTERM');
    console.error('[e2e-phase10] ERROR:', e);
    process.exit(1);
  }
};

main();
