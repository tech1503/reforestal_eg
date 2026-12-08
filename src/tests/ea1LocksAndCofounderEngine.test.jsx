// @vitest-environment jsdom
/**
 * FASE EA1 — Gate: bloqueo no destructivo de pagos en BD, candados por
 * sección en el panel admin y motor de cofundadores + ranking pionero.
 *
 * Valida contra supabase/migrations/20261208090000_ea1_early_access_locks_and_cofounder_ranking.sql:
 *   - 0 DROP TABLE / 0 DROP COLUMN, sin BOM, sin BEGIN/COMMIT, sin datos
 *     de usuarios de prueba hardcodeados.
 *   - Guardia real EARLY_ACCESS_PAYMENTS_DISABLED inyectada como primera
 *     sentencia de los 6 RPCs monetarios, con el resto del cuerpo intacto.
 *   - cofounder_waitlist con consentimiento RGPD obligatorio (CHECK = true)
 *     y RLS estricto (propia fila + is_admin()).
 *   - get_early_access_cofounder_ranking sin exponer email ni nombre legal.
 * Frontend:
 *   - SystemConfigContext deriva phaseMode/sectionLocks/roadmap con fallback
 *     seguro a early_access + candados activos.
 *   - EarlyAccessControlAdmin renderiza y hace toggle (guarda vía
 *     admin_update_system_rule) con confirmación al pasar a production.
 * Locales: paridad exacta ea1.* en es/de/en/fr y 0 §.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIG = 'supabase/migrations/20261208090000_ea1_early_access_locks_and_cofounder_ranking.sql';
const mig = read(MIG);
const noC = mig.replace(/--[^\n]*/g, '');

/** Cuerpo de la definición de public.<nombre> (hasta la siguiente sentencia). */
const cuerpoFn = (nombre, marker = '') => {
  const parts = noC.split('CREATE OR REPLACE FUNCTION public.');
  const seg = parts.slice(1).find((p) => p.startsWith(nombre + '(') && (!marker || p.includes(marker)));
  expect(seg, `FUNCTION public.${nombre} con ${marker}`).toBeTruthy();
  const end = seg.search(/\n(REVOKE|GRANT|CREATE|ALTER|INSERT|UPDATE|DO|WITH)\b/);
  return end === -1 ? seg : seg.slice(0, end);
};

// Mocks ESTABLES (vi.hoisted): si t/toast cambian en cada render, los
// useCallback del componente re-dispían useEffect en bucle infinito.
const { rpcMock, toastMock, tMock, ea1State } = vi.hoisted(() => {
  const rpcMock = vi.fn((name) =>
    name === 'admin_list_cofounder_waitlist'
      ? Promise.resolve({ data: { ok: true, count: 1, candidates: [{ user_id: 'u1', full_name: 'Pionero Uno', email: 'p@example.org', gdpr_consented_at: '2026-12-01T10:00:00Z', acquisition_source: 'qr', missions_completed: 3, total_xp: 120, total_points: 50, rank: 1, created_at: '2026-11-01T10:00:00Z' }] }, error: null })
      : Promise.resolve({ data: { ok: true }, error: null })
  );
  const toastMock = vi.fn();
  const tMock = (key, def) => {
    if (def && typeof def === 'object') return `${def.count} / ${def.target} cofounders`;
    return typeof def === 'string' ? def : key;
  };
  const ea1State = {
    config: { rules: [] },
    raw: null,
    loaded: true,
    refresh: async () => {},
    phaseMode: 'early_access',
    isEarlyAccess: true,
    sectionLocks: { tranches: true, trueque: true, governance: true, serendipity: true, field_pioneer: true, wallet_monetary: true },
    isSectionLocked: (key) => ea1State.sectionLocks[key] === true,
    terraUtopiaDonateUrl: 'https://terrautopia.org',
    earlyAccessRoadmap: { target_cofounders: 30, min_cofounders: 20, target_hectares: 10, secured_hectares: 0, stage: 1 },
  };
  return { rpcMock, toastMock, tMock, ea1State };
});

