/**
 * FASE R2-B — Panel admin «Agio & Tramos» (reemplaza al catálogo de planes
 * de suscripción Phase95Plans, deprecado por el corte FGO).
 *
 *  - Publica nuevas versiones de Agio vía admin_insert_agio_config
 *    (histórico con valid_from; el tramo fija el Agio al crearse).
 *  - Listado/buscador de tramos gestionados (desde admin_config_audit_log,
 *    legible por admins) + búsqueda manual por tranche_id para aplicar:
 *      · Härtefall-Stundung → admin_grant_hardship_pause(p_tranche_id, p_months)
 *      · Kulanz-Flag        → admin_set_tranche_kulanz(p_tranche_id, p_kulanz)
 *  Cada control lleva su explicación de impacto (claves phase9.agio.impact_*).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Landmark, Loader2, RefreshCw, Save, PauseCircle, ShieldCheck, Search, History } from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const inputCls = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-gold focus:outline-none';
const ALL_MONTHS = [1, 3, 6, 12, 24, 30];

const AgioAndTranchesAdmin = () => {
  const { t } = useTranslation();
  const { toast } = useToast();

  // --- Sección Agio ---
  const [agio, setAgio] = useState(null);
  const [agioHistory, setAgioHistory] = useState([]);
  const [form, setForm] = useState({
    agio: '0.002500', entry: '0.000000', discount: '10', months: [1, 3, 6], validFrom: '',
  });
  const [savingAgio, setSavingAgio] = useState(false);

  // --- Sección Tramos ---
  const [auditRows, setAuditRows] = useState([]);
  const [search, setSearch] = useState('');
  const [trancheId, setTrancheId] = useState('');
  const [pauseMonths, setPauseMonths] = useState(1);
  const [kulanz, setKulanzFlag] = useState(true);
  const [busy, setBusy] = useState('');

  const loadAgio = useCallback(async () => {
    const { data, error } = await supabase.rpc('get_active_agio_config', {});
    if (!error && data?.ok) setAgio(data);
  }, []);

  const loadAudit = useCallback(async () => {
    const { data, error } = await supabase
      .from('admin_config_audit_log')
      .select('id, entity_type, entity_key, old_value, new_value, created_at')
      .in('entity_type', ['agio_config', 'tranche_hardship_pause', 'tranche_kulanz'])
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: error.message });
      return;
    }
    setAuditRows(data || []);
    setAgioHistory((data || []).filter((r) => r.entity_type === 'agio_config'));
  }, [toast, t]);

  useEffect(() => {
    loadAgio();
    loadAudit();
    const ch = supabase.channel('admin_agio_tranches')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_config_audit_log' }, () => { loadAudit(); loadAgio(); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [loadAgio, loadAudit]);

  const toggleMonth = (m) => {
    setForm((f) => ({
      ...f,
      months: f.months.includes(m) ? f.months.filter((x) => x !== m) : [...f.months, m].sort((a, b) => a - b),
    }));
  };

  const publishAgio = async () => {
    setSavingAgio(true);
    try {
      const agioVal = Number(form.agio);
      const entryVal = Number(form.entry);
      const discVal = Number(form.discount);
      if (!(agioVal >= 0) || Number.isNaN(agioVal)) throw new Error('AGIO_INVALID');
      if (!(entryVal >= 0) || Number.isNaN(entryVal)) throw new Error('ENTRY_AGIO_INVALID');
      if (!(discVal >= 5 && discVal <= 10)) throw new Error('DISCOUNT_PCT_INVALID: 5-10');
      if (!form.months.length) throw new Error('OPEN_MONTHS_REQUIRED');
      const { error } = await supabase.rpc('admin_insert_agio_config', {
        p_agio_per_share_eur: agioVal,
        p_entry_agio_eur: entryVal,
        p_aktiven_agio_discount_pct: discVal,
        p_open_tranche_months: form.months,
        p_valid_from: form.validFrom ? new Date(form.validFrom).toISOString() : null,
      });
      if (error) throw error;
      toast({ title: t('phase9.common.saved', 'Guardado correctamente'), description: t('phase9.agio.saved_desc', 'Nueva versión de Agio publicada (queda auditada).') });
      setForm((f) => ({ ...f, validFrom: '' }));
      await Promise.all([loadAgio(), loadAudit()]);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setSavingAgio(false);
    }
  };

  const trancheAuditRows = useMemo(() => {
    const rows = auditRows.filter((r) => r.entity_type !== 'agio_config');
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => String(r.entity_key || '').toLowerCase().includes(q));
  }, [auditRows, search]);

  const grantHardship = async (id) => {
    const tid = (id || trancheId || '').trim();
    if (!tid) { toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: 'TRANCHE_ID_REQUIRED' }); return; }
    setBusy(`pause:${tid}`);
    try {
      const { error } = await supabase.rpc('admin_grant_hardship_pause', { p_tranche_id: tid, p_months: Number(pauseMonths) || 1 });
      if (error) throw error;
      toast({ title: t('phase9.agio.applied', 'Aplicado'), description: t('phase9.agio.hardship_done', 'Härtefall-Stundung aplicada al tramo.') });
      await loadAudit();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setBusy('');
    }
  };

  const applyKulanz = async (id, value) => {
    const tid = (id || trancheId || '').trim();
    if (!tid) { toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: 'TRANCHE_ID_REQUIRED' }); return; }
    setBusy(`kulanz:${tid}`);
    try {
      const { error } = await supabase.rpc('admin_set_tranche_kulanz', { p_tranche_id: tid, p_kulanz: value });
      if (error) throw error;
      toast({ title: t('phase9.agio.applied', 'Aplicado'), description: t('phase9.agio.kulanz_done', 'Kulanz-Flag actualizado en el tramo.') });
      await loadAudit();
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-6">
      <AdminPanelHint text={t('phase10.hints.agio_tranches', 'Agio & Tramos FGO: publica versiones de Agio (6 decimales) y gestiona tramos en mora con Härtefall-Stundung o Kulanz. Todo queda en admin_config_audit_log.')} />

      {/* ============ SECCIÓN 1 — AGIO VIGENTE + PUBLICAR NUEVA VERSIÓN ============ */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
              <Landmark className="text-gold" /> {t('phase9.agio.title', 'Agio vigente (get_active_agio_config)')}
            </h3>
            <p className="text-sm text-muted-foreground">{t('phase9.agio.sub', 'El Agio se fija por tramo al crearse; los cambios aquí solo afectan a tramos nuevos.')}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => { loadAgio(); loadAudit(); }}>
            <RefreshCw className="w-4 h-4" /> {t('phase9.common.refresh', 'Actualizar')}
          </Button>
        </div>

        {agio && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm rounded-lg border border-gold/20 bg-gold/5 p-3">
            <div><p className="text-[10px] font-bold uppercase text-muted-foreground">Agio/Anteil</p><p className="font-black tabular-nums">€{Number(agio.agio_per_share_eur).toFixed(6)}</p></div>
            <div><p className="text-[10px] font-bold uppercase text-muted-foreground">Eintritts-Agio</p><p className="font-black tabular-nums">€{Number(agio.entry_agio_eur).toFixed(6)}</p></div>
            <div><p className="text-[10px] font-bold uppercase text-muted-foreground">Aktiven-Rabatt</p><p className="font-black tabular-nums">{Number(agio.aktiven_agio_discount_pct).toFixed(2)} %</p></div>
            <div><p className="text-[10px] font-bold uppercase text-muted-foreground">Plazos abiertos</p><p className="font-black tabular-nums">{(agio.open_tranche_months || []).join(', ')} m</p></div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2.5">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.agio.f_agio', 'Agio por participación (€, 6 decimales)')}</label>
              <input type="number" step="0.000001" min="0" className={inputCls} value={form.agio} onChange={(e) => setForm({ ...form, agio: e.target.value })} />
              <p className="text-[11px] text-muted-foreground mt-1">ℹ️ {t('phase9.agio.impact_agio', 'Impacto: fija el Agio garantizado de cada tramo nuevo (se bloquea al crearse el tramo y se separa del nominal como reserva de capital § 39a, 0 % IVA).')}</p>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.agio.f_entry', 'Eintritts-Agio (€)')}</label>
              <input type="number" step="0.000001" min="0" className={inputCls} value={form.entry} onChange={(e) => setForm({ ...form, entry: e.target.value })} />
              <p className="text-[11px] text-muted-foreground mt-1">ℹ️ {t('phase9.agio.impact_entry', 'Impacto: se suma al 1.er aporte obligatorio (0,01 €) que liquida cada socio nuevo; sin él no puede abrirse tramo.')}</p>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.agio.f_discount', 'Descuento Aktiven-Agio Weg B (%) · 5–10')}</label>
              <input type="number" step="0.01" min="5" max="10" className={inputCls} value={form.discount} onChange={(e) => setForm({ ...form, discount: e.target.value })} />
              <p className="text-[11px] text-muted-foreground mt-1">ℹ️ {t('phase9.agio.impact_discount', 'Impacto: porcentaje de descuento del Agio para socios activos por la vía B; el servidor exige 5–10 %.')}</p>
            </div>
          </div>
          <div className="space-y-2.5">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.agio.f_months', 'Plazos abiertos (meses)')}</label>
              <div className="flex flex-wrap gap-2">
                {ALL_MONTHS.map((m) => (
                  <button
                    key={m} type="button" onClick={() => toggleMonth(m)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-black ${form.months.includes(m) ? 'bg-gradient-gold text-[#063127] border-gold' : 'bg-background text-foreground border-border hover:border-gold/50'}`}
                  >
                    {m} m
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">ℹ️ {t('phase9.agio.impact_months', 'Impacto: solo estos plazos pueden suscribirse; la escalera individual (1/3 → 6 → 12 → 24 → 30) se valida además por tramo previo.')}</p>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.agio.f_valid_from', 'Válido desde (opcional)')}</label>
              <input type="datetime-local" className={inputCls} value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} />
              <p className="text-[11px] text-muted-foreground mt-1">ℹ️ {t('phase9.agio.impact_valid_from', 'Impacto: si se indica, la nueva versión entra en vigor en esa fecha (histórico con valid_from); vacío = ahora.')}</p>
            </div>
            <div className="flex justify-end">
              <Button onClick={publishAgio} disabled={savingAgio}>
                {savingAgio ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}
                {t('phase9.agio.publish_cta', 'Publicar nueva versión de Agio')}
              </Button>
            </div>
          </div>
        </div>

        {agioHistory.length > 0 && (
          <div className="border-t border-border pt-3">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5"><History className="w-3.5 h-3.5" /> {t('phase9.agio.history_title', 'Historial de versiones de Agio (auditado)')}</p>
            <ul className="space-y-1 text-xs text-muted-foreground max-h-32 overflow-y-auto custom-scrollbar">
              {agioHistory.map((r) => (
                <li key={r.id} className="font-mono">
                  {new Date(r.created_at).toLocaleString()} · agio €{Number(r.new_value?.agio_per_share_eur ?? 0).toFixed(6)} · plazos [{(r.new_value?.open_tranche_months || []).join(',')}]
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* ============ SECCIÓN 2 — TRAMOS: BÚSQUEDA + HÄRTEFALL-STUNDUNG + KULANZ ============ */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-4">
        <div>
          <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
            <PauseCircle className="text-gold" /> {t('phase9.agio.tranches_title', 'Tramos activos / en mora (IN_DEFAULT) — Härtefall y Kulanz')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('phase9.agio.tranches_sub', 'Busca por tranche_id. El listado muestra los tramos ya intervenidos (auditoría); escribe un ID para actuar sobre cualquier tramo.')}</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.agio.search_ph', 'Buscar tranche_id en auditoría')}</label>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input className={`${inputCls} pl-8`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="…" />
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.agio.tranche_id', 'Tranche ID (manual)')}</label>
            <input className={inputCls} value={trancheId} onChange={(e) => setTrancheId(e.target.value)} placeholder="uuid del tramo" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">{t('phase9.agio.months_ph', 'Meses de stundung')}</label>
            <select className={inputCls} value={pauseMonths} onChange={(e) => setPauseMonths(Number(e.target.value))}>
              {[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{m} m</option>)}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
            <p className="text-xs font-black text-amber-700 dark:text-amber-300 mb-1 flex items-center gap-1.5"><PauseCircle className="w-4 h-4" /> {t('phase9.agio.hardship_cta', 'Härtefall-Stundung (admin_grant_hardship_pause)')}</p>
            <p className="text-[11px] text-muted-foreground mb-2">ℹ️ {t('phase9.agio.impact_hardship', 'Impacto: marca las próximas cuotas como omitidas y pone el tramo en PAUSED sin topes ni cooldown; ideal en mora (IN_DEFAULT) por dificultades.')}</p>
            <Button size="sm" variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300 font-black" onClick={() => grantHardship()} disabled={!!busy}>
              {busy.startsWith('pause') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PauseCircle className="w-3.5 h-3.5 mr-1" />}
              {t('phase9.agio.apply', 'Aplicar stundung')}
            </Button>
          </div>
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <p className="text-xs font-black text-emerald-700 dark:text-emerald-300 mb-1 flex items-center gap-1.5"><ShieldCheck className="w-4 h-4" /> {t('phase9.agio.kulanz_cta', 'Kulanz-Flag (admin_set_tranche_kulanz)')}</p>
            <p className="text-[11px] text-muted-foreground mb-2">ℹ️ {t('phase9.agio.impact_kulanz', 'Impacto: desbloquea la escalera de plazos tras una mora (had_default) para que el socio pueda abrir un nuevo tramo.')}</p>
            <div className="flex items-center gap-2">
              <Switch checked={kulanz} onCheckedChange={setKulanzFlag} />
              <Button size="sm" className="bg-[#2E4F3E] text-[#F4F1EA] font-black" onClick={() => applyKulanz(null, kulanz)} disabled={!!busy}>
                {busy.startsWith('kulanz') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 mr-1" />}
                {kulanz ? t('phase9.agio.kulanz_on', 'Conceder kulanz') : t('phase9.agio.kulanz_off', 'Retirar kulanz')}
              </Button>
            </div>
          </div>
        </div>

        <div className="border-t border-border pt-3">
          <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-2">{t('phase9.agio.audit_list', 'Tramos intervenidos (admin_config_audit_log)')}</p>
          {trancheAuditRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('phase9.agio.empty', 'Sin intervenciones todavía.')}</p>
          ) : (
            <ul className="space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar">
              {trancheAuditRows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-xs">
                  <span className="font-mono font-black text-gold">{String(r.entity_key).slice(0, 8)}…</span>
                  <span className="text-muted-foreground">{r.entity_type === 'tranche_hardship_pause' ? '⏸️ hardship' : '🛡️ kulanz'}</span>
                  <span className="text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span>
                  <span className="flex-1" />
                  <Button size="sm" variant="outline" className="h-7 text-[11px] font-bold" onClick={() => { setTrancheId(r.entity_key); }} disabled={!!busy}>
                    {t('phase9.agio.use_id', 'Usar ID')}
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 text-[11px] font-bold border-amber-500/40 text-amber-700 dark:text-amber-300" onClick={() => grantHardship(r.entity_key)} disabled={!!busy}>
                    <PauseCircle className="w-3 h-3 mr-1" /> {t('phase9.agio.stundung', 'Stundung')}
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 text-[11px] font-bold border-emerald-500/40 text-emerald-700 dark:text-emerald-300" onClick={() => applyKulanz(r.entity_key, true)} disabled={!!busy}>
                    <ShieldCheck className="w-3 h-3 mr-1" /> {t('phase9.agio.kulanz', 'Kulanz')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

export default AgioAndTranchesAdmin;
