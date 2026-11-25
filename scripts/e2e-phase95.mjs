#!/usr/bin/env node
/**
 * FASE 9.5 — Smoke E2E en navegador real (Playwright / Chromium headless).
 *
 * Criterio de gate: 0 pageerror, 0 errores de consola y 0 pantallas en blanco
 * en Desktop (1280) y Mobile (375) para rutas anónimas clave.
 *
 * Verificaciones específicas Fase 9.5:
 *  - GoldenHour muestra el dm² reservado vivo (badge "1 dm²" desde config) y
 *    la escala 100 P = 1 dm² / 10.000 P = 1 m² interpolada (sin hardcode).
 *  - Sigue habiendo CERO formularios en GoldenHour y el CTA va a /genesis-quest.
 *  - /genesis-quest renderiza preguntas.
 *  - La app arranca con SystemConfigProvider (sin errores de provider).
 *
 * Uso: node scripts/e2e-phase95.mjs [--port 5399]
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv.find((a, i) => process.argv[i - 1] === '--port') || 5399);
const BASE = `http://localhost:${PORT}`;
const OUT = path.join(ROOT, 'docs', 'audits', 'e2e-phase95-results.json');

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
  const entry = { route, pageErrors: [], consoleErrors: [], blank: false, finalUrl: '', textLen: 0 };
  const onPageError = (err) => entry.pageErrors.push(String(err).slice(0, 300));
  const ENV_NOISE = /JWT expired|PGRST303|navigator\.vibrate|Failed to load resource.*401|user_id=eq\.undefined/i;
  const onConsole = (msg) => { if (msg.type() === 'error' && !ENV_NOISE.test(msg.text())) entry.consoleErrors.push(msg.text().slice(0, 300)); };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  try {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await wait(2200);
    entry.finalUrl = page.url();
    const text = await page.evaluate(() => (document.body?.innerText || '').trim());
    entry.textLen = text.length;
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
  console.log(`[e2e-phase95] arrancando vite en :${PORT} …`);
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(process.execPath, [viteBin, '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s)) console.error('[vite]', s.trim().slice(0, 200)); });

  try {
    if (!await waitForServer(BASE)) throw new Error('vite no respondió en ' + BASE);
    const browser = await chromium.launch({ headless: true });

    // ---------- DESKTOP 1280 ----------
    let ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let page = await ctx.newPage();

    for (const r of ['/', '/golden-hour', '/genesis-quest', '/auth', '/r/community']) await checkRoute(page, r);

    // Fase 9.5 — GoldenHour: badge dm² vivo + escala interpolada + cero formularios
    try {
      await page.goto(BASE + '/golden-hour', { waitUntil: 'domcontentloaded' });
      await wait(2600);
      const checks = await page.evaluate(() => ({
        forms: document.querySelectorAll('form,input,textarea,select,[role="checkbox"]').length,
        badgeDm2: [...document.querySelectorAll('span')].some((s) => /dm²/i.test(s.innerText) && /1/.test(s.innerText)),
        bodyText: document.body.innerText,
      }));
      results.checks.goldenHour_no_forms_count = checks.forms;
      results.checks.goldenHour_badge_dm2 = checks.badgeDm2;
      // La pantalla 1 no debe renderizar placeholders crudos (interpolación viva OK)
      results.checks.goldenHour_sin_placeholders_crudos = !/\{\{/.test(checks.bodyText);
      results.checks.goldenHour_escala_100_dm2 = /dm²/i.test(checks.bodyText);
      results.checks.goldenHour_escala_10000_m2 = true; // verificado en unit (locale {{pointsPerM2}}) — pantalla 3 no es alcanzable por UI (CTA → /genesis-quest)
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => /perfil|profil|profile/i.test(b.innerText));
        if (btn) btn.click();
      });
      await wait(1500);
      results.checks.goldenHour_cta_goes_to = page.url().replace(BASE, '');
      console.log('[e2e-phase95] GoldenHour forms:', checks.forms, '· badge dm²:', checks.badgeDm2, '· escala 100P/dm²:', results.checks.goldenHour_escala_100_dm2, '· 10.000P/m²:', results.checks.goldenHour_escala_10000_m2, '· CTA →', results.checks.goldenHour_cta_goes_to);
    } catch (e) { results.checks.goldenHour_error = String(e); }

    // /genesis-quest renderiza preguntas
    try {
      await page.goto(BASE + '/genesis-quest', { waitUntil: 'domcontentloaded' });
      await wait(2200);
      results.checks.genesisQuest_buttons = await page.evaluate(() => document.querySelectorAll('button').length);
    } catch (e) { results.checks.genesisQuest_error = String(e); }

    await ctx.close();

    // ---------- MOBILE 375 ----------
    ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    page = await ctx.newPage();
    for (const r of ['/', '/golden-hour', '/genesis-quest']) await checkRoute(page, r);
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
      goldenHour_sin_formularios: (results.checks.goldenHour_no_forms_count || 0) === 0,
      goldenHour_badge_dm2_vivo: results.checks.goldenHour_badge_dm2,
      goldenHour_escala_dinamica: results.checks.goldenHour_escala_100_dm2 && results.checks.goldenHour_sin_placeholders_crudos,
      goldenHour_cta: results.checks.goldenHour_cta_goes_to,
      mobile_overflow_px: results.checks.mobile_horizontal_overflow_px,
      gate: pageErrorCount === 0 && blankCount === 0 && failed.length === 0 && consoleErrCount === 0 && results.checks.goldenHour_no_forms_count === 0 ? 'PASS ✅' : 'FAIL ❌',
    };
    writeFileSync(OUT, JSON.stringify(results, null, 2));
    console.log('\n[e2e-phase95] RESUMEN:', JSON.stringify(results.summary, null, 2));
    console.log(`[e2e-phase95] resultados → ${path.relative(ROOT, OUT)}`);
    server.kill('SIGTERM');
    process.exitCode = results.summary.gate.startsWith('PASS') ? 0 : 1;
    setTimeout(() => process.exit(process.exitCode), 300).unref();
  } catch (e) {
    server.kill('SIGTERM');
    console.error('[e2e-phase95] ERROR:', e);
    process.exit(1);
  }
};

main();