vi.mock('@/lib/customSupabaseClient', () => {
  const ch = { on: () => ch, subscribe: () => ch };
  return {
    supabase: {
      rpc: (...args) => rpcMock(...args),
      channel: () => ch,
      removeChannel: () => {},
    },
  };
});

vi.mock('@/contexts/SystemConfigContext', async () => {
  const actual = await vi.importActual('@/contexts/SystemConfigContext');
  return { ...actual, useSystemConfig: () => ea1State };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: tMock }),
}));

vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: toastMock }) }));

describe('EA1 — Migración: higiene y cero borrados', () => {
  it('existe, sin BOM, sin BEGIN/COMMIT, sin DROP TABLE ni DROP COLUMN, sin datos de prueba', () => {
    const buf = fs.readFileSync(path.join(ROOT, MIG));
    expect(buf[0]).not.toBe(0xEF);
    expect(mig).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/m);
    expect(noC).not.toMatch(/DROP\s+TABLE/i);
    expect(noC).not.toMatch(/DROP\s+COLUMN/i);
    expect(noC).not.toMatch(/\bINSERT\s+INTO\s+public\.(profiles|auth\.users)\b/i);
    const prohibido = /@[a-z0-9.-]+\.[a-z]{2,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    expect(prohibido.test(noC), `dato de prueba en migración: ${noC.match(prohibido)?.[0]}`).toBe(false);
    expect(noC).not.toContain('sbp_');
  });

  it('toda SECURITY DEFINER usa SET search_path = public', () => {
    const defs = noC.match(/SECURITY DEFINER/g) || [];
    const sp = noC.match(/SET search_path = public/g) || [];
    expect(defs.length).toBeGreaterThan(0);
    expect(sp.length).toBeGreaterThanOrEqual(defs.length);
  });

  it('siembra las 4 claves EA1 en system_rules_config con ON CONFLICT DO NOTHING', () => {
    expect(noC).toContain("'phase_mode', 'early_access', NULL, '\"early_access\"'::jsonb");
    expect(noC).toContain('"tranches": true, "trueque": true, "governance": true, "serendipity": true, "field_pioneer": true, "wallet_monetary": true');
    expect(noC).toContain("'terra_utopia_donate_url', 'early_access', NULL, '\"https://terrautopia.org\"'::jsonb");
    expect(noC).toContain('"target_cofounders": 30, "min_cofounders": 20, "target_hectares": 10, "secured_hectares": 0, "stage": 1');
    expect(noC).toContain('ON CONFLICT (rule_key) DO NOTHING');
  });
});

describe('EA1 — Guardia real anti-cobros en los 6 RPCs monetarios', () => {
  it('internal_assert_production_payments lee phase_mode y lanza EARLY_ACCESS_PAYMENTS_DISABLED en early_access', () => {
    const c = cuerpoFn('internal_assert_production_payments');
    expect(c).toContain("public.get_rule_json('phase_mode')");
    expect(c).toContain("EARLY_ACCESS_PAYMENTS_DISABLED");
    expect(c).toContain("v_mode = 'early_access'");
    expect(c).toContain('SECURITY DEFINER SET search_path = public');
  });

  const monetarios = [
    ['settle_mandatory_first_share', 'FIRST_SHARE_ALREADY_SETTLED'],
    ['create_participation_tranche', 'TRANCHE_OPEN_EXISTS_15B_ABS_2_GENG'],
    ['request_stage_a_cashout', 'STAGE_A_INSUFFICIENT_CASHOUT'],
    ['convert_weg_b_to_shares', 'WEG_B_NOTHING_TO_CONVERT'],
    ['amortize_tranche_weg_a', 'WEG_A_NOTHING_TO_AMORTIZE'],
    ['purchase_trueque_item', 'PRODUCT_NOT_FOUND_OR_INACTIVE'],
  ];

  for (const [fn, marker] of monetarios) {
    it(`${fn}: PERFORM internal_assert_production_payments() como primera sentencia y cuerpo intacto (${marker})`, () => {
      const c = cuerpoFn(fn, marker);
      expect(c).toMatch(/BEGIN\s+PERFORM public\.internal_assert_production_payments\(\);/);
      expect(c).toContain(marker);
      expect(c).toContain("'points_emitted', 0");
    });
  }

  it('purchase_digital_shop_item NO se toca (sigue activo en Early Access)', () => {
    expect(noC).not.toContain('FUNCTION public.purchase_digital_shop_item');
    expect(noC).not.toContain('FUNCTION public.internal_spend_matured_p');
  });
});

