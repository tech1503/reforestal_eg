import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/customSupabaseClient';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import {
  Search, Loader2, RefreshCw, UserCog, Gift, Sprout, CreditCard, Ban, CheckCircle2, Trash2, Unlock, Award, UserX, AlertTriangle,
} from 'lucide-react';
import AdminPanelHint from '@/components/admin/AdminPanelHint';

const inputCls = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground focus:border-gold focus:outline-none';
const labelCls = 'block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1';

const GIFT_TYPES = [
  { value: 'POINTS_SELF_REBATE', labelKey: 'phase10.users.gift_self' },
  { value: 'POINTS_NETWORK_BOUNTY', labelKey: 'phase10.users.gift_bounty' },
  { value: 'LAND_DOLLAR_CREDITS', labelKey: 'phase10.users.gift_ld' },
  { value: 'RESERVED_DM2', labelKey: 'phase10.users.gift_dm2' },
];

const PLANS = ['explorador', 'guardian', 'campeon', 'paladin'];

/**
 * FASE 10 — Centro de Gestión Directa de Usuarios (Super Admin).
 *
 * Buscador de usuarios con ficha detallada y acciones directas auditadas:
 *  - Estado de cuenta: SUSPEND / ENABLE / SOFT_DELETE (admin_set_user_status)
 *  - Regalos y puntos: admin_grant_user_gift (puntos, créditos LD, dm²)
 *  - Misiones: UNLOCK / COMPLETE_AND_REWARD (admin_grant_user_mission)
 *  - Estado cooperativo: ACTIVATE / DEACTIVATE (admin_manage_user_subscription → profiles.coop_membership_status)
 * Cada botón explica qué ejecuta (title + guía bajo el formulario).
 */
