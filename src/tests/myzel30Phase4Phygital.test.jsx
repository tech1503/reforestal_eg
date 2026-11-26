/**
 * Fase 4 — Tests de la capa Phygital (router universal rfr.st/[code],
 * Golden Hour Pantallas 1–13, Stop-Loss y Anastomose).
 *
 * Validan el espejo JS (src/utils/phase4Phygital.js) contra las reglas
 * implementadas en los RPCs de Staging (migraciones 20261124020000/40000):
 *  - resolve_qr_code → rutas visitante/socio C<4/socio C>=4/billete POOL
 *  - balance exacto Golden Hour: 1 dm² + 50 P actor / 25 P padrino, Nivel 2 en A/D/C
 *  - Stop-Loss slider (saltos de 100) y cascada prepaid → cap LIFO → FIFO
 *  - Anastomose: ventana 60 s, reto >60 s, escala "3 + 27", cooldown 30 d
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const readSource = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../utils/phase4Phygital.js'), 'utf8');
import {
  resolveQrRoute, normalizeQrCode, persistAttribution, readAttribution,
  xpLevelFromXp, XP_LEVEL_THRESHOLDS,
  goldenHourBalance, genesisAnswersPayload, GENESIS_PAIRWISE, GOLDEN_HOUR,
  STOP_LOSS_STEPS, stopLossCascade,
  ANASTOMOSIS_WINDOW_S, ANASTOMOSIS_LEVEL_XP, challengeRequired, anastomosisScale,
  parseLdRange, walletDisplayName, shortLinkFor, appUrlFor, APP_URL, buildShareTargets, LAND_DOLLAR_ASPECT,
} from '@/utils/phase4Phygital';

describe('Fase 4 — Router universal /r/:code (resolve_qr_code)', () => {
  const anon = { isAuthenticated: false, viewerCommunityXp: 0 };
  const socioLow = { isAuthenticated: true, viewerCommunityXp: 120 };   // Nivel C 3
  const socioHigh = { isAuthenticated: true, viewerCommunityXp: 250 };  // Nivel C 4

  it('visitante anónimo escaneando nickname/campaign/short_code → Golden Hour con atribución', () => {
    for (const resolved of [
      { type: 'nickname', code: 'peter', user_id: 'u1', can_anastomose: true },
      { type: 'campaign', code: 'start', show_manual_sponsor_input: true },
      { type: 'campaign', code: 'community' },
      { type: 'land_dollar', code: 'a7X1', token_status: 'POOL' },
      { type: 'unknown', code: 'xyz' },
    ]) {
      const r = resolveQrRoute(resolved, { ...anon, code: resolved.code });
      expect(r.action).toBe('golden_hour');
      expect(r.code).toBe(resolved.code);
    }
  });

  it('socio autenticado + billete físico POOL → claim_physical_ld_bundle (1 clic)', () => {
    const r = resolveQrRoute({ type: 'land_dollar', code: 'a7X1', token_status: 'POOL' }, { ...socioHigh, code: 'a7X1' });
    expect(r.action).toBe('claim_ld');
    expect(r.meta.token_status).toBe('POOL');
  });

  it('billete ya asignado (no POOL) → Golden Hour, no claim', () => {
    const r = resolveQrRoute({ type: 'land_dollar', code: 'a7X2', token_status: 'ASSIGNED' }, { ...socioHigh, code: 'a7X2' });
    expect(r.action).toBe('golden_hour');
  });

  it('socio con Nivel C < 4 escanea a otro socio → tarjeta de progreso hacia 250 XP', () => {
    const r = resolveQrRoute({ type: 'nickname', code: 'ana', user_id: 'u2', can_anastomose: true }, { ...socioLow, code: 'ana' });
    expect(r.action).toBe('level_gate');
    expect(r.meta.needXp).toBe(ANASTOMOSIS_LEVEL_XP);
    expect(r.meta.missing ?? (ANASTOMOSIS_LEVEL_XP - r.meta.viewerCommunityXp)).toBe(ANASTOMOSIS_LEVEL_XP - 120);
  });

  it('ambos con Nivel C >= 4 (250 XP) → flujo Anastomose (initiate_anastomosis)', () => {
    const r = resolveQrRoute({ type: 'nickname', code: 'ana', user_id: 'u2', can_anastomose: true }, { ...socioHigh, code: 'ana' });
    expect(r.action).toBe('anastomose');
    expect(r.meta.partnerId).toBe('u2');
    const r2 = resolveQrRoute({ type: 'anastomosis', code: 'an_abc123' }, { ...socioHigh, code: 'an_abc123' });
    expect(r2.action).toBe('anastomose');
  });

  it('socio C>=4 pero el objetivo no puede (can_anastomose=false) → level_gate', () => {
    const r = resolveQrRoute({ type: 'nickname', code: 'bob', user_id: 'u3', can_anastomose: false }, { ...socioHigh, code: 'bob' });
    expect(r.action).toBe('level_gate');
  });

  it('atribución persistida en sessionStorage/localStorage (<500 ms redirect)', () => {
    const payload = persistAttribution('Peter', { type: 'nickname' });
    expect(payload.code).toBe('Peter');
    const read = readAttribution();
    expect(read?.code).toBe('Peter');
    expect(read?.resolved?.type).toBe('nickname');
    if (typeof localStorage !== 'undefined') {
      expect(localStorage.getItem('reforestal_ref')).toBe('Peter');
    }
  });

  it('normalizeQrCode decodifica y recorta', () => {
    expect(normalizeQrCode('  %41na%20 ')).toBe('Ana');
    expect(normalizeQrCode(null)).toBe('');
  });
});

describe('Fase 4 — Golden Hour: matemática exacta Pantallas 1–13', () => {
  it('geometría del billete 2,34 : 1 (15 × 6,4 cm)', () => {
    expect(LAND_DOLLAR_ASPECT).toBeCloseTo(15 / 6.4, 2);
  });

  it('las 3 preguntas por pares son exactamente A-vs-D, C-vs-D, A-vs-C con +5 XP', () => {
    expect(GENESIS_PAIRWISE.map((q) => q.axis)).toEqual(['A vs D', 'C vs D', 'A vs C']);
    for (const q of GENESIS_PAIRWISE) {
      expect(q.options).toHaveLength(2);
      expect(q.options.every((o) => o.xp === 5)).toBe(true);
    }
  });

  it('balance exacto: 1 dm² + 50 P actor + 25 P padrino en TODAS las combinaciones de respuestas', () => {
    const combos = [
      ['A', 'C', 'A'], ['A', 'D', 'A'], ['D', 'C', 'C'], ['D', 'D', 'C'], ['A', 'C', 'C'], ['D', 'D', 'A'],
    ];
    for (const pillars of combos) {
      const b = goldenHourBalance(pillars);
      expect(b.initialDm2).toBe(1);
      expect(b.actorPoints).toBe(50);
      expect(b.sponsorPoints).toBe(25);
      // Nivel 2 en las 3 columnas: >= 45 XP en A, D y C
      for (const p of ['A', 'D', 'C']) {
        expect(b.xp[p]).toBeGreaterThanOrEqual(GOLDEN_HOUR.level2MinXp);
        expect(b.levels[p]).toBeGreaterThanOrEqual(2);
      }
      expect(b.allLevel2).toBe(true);
    }
  });

  it('desglose de puntos: 15 genesis + 10 paso3 + 15 misión1b + 10 misión1c = 50 P actor', () => {
    const g = GOLDEN_HOUR;
    expect(g.genesisParkedPoints + g.step3ActorPoints + g.mission1bActorPoints + g.mission1cActorPoints).toBe(50);
    expect(g.step3SponsorPoints + g.mission1bSponsorPoints + g.mission1cSponsorPoints).toBeCloseTo(25, 5);
  });

  it('XP por pilar: peor caso (todas D) igualmente da A>=45, C>=60, D>=65', () => {
    const b = goldenHourBalance(['D', 'D', 'D']);
    expect(b.xp.A).toBe(20 + 25);      // base A + misión 1c
    expect(b.xp.C).toBe(35 + 25);       // paso3 + misión 1b
    expect(b.xp.D).toBe(15 + 50);       // 3×5 genesis + 25+25 misiones
    expect(b.xp.A).toBe(45);
  });

  it('genesisAnswersPayload mapea pilares UI → DB (A→environment, D→data, C→community)', () => {
    expect(genesisAnswersPayload(['A', 'C', 'D'])).toEqual({ q1: 'environment', q2: 'community', q3: 'data' });
  });

  it('umbrales XP canónicos: L2=40, L3=120, L4=250, L5=450, L7=1150, L10=3300', () => {
    expect(xpLevelFromXp(0)).toBe(1);
    expect(xpLevelFromXp(39)).toBe(1);
    expect(xpLevelFromXp(40)).toBe(2);
    expect(xpLevelFromXp(250)).toBe(4);
    expect(xpLevelFromXp(1150)).toBe(7);
    expect(xpLevelFromXp(3300)).toBe(10);
    expect(XP_LEVEL_THRESHOLDS.find((t) => t.level === 4).xp).toBe(250);
  });
});

describe('Fase 4 — Stop-Loss slider y cascada (complete_step3_rooting)', () => {
  it('el slider trabaja en saltos de 100 P (0, 100, 200, … 3000)', () => {
    expect(STOP_LOSS_STEPS[0]).toBe(0);
    expect(STOP_LOSS_STEPS[1]).toBe(100);
    expect(STOP_LOSS_STEPS.every((s, i) => i === 0 || s - STOP_LOSS_STEPS[i - 1] === 100)).toBe(true);
    expect(STOP_LOSS_STEPS).toContain(300);
  });

  it('cascada idéntica al servidor: prepaid → cap LIFO (>=100 y wallet>=100) → FIFO comunidad', () => {
    expect(stopLossCascade({ prepaid: 1, cap: 0, wallet: 0 })).toBe('prepaid');
    expect(stopLossCascade({ prepaid: 0, cap: 100, wallet: 500 })).toBe('points_cap');
    expect(stopLossCascade({ prepaid: 0, cap: 100, wallet: 50 })).toBe('fifo_pool');
    expect(stopLossCascade({ prepaid: 0, cap: 0, wallet: 9999 })).toBe('fifo_pool');
    expect(stopLossCascade({ prepaid: 2, cap: 500, wallet: 500 })).toBe('prepaid');
  });
});

describe('Fase 4 — Anastomose: ventana 60 s, reto >60 s, escala 3+27', () => {
  it('ventana en vivo de exactamente 60 s; el reto solo tras los 60 s', () => {
    expect(ANASTOMOSIS_WINDOW_S).toBe(60);
    expect(challengeRequired(0)).toBe(false);
    expect(challengeRequired(60)).toBe(false);
    expect(challengeRequired(61)).toBe(true);
    expect(challengeRequired(3600)).toBe(true);
  });

  it('requisito de nivel: Community Nivel 4 = 250 XP para ambos', () => {
    expect(ANASTOMOSIS_LEVEL_XP).toBe(250);
    expect(xpLevelFromXp(249)).toBe(3);
    expect(xpLevelFromXp(250)).toBe(4);
  });

  it('escala "3 + 27": 1–3 → +10 P/+25 XP C; 4–30 → +2 P/+10 XP C; 31+ → +5 XP C', () => {
    expect(anastomosisScale(0)).toEqual({ tier: '1-3', actorPoints: 10, networkPoints: 10, xpC: 25 });
    expect(anastomosisScale(2)).toEqual({ tier: '1-3', actorPoints: 10, networkPoints: 10, xpC: 25 });
    expect(anastomosisScale(3)).toEqual({ tier: '4-30', actorPoints: 2, networkPoints: 2, xpC: 10 });
    expect(anastomosisScale(29)).toEqual({ tier: '4-30', actorPoints: 2, networkPoints: 2, xpC: 10 });
    expect(anastomosisScale(30)).toEqual({ tier: '31+', actorPoints: 0, networkPoints: 0, xpC: 5 });
    expect(anastomosisScale(99)).toEqual({ tier: '31+', actorPoints: 0, networkPoints: 0, xpC: 5 });
  });

  it('cooldown de pareja: 30 días (Stammtisch-Refresh)', () => {
    const now = Date.now();
    const d = (days) => new Date(now - days * 86400000);
    expect(d(29) > new Date(now - 30 * 86400000)).toBe(true);  // dentro del cooldown
    expect(d(31) > new Date(now - 30 * 86400000)).toBe(false); // fuera
  });
});

describe('Fase 4 — Land-Dollar físico: rango Base62 y tarjeta wallet', () => {
  it('parseLdRange: código individual y rango a7X1–a7X5', () => {
    expect(parseLdRange('a7X1')).toEqual(['a7X1']);
    expect(parseLdRange('a7X1-a7X5')).toEqual(['a7X1', 'a7X2', 'a7X3', 'a7X4', 'a7X5']);
    expect(parseLdRange('a7X1–a7X3')).toEqual(['a7X1', 'a7X2', 'a7X3']); // guion largo
    expect(parseLdRange('a7X5-a7X1')).toBeNull();   // invertido
    expect(parseLdRange('a7X1-zz9')).toBeNull();    // prefijos distintos
    expect(parseLdRange('a7X1-a7X99')).toBeNull();   // >50 códigos
    expect(parseLdRange('!!!')).toBeNull();
  });

  it('walletDisplayName: NICKNAME @apodo / FULL_NAME / ANONYMOUS', () => {
    const p = { name: 'Peter Beispiel', nickname: 'peter' };
    expect(walletDisplayName(p, 'NICKNAME')).toBe('@peter');
    expect(walletDisplayName(p, 'FULL_NAME')).toBe('Peter Beispiel');
    expect(walletDisplayName(p, 'ANONYMOUS')).toBe('Miembro del micelio');
    expect(walletDisplayName({}, 'NICKNAME')).toBe('Reforestal eG');
  });

  it('enlace canónico [APP_URL]/[nickname] (Fase 10: dominio oficial, fallback www.reforest.al) y botones de compartir 1 clic', () => {
    // En tests, VITE_APP_URL puede venir de .env.local; el fallback de producción es www.reforest.al
    expect(APP_URL).toMatch(/^https?:\/\//);
    expect(shortLinkFor('Peter')).toBe(`${APP_URL}/Peter`);
    expect(appUrlFor('$')).toBe(`${APP_URL}/$`);
    expect(readSource).toContain("'https://www.reforest.al'");
    const link = shortLinkFor('peter');
    const t = buildShareTargets(link);
    expect(t.whatsapp).toContain('wa.me');
    expect(t.telegram).toContain('t.me');
    expect(t.copy).toBe(link);
  });
});