describe('EA1 — cofounder_waitlist (RGPD) y RLS', () => {
  it('tabla con CHECK de consentimiento obligatorio y sin campos de pago', () => {
    expect(noC).toContain('CREATE TABLE IF NOT EXISTS public.cofounder_waitlist');
    expect(noC).toContain('gdpr_transfer_consent boolean NOT NULL CHECK (gdpr_transfer_consent = true)');
    expect(noC).toContain('user_id uuid UNIQUE NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE');
    // el bloque CREATE TABLE completo no contiene campos de pago ni compromisos vinculantes
    const start = noC.indexOf('CREATE TABLE IF NOT EXISTS public.cofounder_waitlist');
    const end = noC.indexOf(');', start);
    const tableDef = noC.slice(start, end);
    expect(tableDef).not.toMatch(/iban|card|payment_method|stripe|amount|eur/i);
  });

  it('profiles gana acquisition_source y gdpr_eg_transfer_consented_at (ADD COLUMN IF NOT EXISTS)', () => {
    expect(noC).toContain('ADD COLUMN IF NOT EXISTS acquisition_source text');
    expect(noC).toContain('ADD COLUMN IF NOT EXISTS gdpr_eg_transfer_consented_at timestamptz');
  });

  it('RLS estricto: propia fila + is_admin(); publicación realtime', () => {
    expect(noC).toContain('ALTER TABLE public.cofounder_waitlist ENABLE ROW LEVEL SECURITY');
    expect(noC).toContain('user_id = auth.uid() OR public.is_admin()');
    expect(noC).toContain('WITH CHECK (user_id = auth.uid())');
    expect(noC).toContain("ALTER PUBLICATION supabase_realtime ADD TABLE public.cofounder_waitlist");
  });

  it('upsert_cofounder_waitlist exige auth.uid() y consentimiento RGPD, emite 0 P / 0 EUR y sella profiles', () => {
    const c = cuerpoFn('upsert_cofounder_waitlist');
    expect(c).toContain("v_uid uuid := auth.uid()");
    expect(c).toContain("IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'");
    expect(c).toContain('IF p_gdpr_consent IS NOT TRUE THEN');
    expect(c).toContain('GDPR_TRANSFER_CONSENT_REQUIRED');
    expect(c).toContain('ON CONFLICT (user_id) DO UPDATE');
    expect(c).toContain('gdpr_eg_transfer_consented_at = NOW()');
    expect(c).toContain("'points_emitted', 0");
    expect(c).toContain("'eur', 0");
  });
});

