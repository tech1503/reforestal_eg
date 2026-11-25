/**
 * Fase 5 — Tests del motor de Misiones 4 bloques + Olas 2–4 + Skill-Tree + D2D
 * y del sistema de diseño Dark/Light (tokens de marca preservados).
 *
 * Validan el espejo JS (src/utils/phase5MissionsSkillTree.js, src/utils/theme.js)
 * contra las reglas implementadas en supabase/migrations/20261124050000 y en los
 * 4 locales (de/es/en/fr).
 */
import { describe, it, expect } from 'vitest';
import {
  XP_LEVEL_THRESHOLDS, xpLevelFromXp, LEVEL_BONUS_POINTS, skillNodeState,
  isRegulatorValid, regulatorSum, textLengthOk, isTwoPhaseValid, MIN_COCREATION_CHARS,
  diffOpinionShifts, waveTwoOpenMissions, WAVE_ROLL_SIZE, hitoUnlocked, HITO_MISSION_CODE, HITO_POINTS,
  buyInQuote, missionAccess, weeklyCheckinState, WEEKLY_CHECKIN_DAYS, WEEKLY_CHECKIN_REWARD,
  totalLevelFromXp, d2dTier, d2dCertifiable, D2D_MIN_LEVEL, D2D_EHRENKODEX_CODE,
  D2D_BANNED_TERMS, D2D_APPROVED_TERMS,
} from '@/utils/phase5MissionsSkillTree';
import {
  BRAND_TOKENS, BRAND_GRADIENTS, THEME_STORAGE_KEY,
  resolveInitialTheme, applyThemeClass, persistTheme, nextTheme,
} from '@/utils/theme';
import tailwindConfig from '../../tailwind.config.js';
import de from '@/locales/de.json';
import es from '@/locales/es.json';
import en from '@/locales/en.json';
import fr from '@/locales/fr.json';

// ---------------------------------------------------------------
describe('Fase 5 — Tokens de marca preservados (herencia, no reemplazo)', () => {
  it('BRAND_TOKENS son exactamente los colores corporativos de tailwind.config.js', () => {
    const c = tailwindConfig.theme.extend.colors;
    expect(BRAND_TOKENS.gold).toBe(c.gold.DEFAULT);            // #C59B27
    expect(BRAND_TOKENS.goldLight).toBe(c.gold[200]);          // #FEF1A7
    expect(BRAND_TOKENS.goldDark).toBe(c.gold[600]);            // #8F6B19
    expect(BRAND_TOKENS.primary).toBe(c.darkBg);                // #022402
    expect(BRAND_TOKENS.primaryDeep).toBe(c.darkBgDeep);        // #011101
    expect(BRAND_TOKENS.forest).toBe(c.forest);                 // #243524
    expect(BRAND_TOKENS.olive).toBe(c.olive);                   // #4E614E
    expect(BRAND_TOKENS.emerald).toBe(c.emerald[500]);          // #17a277
    expect(BRAND_TOKENS.mint).toBe(c.emerald[300]);             // #82c6ba
    expect(BRAND_TOKENS.sage).toBe(c.emerald[100]);             // #cdd090
    expect(BRAND_TOKENS.light).toBe(c.light);                   // #EDEDED
    expect(BRAND_TOKENS.reforestalDark).toBeUndefined();
    expect(BRAND_TOKENS.mist).toBe('#c4d1c0');
  });

  it('los degradados corporativos coinciden con backgroundImage de Tailwind', () => {
    expect(BRAND_GRADIENTS.gold).toBe(tailwindConfig.theme.extend.backgroundImage['gradient-gold']);
    expect(BRAND_GRADIENTS.goldRadial).toBe(tailwindConfig.theme.extend.backgroundImage['gradient-gold-radial']);
    expect(BRAND_GRADIENTS.gold).toContain('#fef1a7');
  });
});