const Phase10UserSuperAdmin = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [missions, setMissions] = useState([]);
  // C4 — ficha 360° FGO (0 subscriptions / ic_ledger / user_xp)
  const [fgo, setFgo] = useState({ shares: [], tranches: [], lots: [] });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(null);

  // formularios
  const [reason, setReason] = useState('');
  const [giftType, setGiftType] = useState('POINTS_SELF_REBATE');
  const [giftAmount, setGiftAmount] = useState(100);
  const [missionId, setMissionId] = useState('');
  const [missionMode, setMissionMode] = useState('UNLOCK');
  const [subAction, setSubAction] = useState('ACTIVATE');
  const [planCode, setPlanCode] = useState('explorador');
  // EA13 — confirmación explícita inline para el borrado duro GoBD-safe
  const [hardDeleteConfirm, setHardDeleteConfirm] = useState(false);

  const search = useCallback(async () => {
    const q = query.trim();
    if (q.length < 2) { setResults([]); return; }
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, email, name, nickname, referral_code, role, membership_stage, coop_membership_status, xp, is_suspended, prepaid_ld_credits, created_at')
        .or(`email.ilike.%${q}%,name.ilike.%${q}%,nickname.ilike.%${q}%,referral_code.ilike.%${q}%`)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) throw error;
      setResults(data || []);
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
    } finally {
      setLoading(false);
    }
  }, [query, toast, t]);

  const openUser = useCallback(async (u) => {
    setSelected(u);
    setReason('');
    setHardDeleteConfirm(false);
    try {
      // C4 — ficha 360° FGO: participaciones, tramos y lotes P (0 tablas legacy)
      const [m, sh, tr, lo] = await Promise.all([
        supabase.from('genesis_missions').select('id, title, status, level, impact_credit_reward, referrer_reward').eq('status', 'active').order('level').order('title').limit(100),
        supabase.from('member_share_register').select('id, shares_delta, nominal_eur, agio_eur, payment_source, created_at').eq('user_id', u.id).order('created_at', { ascending: false }).limit(10),
        supabase.from('participation_tranches').select('id, status, duration_months, shares_count, locked_agio_per_share, created_at').eq('user_id', u.id).order('created_at', { ascending: false }).limit(10),
        supabase.from('p_lots').select('id, micro_p_remaining, state, source_type, earned_at').eq('user_id', u.id).order('earned_at', { ascending: false }).limit(10),
      ]);
      if (!m.error) setMissions(m.data || []);
      setFgo({
        shares: sh.error ? [] : (sh.data || []),
        tranches: tr.error ? [] : (tr.data || []),
        lots: lo.error ? [] : (lo.data || []),
      });
    } catch (e) {
      console.warn('[Phase10UserSuperAdmin]', e?.message || e);
    }
  }, []);

  const rpc = async (name, params, busyKey) => {
    setBusy(busyKey);
    try {
      const { data, error } = await supabase.rpc(name, params);
      if (error) throw error;
      toast({ title: t('phase10.users.ok', 'Acción ejecutada y auditada'), description: `${name} → ${JSON.stringify(data).slice(0, 140)}` });
      // EA13 — tras el borrado duro se refresca el listado (el usuario ya no existe)
      if (name === 'admin_hard_delete_user' && data?.ok) {
        setSelected(null);
        setResults([]);
        setQuery('');
        setHardDeleteConfirm(false);
        return data;
      }
      if (selected) await openUser(selected);
      return data;
    } catch (e) {
      toast({ variant: 'destructive', title: t('phase9.common.error', 'Error'), description: e.message });
      return null;
    } finally {
      setBusy(null);
    }
  };

  // EA13 — «Eliminar usuario»: borrado duro con resguardo legal GoBD/eG.
  // El RPC aborta si el usuario tiene tramos/participaciones o actas GoBD.
  const handleHardDelete = () => {
    if (!selected) return;
    rpc('admin_hard_delete_user', {
      p_target_user_id: selected.id,
      p_reason: reason.trim() || 'admin_reset',
    }, 'HARD_DELETE');
  };

  const userActions = selected ? [
    {
      key: 'SUSPEND', icon: Ban, variant: 'outline',
      labelKey: 'phase10.users.suspend', hintKey: 'phase10.users.suspend_hint',
      fn: () => rpc('admin_set_user_status', { p_target_user_id: selected.id, p_action: 'SUSPEND', p_reason: reason }, 'SUSPEND'),
    },
    {
      key: 'ENABLE', icon: CheckCircle2, variant: 'outline',
      labelKey: 'phase10.users.enable', hintKey: 'phase10.users.enable_hint',
      fn: () => rpc('admin_set_user_status', { p_target_user_id: selected.id, p_action: 'ENABLE', p_reason: reason }, 'ENABLE'),
    },
    {
      key: 'SOFT_DELETE', icon: Trash2, variant: 'outline',
      labelKey: 'phase10.users.soft_delete', hintKey: 'phase10.users.soft_delete_hint',
      fn: () => rpc('admin_set_user_status', { p_target_user_id: selected.id, p_action: 'SOFT_DELETE', p_reason: reason }, 'SOFT_DELETE'),
    },
  ] : [];

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-xl font-bold flex items-center gap-2 text-foreground">
          <UserCog className="text-gold" /> {t('phase10.users.title', 'Gestión directa de usuarios, regalos, misiones y estado cooperativo')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t('phase10.users.sub', 'Busca un socio por email/nombre/apodo y actúa sobre su cuenta: estado, regalos de puntos/Land-Dollars/dm², misiones y estado cooperativo (ficha 360° FGO). Todo vía RPCs admin_* auditados.')}
        </p>
      </div>

      <AdminPanelHint text={t('phase10.users.hint', 'Ninguna acción borra datos: suspender bloquea el acceso operativo, la baja anonimizada (SOFT_DELETE) limpia los datos personales conforme DSGVO manteniendo intacta la contabilidad cooperativa, y los regalos y misiones se acreditan por los canales oficiales FGO (lotes de Puntos y XP del perfil), auditados en el libro de administración.')} />

      {/* Buscador */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            className={`${inputCls} pl-9`}
            placeholder={t('phase10.users.search_ph', 'Buscar por email, nombre o apodo… (mín. 2 caracteres)')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') search(); }}
          />
        </div>
        <Button onClick={search} disabled={loading || query.trim().length < 2}
          title={t('phase10.users.search_hint', 'Busca en profiles por email, nombre, apodo o código de referido (solo admin vía RLS).')}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4 mr-1" />}
          {t('phase10.users.search', 'Buscar')}
        </Button>
      </div>

      {/* Resultados */}
      {results.length > 0 && (
        <div className="rounded-xl border border-border bg-card divide-y divide-border">
          {results.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => openUser(u)}
              className={`w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50 ${selected?.id === u.id ? 'bg-muted/60' : ''}`}
            >
              <span className="font-mono text-xs text-muted-foreground w-20 shrink-0">{String(u.id).slice(0, 8)}…</span>
              <span className="font-bold text-sm text-foreground truncate">{u.name || u.nickname || '—'}</span>
              <span className="text-xs text-muted-foreground truncate flex-1">{u.email}</span>
              {u.nickname && <Badge variant="outline" className="text-[9px] font-mono">@{u.nickname}</Badge>}
              {u.is_suspended && <Badge className="bg-red-500/15 text-red-600 dark:text-red-300 border border-red-500/30 text-[9px] font-black uppercase">{t('phase10.users.suspended', 'suspendido')}</Badge>}
              {u.role === 'admin' && <Badge className="bg-gold/20 text-gold border border-gold/40 text-[9px] font-black uppercase">admin</Badge>}
            </button>
          ))}
        </div>
      )}

      {/* Ficha del usuario seleccionado */}
      {selected && (
        <div className="rounded-2xl border border-gold/40 bg-card p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-black text-foreground">{selected.name || '—'} {selected.nickname ? <span className="font-mono text-xs text-gold">@{selected.nickname}</span> : null}</p>
              <p className="text-xs text-muted-foreground">{selected.email} · {selected.membership_stage} · {t('phase10.users.coop_status', 'Estado cooperativo')}: <b>{selected.coop_membership_status || 'PROSPECT'}</b> · XP: {selected.xp ?? 0} · LD prepagados: {selected.prepaid_ld_credits ?? 0}</p>
              <p className="text-[10px] font-mono text-muted-foreground mt-0.5">{selected.id} · ref: {selected.referral_code || '—'}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => { setSelected(null); setResults([]); setQuery(''); }}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> {t('phase10.users.new_search', 'Nueva búsqueda')}
            </Button>
          </div>

          <div>
            <label className={labelCls}>{t('phase10.users.reason', 'Motivo (queda en la auditoría)')}</label>
            <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('phase10.users.reason_ph', 'p. ej.: verificación manual, campaña de lanzamiento…')} />
          </div>

          {/* 1) Estado de cuenta */}
          <section className="rounded-xl border border-border p-4 space-y-2">
            <p className="font-black text-sm text-foreground">{t('phase10.users.status_title', '1 · Estado de la cuenta')}</p>
            <div className="flex flex-wrap gap-2">
              {userActions.map((a) => (
                <Button key={a.key} variant={a.variant} size="sm"
                  title={t(a.hintKey)}
                  disabled={!!busy}
                  onClick={a.fn}>
                  {busy === a.key ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <a.icon className="w-3.5 h-3.5 mr-1" />}
                  {t(a.labelKey)}
                </Button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">{t('phase10.users.status_note', 'SUSPEND bloquea el acceso operativo sin borrar historial · ENABLE la reactiva · SOFT_DELETE anonimiza los datos personales (DSGVO) y desactiva el login, manteniendo intacta la contabilidad cooperativa.')}</p>
          </section>

          {/* 2) Regalos y puntos */}
          <section className="rounded-xl border border-border p-4 space-y-2">
            <p className="font-black text-sm text-foreground flex items-center gap-1.5"><Gift className="w-4 h-4 text-gold" /> {t('phase10.users.gift_title', '2 · Entregar regalos y puntos/bonos')}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <div>
                <label className={labelCls}>{t('phase10.users.gift_type', 'Tipo de regalo')}</label>
                <select className={inputCls} value={giftType} onChange={(e) => setGiftType(e.target.value)}>
                  {GIFT_TYPES.map((g) => <option key={g.value} value={g.value}>{t(g.labelKey)}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('phase10.users.gift_amount', 'Cantidad (P / créditos LD / dm²)')}</label>
                <input type="number" min={1} className={inputCls} value={giftAmount} onChange={(e) => setGiftAmount(e.target.value)} />
              </div>
              <div className="flex items-end">
                <Button size="sm" className="w-full"
                  title={t('phase10.users.gift_hint', 'Acredita el regalo en la contabilidad oficial del usuario (lote de puntos en p_lots/p_ledger_events, créditos Land-Dollar prepagados o dm² reservados) con el motivo indicado, auditado en admin_config_audit_log.')}
                  disabled={!!busy || !(Number(giftAmount) > 0)}
                  onClick={() => rpc('admin_grant_user_gift', { p_target_user_id: selected.id, p_gift_type: giftType, p_amount: Number(giftAmount), p_reason: reason }, 'gift')}>
                  {busy === 'gift' ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Gift className="w-3.5 h-3.5 mr-1" />}
                  {t('phase10.users.gift_send', 'Entregar regalo')}
                </Button>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">{t('phase10.users.gift_note', 'Puntos (propio o bono de red) se anotan como lote en el libro oficial y suben el saldo · créditos LD aumentan sus Land-Dollars prepagados · dm² queda reservado a su nombre.')}</p>
          </section>

          {/* 3) Misiones */}
          <section className="rounded-xl border border-border p-4 space-y-2">
            <p className="font-black text-sm text-foreground flex items-center gap-1.5"><Sprout className="w-4 h-4 text-emerald-500" /> {t('phase10.users.mission_title', '3 · Asignar / desbloquear misiones')}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <div>
                <label className={labelCls}>{t('phase10.users.mission_label', 'Misión del catálogo')}</label>
                <select className={inputCls} value={missionId} onChange={(e) => setMissionId(e.target.value)}>
                  <option value="">—</option>
                  {missions.map((m) => (
                    <option key={m.id} value={m.id}>N{m.level} · {m.title} (+{m.impact_credit_reward ?? 0} P)</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('phase10.users.mission_mode', 'Modo')}</label>
                <select className={inputCls} value={missionMode} onChange={(e) => setMissionMode(e.target.value)}>
                  <option value="UNLOCK">{t('phase10.users.mode_unlock', 'UNLOCK — desbloquear gratis')}</option>
                  <option value="COMPLETE_AND_REWARD">{t('phase10.users.mode_complete', 'COMPLETE_AND_REWARD — marcar completada y acreditar')}</option>
                </select>
              </div>
              <div className="flex items-end gap-2">
                <Button size="sm" variant="outline"
                  title={t('phase10.users.mission_unlock_hint', 'Registra la misión como desbloqueada (gratis) para este usuario en mission_unlock_log.')}
                  disabled={!!busy || !missionId}
                  onClick={() => rpc('admin_grant_user_mission', { p_target_user_id: selected.id, p_mission_id: missionId, p_mode: 'UNLOCK' }, 'munlock')}>
                  {busy === 'munlock' ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Unlock className="w-3.5 h-3.5 mr-1" />}
                  {t('phase10.users.unlock', 'Desbloquear')}
                </Button>
                <Button size="sm"
                  title={t('phase10.users.mission_complete_hint', 'Marca la misión completada (auto-aprobada: acredita sus XP por pilar) y paga sus puntos oficiales (+ eco al padrino si lo define la misión).')}
                  disabled={!!busy || !missionId}
                  onClick={() => rpc('admin_grant_user_mission', { p_target_user_id: selected.id, p_mission_id: missionId, p_mode: 'COMPLETE_AND_REWARD' }, 'mcomplete')}>
                  {busy === 'mcomplete' ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Award className="w-3.5 h-3.5 mr-1" />}
                  {t('phase10.users.complete', 'Completar y recompensar')}
                </Button>
              </div>
            </div>
          </section>

          {/* 4) Estado cooperativo (antes «suscripción»: 0 tabla subscriptions) */}
          <section className="rounded-xl border border-border p-4 space-y-2">
            <p className="font-black text-sm text-foreground flex items-center gap-1.5"><CreditCard className="w-4 h-4 text-gold" /> {t('phase10.users.sub_title', '4 · Estado cooperativo del socio')}</p>
            <p className="text-[11px] text-muted-foreground">
              {t('phase10.users.sub_current', 'Actual:')} <b>{selected.coop_membership_status || 'PROSPECT'}</b> · {t('phase10.users.shares_count', 'participaciones registradas')}: {fgo.shares.reduce((a, s) => a + (Number(s.shares_delta) || 0), 0)} dm² · {t('phase10.users.tranches_count', 'tramos')}: {fgo.tranches.length} · {t('phase10.users.lots_count', 'lotes P activos')}: {fgo.lots.filter((l) => Number(l.micro_p_remaining) > 0).length}
            </p>
            {(fgo.shares.length > 0 || fgo.tranches.length > 0 || fgo.lots.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[10px] text-muted-foreground">
                <div className="rounded-lg border border-border bg-background/60 p-2">
                  <p className="font-black text-foreground mb-1">{t('phase10.users.shares_title', 'Participaciones (member_share_register)')}</p>
                  {fgo.shares.slice(0, 4).map((s) => (
                    <p key={s.id} className="tabular-nums">{Number(s.shares_delta) > 0 ? '+' : ''}{s.shares_delta} dm² · {Number(s.nominal_eur || 0).toFixed(2)} € · {s.payment_source}</p>
                  ))}
                </div>
                <div className="rounded-lg border border-border bg-background/60 p-2">
                  <p className="font-black text-foreground mb-1">{t('phase10.users.tranches_title', 'Tramos (participation_tranches)')}</p>
                  {fgo.tranches.slice(0, 4).map((t2) => (
                    <p key={t2.id} className="tabular-nums">{t2.shares_count} dm² · {t2.duration_months} m · {t2.status}</p>
                  ))}
                </div>
                <div className="rounded-lg border border-border bg-background/60 p-2">
                  <p className="font-black text-foreground mb-1">{t('phase10.users.lots_title', 'Lotes de Puntos (p_lots)')}</p>
                  {fgo.lots.slice(0, 4).map((l) => (
                    <p key={l.id} className="tabular-nums">{(Number(l.micro_p_remaining) / 1000).toFixed(0)} P · {l.state} · {l.source_type}</p>
                  ))}
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <div>
                <label className={labelCls}>{t('phase10.users.sub_action', 'Acción')}</label>
                <select className={inputCls} value={subAction} onChange={(e) => setSubAction(e.target.value)}>
                  <option value="ACTIVATE">{t('phase10.users.sub_activate', 'ACTIVATE — activar/cambiar plan')}</option>
                  <option value="DEACTIVATE">{t('phase10.users.sub_deactivate', 'DEACTIVATE — cancelar (con freno vigente)')}</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>{t('phase10.users.sub_plan', 'Plan')}</label>
                <select className={inputCls} value={planCode} onChange={(e) => setPlanCode(e.target.value)} disabled={subAction !== 'ACTIVATE'}>
                  {PLANS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div className="flex items-end">
                <Button size="sm" className="w-full"
                  title={subAction === 'ACTIVATE'
                    ? t('phase10.users.sub_activate_hint', 'Marca al socio como miembro activo de la cooperativa (estado cooperativo ACTIVE_MEMBER); la etiqueta de plan queda solo en la auditoría.')
                    : t('phase10.users.sub_deactivate_hint', 'Inicia el aviso de baja del socio (estado cooperativo NOTICE_GIVEN); la liquidación definitiva sigue el flujo del Consejo.')}
                  disabled={!!busy}
                  onClick={() => rpc('admin_manage_user_subscription', { p_target_user_id: selected.id, p_action: subAction, p_plan_code: subAction === 'ACTIVATE' ? planCode : null, p_reason: reason }, 'sub')}>
                  {busy === 'sub' ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <CreditCard className="w-3.5 h-3.5 mr-1" />}
                  {t('phase10.users.sub_apply', 'Aplicar')}
                </Button>
              </div>
            </div>
          </section>

          {/* 5) EA13 — Eliminar usuario (borrado duro GoBD-safe) con confirmación explícita */}
          <section className="rounded-xl border border-red-400/40 p-4 space-y-2">
            <p className="font-black text-sm text-foreground flex items-center gap-1.5"><UserX className="w-4 h-4 text-red-500" /> {t('admin.hard_delete.title', '5 · Eliminar usuario definitivamente')}</p>
            {!hardDeleteConfirm ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline"
                  title={t('admin.hard_delete.btn', 'Eliminar usuario')}
                  disabled={!!busy}
                  onClick={() => setHardDeleteConfirm(true)}>
                  <UserX className="w-3.5 h-3.5 mr-1 text-red-500" />
                  {t('admin.hard_delete.btn', 'Eliminar usuario')}
                </Button>
                <p className="text-[11px] text-muted-foreground">{t('admin.hard_delete.gobd_note', 'Resguardo legal: con tramos/participaciones o actas GoBD el RPC bloquea el borrado y exige la baja legal/anonimización.')}</p>
              </div>
            ) : (
              <div className="rounded-lg border border-red-400/50 bg-red-50 dark:bg-red-950/20 p-3 space-y-2">
                <p className="text-xs font-bold text-red-700 dark:text-red-300 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  {t('admin.hard_delete.desc', 'Vas a borrar de forma permanente a {{email}} y todos sus registros vinculados (Puntos, XP, micelio, misiones, archivos).', { email: selected.email || '' })}
                </p>
                <p className="text-[11px] font-bold text-red-600">{t('admin.hard_delete.cannot_undo', 'Esta acción no se puede deshacer.')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="destructive"
                    disabled={!!busy}
                    onClick={handleHardDelete}>
                    {busy === 'HARD_DELETE' ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <UserX className="w-3.5 h-3.5 mr-1" />}
                    {t('admin.hard_delete.confirm', 'Sí, eliminar definitivamente')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setHardDeleteConfirm(false)}>
                    {t('admin.hard_delete.cancel', 'Cancelar')}
                  </Button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

export default Phase10UserSuperAdmin;