describe('EA1 — Ranking pionero: privacidad estricta', () => {
  it('helpers y ranking NUNCA exponen email ni nombre legal; solo nickname y métricas', () => {
    for (const fn of ['internal_pioneer_ranking_rows', 'internal_pioneer_ranked', 'get_early_access_cofounder_ranking']) {
      const c = cuerpoFn(fn);
      expect(c.toLowerCase()).not.toContain('email');
      expect(c).not.toContain('full_name');
      expect(c).toContain('nickname');
    }
  });

  it('orden (missions_completed DESC, total_xp DESC, total_p_micro DESC, created_at ASC) leyendo solo tablas FGO activas', () => {
    const ranked = cuerpoFn('internal_pioneer_ranked');
    expect(ranked).toContain('ORDER BY b.missions_completed DESC, b.total_xp DESC, b.total_p_micro DESC, b.created_at ASC');
    const rows = cuerpoFn('internal_pioneer_ranking_rows');
    expect(rows).toContain('public.user_quest_responses');
    expect(rows).toContain("review_status IN ('auto_approved', 'approved')");
    expect(rows).toContain('public.p_lots');
    expect(rows).toContain('stage_a_expires_at IS NULL OR l.stage_a_expires_at > NOW()');
    expect(rows).toContain('public.cofounder_waitlist');
    expect(rows).toContain('p.xp');
  });

  it('get_early_access_cofounder_ranking devuelve rank/nickname/flags + resumen (total_candidates, my_rank, my_entry) y exige auth', () => {
    const c = cuerpoFn('get_early_access_cofounder_ranking');
    expect(c).toContain("IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'");
    for (const k of ["'rank'", "'nickname'", "'missions_completed'", "'total_xp'", "'total_points'", "'is_cofounder_candidate'", "'is_current_user'"]) {
      expect(c).toContain(k);
    }
    for (const k of ["'total_candidates'", "'my_rank'", "'my_entry'"]) expect(c).toContain(k);
    expect(noC).toContain('GRANT EXECUTE ON FUNCTION public.get_early_access_cofounder_ranking(int) TO authenticated, service_role');
    expect(noC).toContain('REVOKE EXECUTE ON FUNCTION public.get_early_access_cofounder_ranking(int) FROM PUBLIC, anon');
  });

  it('admin_list_cofounder_waitlist protegido con require_admin y exporta nombre/email/consentimiento/rank para CSV', () => {
    const c = cuerpoFn('admin_list_cofounder_waitlist');
    expect(c).toContain('PERFORM public.require_admin()');
    expect(c).toContain("'full_name', c.full_name");
    expect(c).toContain("'email', c.email");
    expect(c).toContain("'gdpr_consented_at', c.gdpr_consented_at");
    expect(c).toContain("'acquisition_source'");
    expect(c).toContain("'rank', x.pioneer_rank");
  });
});

describe('EA1 — SystemConfigContext: derivados reactivos con fallback seguro', () => {
  it('fallback: early_access + todos los candados activos si aún no cargó', async () => {
    const mod = await import('@/contexts/SystemConfigContext');
    expect(mod.readPhaseMode(null)).toBe('early_access');
    expect(mod.readPhaseMode({ rules: [] })).toBe('early_access');
    const locks = mod.readSectionLocks(null);
    for (const v of Object.values(locks)) expect(v).toBe(true);
    expect(Object.keys(locks)).toEqual(['tranches', 'trueque', 'governance', 'serendipity', 'field_pioneer', 'wallet_monetary']);
    expect(mod.readTerraUtopiaDonateUrl(null)).toBe('https://terrautopia.org');
    expect(mod.readEarlyAccessRoadmap(null)).toEqual({ target_cofounders: 30, min_cofounders: 20, target_hectares: 10, secured_hectares: 0, stage: 1 });
  });

  it('lee la config viva: phase_mode production y section_locks parcial', async () => {
    const mod = await import('@/contexts/SystemConfigContext');
    const cfg = { rules: [
      { rule_key: 'phase_mode', json_value: 'production' },
      { rule_key: 'section_locks', json_value: { tranches: false, trueque: true } },
      { rule_key: 'early_access_roadmap', json_value: { target_cofounders: 30, min_cofounders: 20, target_hectares: 12, secured_hectares: 2, stage: 1 } },
      { rule_key: 'terra_utopia_donate_url', json_value: 'https://terrautopia.org/enlace' },
    ] };
    expect(mod.readPhaseMode(cfg)).toBe('production');
    const locks = mod.readSectionLocks(cfg);
    expect(locks.tranches).toBe(false);
    expect(locks.wallet_monetary).toBe(true);
    expect(mod.readEarlyAccessRoadmap(cfg).secured_hectares).toBe(2);
    expect(mod.readTerraUtopiaDonateUrl(cfg)).toBe('https://terrautopia.org/enlace');
  });
});