// ---------------------------------------------------------------
describe('Fase 5 — Tema Dark/Light: persistencia y prefers-color-scheme', () => {
  const memStorage = (initial = {}) => {
    const m = { ...initial };
    return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, _m: m };
  };

  it('localStorage gana sobre prefers-color-scheme', () => {
    expect(resolveInitialTheme({ storage: memStorage({ [THEME_STORAGE_KEY]: 'dark' }), prefersDark: false })).toBe('dark');
    expect(resolveInitialTheme({ storage: memStorage({ [THEME_STORAGE_KEY]: 'light' }), prefersDark: true })).toBe('light');
  });

  it('sin preferencia guardada: prefers-color-scheme decide, por defecto light', () => {
    expect(resolveInitialTheme({ storage: memStorage(), prefersDark: true })).toBe('dark');
    expect(resolveInitialTheme({ storage: memStorage(), prefersDark: false })).toBe('light');
    expect(resolveInitialTheme({})).toBe('light');
    expect(resolveInitialTheme({ storage: memStorage({ [THEME_STORAGE_KEY]: 'blue' }), prefersDark: true })).toBe('dark'); // valor inválido ignorado
  });

  it('persistTheme escribe la clave canónica y applyThemeClass alterna la clase raíz', () => {
    const s = memStorage();
    persistTheme(s, 'dark');
    expect(s._m[THEME_STORAGE_KEY]).toBe('dark');
    const classes = new Set(['light']);
    const root = { classList: { remove: (c) => classes.delete(c), add: (c) => classes.add(c) } };
    applyThemeClass(root, 'dark');
    expect(classes.has('dark')).toBe(true);
    expect(classes.has('light')).toBe(false);
    applyThemeClass(root, 'light');
    expect(classes.has('light')).toBe(true);
  });

  it('nextTheme alterna light <-> dark', () => {
    expect(nextTheme('light')).toBe('dark');
    expect(nextTheme('dark')).toBe('light');
  });
});

// ---------------------------------------------------------------
describe('Fase 5 — Reproductor de 4 bloques: validación exacta', () => {
  it('reguladores lineales y circulares: suma exactamente 100%', () => {
    expect(regulatorSum({ A: 40, D: 30, C: 30 })).toBe(100);
    expect(isRegulatorValid({ A: 40, D: 30, C: 30 })).toBe(true);
    expect(isRegulatorValid({ A: 40, D: 30, C: 29 })).toBe(false);
    expect(isRegulatorValid({ A: 50, D: 50 })).toBe(true);
    expect(isRegulatorValid({})).toBe(false);
    expect(isRegulatorValid({ A: 100 })).toBe(true);
  });

  it('caja de co-creación: mínimo 15 caracteres en texto libre y 2 fases', () => {
    expect(MIN_COCREATION_CHARS).toBe(15);
    expect(textLengthOk('hola')).toBe(false);
    expect(textLengthOk('hola mundo verde')).toBe(true); // 16
    expect(textLengthOk('   doce chars  ')).toBe(false);
    expect(isTwoPhaseValid({ phase1: 'observo el suelo', phase2: '' })).toBe(true);
    expect(isTwoPhaseValid({ phase1: 'x', phase2: 'y' })).toBe(false);
  });

  it('Archivo Vivo (update_mission_opinion): detecta cambios pero NUNCA doble premio', () => {
    const oldR = { 0: '1', 2: { A: 40, D: 30, C: 30 }, 3: 4 };
    const newR = { 0: '1', 2: { A: 50, D: 25, C: 25 }, 3: 4 };
    const d = diffOpinionShifts(oldR, newR);
    expect(d.shifts).toHaveLength(1);
    expect(d.shifts[0].step_index).toBe(2);
    expect(d.shifts[0].old_value).toEqual({ A: 40, D: 30, C: 30 });
    expect(d.shifts[0].new_value).toEqual({ A: 50, D: 25, C: 25 });
    expect(d.points_awarded).toBe(0);
    expect(d.xp_awarded).toBe(0);
    expect(diffOpinionShifts(oldR, oldR).shifts).toHaveLength(0);
  });
});

// ---------------------------------------------------------------
describe('Fase 5 — Olas: rodillo Nivel 2 "siempre 2 abiertas" y Hito 100', () => {
  const wave2 = ['2.1', '2.2', '2.3', '2.4', HITO_MISSION_CODE].map((code, i) => ({
    id: `m-${code}`, mission_code: code, sort_order: i + 1,
  }));

  it('exactamente 2 misiones de Ola 2 activas a la vez (2.5 excluida del rodillo)', () => {
    expect(WAVE_ROLL_SIZE).toBe(2);
    const r = waveTwoOpenMissions(wave2, new Set());
    expect(r.active.map(m => m.mission_code)).toEqual(['2.1', '2.2']);
    expect(r.waiting.map(m => m.mission_code)).toEqual(['2.3', '2.4']);
  });

  it('al completar una, entra la siguiente; al terminar las 4, ninguna activa', () => {
    const r1 = waveTwoOpenMissions(wave2, new Set(['m-2.1']));
    expect(r1.active.map(m => m.mission_code)).toEqual(['2.2', '2.3']);
    const rAll = waveTwoOpenMissions(wave2, new Set(['m-2.1', 'm-2.2', 'm-2.3', 'm-2.4']));
    expect(rAll.active).toHaveLength(0);
  });

  it('Hito 100 Puntos (2.5): se despliega al completar 2.1–2.4 O superar 100 P', () => {
    expect(HITO_POINTS).toBe(100);
    expect(hitoUnlocked(wave2, new Set(), 0)).toBe(false);
    expect(hitoUnlocked(wave2, new Set(), 100)).toBe(true);
    expect(hitoUnlocked(wave2, new Set(['m-2.1', 'm-2.2', 'm-2.3', 'm-2.4']), 0)).toBe(true);
    expect(hitoUnlocked(wave2, new Set(['m-2.1', 'm-2.2', 'm-2.3']), 0)).toBe(false);
  });
});