describe('EA1 — EarlyAccessControlAdmin: render y toggles en vivo', () => {
  beforeEach(() => { rpcMock.mockClear(); });
  afterEach(() => { cleanup(); });

  it('renderiza fase, 6 candados, roadmap y tabla de cofundadores con contador X / 30', async () => {
    const { default: EarlyAccessControlAdmin } = await import('@/components/admin/EarlyAccessControlAdmin');
    render(<EarlyAccessControlAdmin />);
    expect(screen.getByText('Early Access: bloqueos y cofundadores')).toBeTruthy();
    expect(screen.getAllByRole('switch')).toHaveLength(6);
    expect(screen.getByText('Producción (Cooperativa eG)')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Pionero Uno')).toBeTruthy());
    expect(screen.getByText('1 / 30 cofounders')).toBeTruthy();
    expect(rpcMock).toHaveBeenCalledWith('admin_list_cofounder_waitlist');
  });

  it('toggle de sección guarda section_locks vía admin_update_system_rule (tranches pasa a false)', async () => {
    const { default: EarlyAccessControlAdmin } = await import('@/components/admin/EarlyAccessControlAdmin');
    render(<EarlyAccessControlAdmin />);
    const switches = screen.getAllByRole('switch');
    fireEvent.click(switches[0]);
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith('admin_update_system_rule', expect.objectContaining({
        p_key: 'section_locks',
        p_json: expect.objectContaining({ tranches: false, trueque: true, wallet_monetary: true }),
      }));
    });
  });

  it('pasar a producción exige confirmación explícita antes de llamar a phase_mode', async () => {
    const { default: EarlyAccessControlAdmin } = await import('@/components/admin/EarlyAccessControlAdmin');
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<EarlyAccessControlAdmin />);
    fireEvent.click(screen.getByText('Producción (Cooperativa eG)'));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(rpcMock).not.toHaveBeenCalledWith('admin_update_system_rule', expect.objectContaining({ p_key: 'phase_mode' }));

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByText('Producción (Cooperativa eG)'));
    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith('admin_update_system_rule', expect.objectContaining({ p_key: 'phase_mode', p_json: 'production' }));
    });
    confirmSpy.mockRestore();
  });

  it('AdminDashboard monta la pestaña coop_ea1 con EarlyAccessControlAdmin', () => {
    const src = read('src/components/admin/AdminDashboard.jsx');
    expect(src).toContain("import('@/components/admin/EarlyAccessControlAdmin')");
    expect(src).toContain("'coop_ea1'");
    expect(src).toContain("t('ea1.tab'");
  });
});

describe('EA1 — Locales: paridad exacta ea1.* en 4 idiomas y 0 §', () => {
  const langs = ['es', 'de', 'en', 'fr'];
  const flat = (o, pfx = '', out = {}) => {
    for (const [k, v] of Object.entries(o)) {
      const p = pfx ? `${pfx}.${k}` : k;
      if (v && typeof v === 'object') flat(v, p, out); else out[p] = v;
    }
    return out;
  };

  it('las claves ea1.* existen en los 4 idiomas con los mismos nombres y sin §', () => {
    const maps = {};
    for (const lang of langs) maps[lang] = flat(JSON.parse(read(`src/locales/${lang}.json`)));
    const ea1Keys = Object.keys(maps.es).filter((k) => k.startsWith('ea1.'));
    expect(ea1Keys.length).toBeGreaterThan(30);
    for (const lang of langs) {
      for (const k of ea1Keys) {
        expect(typeof maps[lang][k], `${lang}:${k}`).toBe('string');
        expect(maps[lang][k].includes('§'), `${lang}:${k}`).toBe(false);
      }
    }
  });
});