// ---------------------------------------------------------------
describe('Fase 5 — Buy-In LIFO 50% (Nivel 3/4) y cooldown', () => {
  it('Nivel 3: 16 P brutos, buy-in 8 P → +8 P netos + XP', () => {
    const q = buyInQuote({ impact_credit_reward: 16, buy_in_points: 8, xp_rewards: { A: 15, D: 15 }, wave_number: 3 });
    expect(q).toMatchObject({ gross: 16, cost: 8, net: 8, xp: 30, wave: 3 });
  });

  it('Nivel 4: 25 P brutos, buy-in 5–10 P → +15 a +20 P netos + 50 XP', () => {
    for (const buyIn of [5, 7, 8, 10]) {
      const q = buyInQuote({ impact_credit_reward: 25, buy_in_points: buyIn, xp_rewards: { D: 25, C: 25 }, wave_number: 4 });
      expect(q.gross).toBe(25);
      expect(q.cost).toBe(buyIn);
      expect(q.net).toBe(25 - buyIn);
      expect(q.net).toBeGreaterThanOrEqual(15);
      expect(q.net).toBeLessThanOrEqual(20);
      expect(q.xp).toBe(50);
    }
  });

  it('sin buy_in_points sembrado: 50% de la recompensa bruta (ceil)', () => {
    expect(buyInQuote({ impact_credit_reward: 16, buy_in_points: 0 }).cost).toBe(8);
    expect(buyInQuote({ impact_credit_reward: 15, buy_in_points: 0 }).cost).toBe(8);
    expect(buyInQuote({ impact_credit_reward: 0, buy_in_points: 0 }).cost).toBe(0);
  });

  it('missionAccess: olas <3 libres; ola 3 con suscripción gratis; con buy-in pagado libre; cooldown bloquea', () => {
    const m3 = { wave_number: 3, cooldown_hours: 72, buy_in_points: 8, impact_credit_reward: 16 };
    expect(missionAccess({ wave_number: 2 }, {}).state).toBe('free');
    expect(missionAccess(m3, { hasSubscription: true }).state).toBe('subscription_free');
    expect(missionAccess(m3, { unlockPaid: true }).state).toBe('unlocked_buyin');
    const now = Date.now();
    const cd = missionAccess(m3, { lastWaveCompletionAt: new Date(now - 24 * 3600000).toISOString(), now });
    expect(cd.state).toBe('cooldown');
    expect(cd.remainingHours).toBeCloseTo(48, 0);
    const free = missionAccess(m3, { lastWaveCompletionAt: new Date(now - 100 * 3600000).toISOString(), now });
    expect(free.state).toBe('free');
    const first = missionAccess(m3, { lastWaveCompletionAt: null, now });
    expect(first.state).toBe('free');
  });
});

// ---------------------------------------------------------------
describe('Fase 5 — Check-in semanal de campo (1× cada 7 días)', () => {
  it('disponible sin check-in previo; bloqueado 7 días; recompensa +5/+5/+10 XP A', () => {
    expect(WEEKLY_CHECKIN_DAYS).toBe(7);
    expect(WEEKLY_CHECKIN_REWARD).toEqual({ actorPoints: 5, myzelPoints: 5, xpA: 10 });
    const now = Date.now();
    expect(weeklyCheckinState(null, now).available).toBe(true);
    const s = weeklyCheckinState(new Date(now - 2 * 86400000).toISOString(), now);
    expect(s.available).toBe(false);
    expect(s.remainingMs).toBeCloseTo(5 * 86400000, -3);
    expect(weeklyCheckinState(new Date(now - 8 * 86400000).toISOString(), now).available).toBe(true);
  });
});

// ---------------------------------------------------------------
describe('Fase 5 — Skill-Tree: 10 niveles XP exactos y bonos', () => {
  it('umbrales canónicos 0..3300 en 10 niveles', () => {
    expect(XP_LEVEL_THRESHOLDS).toHaveLength(10);
    expect(xpLevelFromXp(0)).toBe(1);
    expect(xpLevelFromXp(39)).toBe(1);
    expect(xpLevelFromXp(40)).toBe(2);
    expect(xpLevelFromXp(120)).toBe(3);
    expect(xpLevelFromXp(249)).toBe(3);
    expect(xpLevelFromXp(250)).toBe(4);
    expect(xpLevelFromXp(450)).toBe(5);
    expect(xpLevelFromXp(3300)).toBe(10);
    expect(xpLevelFromXp(99999)).toBe(10);
  });

  it('bono único de subida: +15 P (nivel 2) a +100 P (nivel 10)', () => {
    expect(LEVEL_BONUS_POINTS[1]).toBe(0);
    expect(LEVEL_BONUS_POINTS[2]).toBe(15);
    expect(LEVEL_BONUS_POINTS[10]).toBe(100);
    const vals = Object.values(LEVEL_BONUS_POINTS);
    expect(vals[vals.length - 1]).toBeLessThanOrEqual(100);
    expect(vals[1]).toBeGreaterThanOrEqual(15);
  });

  it('skillNodeState: progreso al siguiente nivel y capacidad', () => {
    const s = skillNodeState(120); // nivel 3 exacto
    expect(s.level).toBe(3);
    expect(s.progress).toBe(0);
    expect(s.nextXp).toBe(250);
    const s2 = skillNodeState(185); // mitad entre 120 y 250
    expect(s2.level).toBe(3);
    expect(s2.progress).toBeCloseTo(0.5, 1);
    expect(skillNodeState(3300).maxed).toBe(true);
  });
});

// ---------------------------------------------------------------
describe('Fase 5 — D2D Feld-Pionier / Deutsche Naturwertberatung', () => {
  it('D2D.0 Ehrenkodex: +15 P y +30 XP C; términos prohibidos vs. aprobados', () => {
    expect(D2D_EHRENKODEX_CODE).toBe('D2D.0');
    expect(D2D_MIN_LEVEL).toBe(3); // 120 XP
    expect(D2D_BANNED_TERMS).toEqual(['Preis', 'Gewinn']);
    expect(D2D_APPROVED_TERMS).toContain('versiegeltes Boden-Zertifikat');
    expect(D2D_APPROVED_TERMS).toContain('Bürger-Kontingent');
  });

  it('nivel total desde XP por pilar (120 XP → nivel 3)', () => {
    expect(totalLevelFromXp({ A: 0, D: 0, C: 0 })).toBe(1);
    expect(totalLevelFromXp({ A: 40, D: 40, C: 40 })).toBe(3); // 120 total
    expect(totalLevelFromXp({ A: 250, D: 0, C: 0 })).toBe(4);
  });

  it('certificable: nivel ≥ 3 + Ehrenkodex completado', () => {
    expect(d2dCertifiable(2, true)).toBe(false);
    expect(d2dCertifiable(3, false)).toBe(false);
    expect(d2dCertifiable(3, true)).toBe(true);
  });

  it('tier del Wachssiegel: TRIAL_LVL3 / FULL_PRIVILEGE (≥4 + escaneo ≥40% o ≥6)', () => {
    expect(d2dTier(3, 0)).toBe('TRIAL_LVL3');
    expect(d2dTier(4, 0.3)).toBe('TRIAL_LVL3');
    expect(d2dTier(4, 0.4)).toBe('FULL_PRIVILEGE');
    expect(d2dTier(4, 0.9)).toBe('FULL_PRIVILEGE');
    expect(d2dTier(6, 0)).toBe('FULL_PRIVILEGE');
  });
});

// ---------------------------------------------------------------
describe('Fase 5 — Locales de/es/en/fr: JSON válidos y paridad de claves phase5', () => {
  const flat = (o, p = '') =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [`${p}${k}`]));

  it('los 4 locales son JSON válidos con phase5 completo y paritario', () => {
    const ref = flat(en.phase5).sort();
    expect(ref.length).toBeGreaterThan(50);
    for (const loc of [de, es, en, fr]) {
      expect(loc.phase5).toBeDefined();
      expect(flat(loc.phase5).sort()).toEqual(ref);
      expect(loc.navigation.skilltree).toBeTruthy();
      expect(loc.navigation.field_pioneer).toBeTruthy();
    }
  });

  it('claves usadas por los componentes existen en los 4 idiomas', () => {
    const needed = [
      'phase5.tab_waves', 'phase5.buyin.button', 'phase5.cooldown.wait', 'phase5.hito.badge',
      'phase5.checkin.button', 'phase5.skilltree.title', 'phase5.d2d.title', 'phase5.archive.banner',
      'phase5.theme.appearance', 'phase5.blocks.regulator_circular', 'phase5.wave2.title',
    ];
    for (const loc of [de, es, en, fr]) {
      for (const key of needed) {
        const val = key.split('.').reduce((o, k) => o?.[k], loc);
        expect(typeof val).toBe('string');
      }
    }
  });
});
