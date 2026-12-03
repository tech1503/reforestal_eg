import React, { useCallback, useEffect, useState } from 'react';
import SectionIntro from '@/components/sections/SectionIntro';
import XpProgressionPanel from '@/components/sections/XpProgressionPanel';
import { motion } from 'framer-motion';
import { Users, Loader2, Gauge, RefreshCw, Send, Check, XCircle, HeartHandshake, Link2, Radio } from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { supabase } from '@/lib/customSupabaseClient';
import MyzelGiftPanel from '@/components/sections/MyzelGiftPanel';
import LandDollarCard from '@/components/myzel/LandDollarCard';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useToast } from '@/components/ui/use-toast';
import { formatNumber, cn } from '@/lib/utils';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { ruleJson } from '@/utils/phase95SystemConfig';
import { resolveQrCode, fetchPartnerPublicMeta } from '@/services/phygitalService';
import { Input } from '@/components/ui/input';

// ---------------------------------------------------------------
// C3 — Mi Red: micelio P2P simétrico horizontal (mycelium_edges).
//      Cero jerarquía, cero promesas sobre participaciones de terceros:
//      todas las conexiones directas valen lo mismo.
// ---------------------------------------------------------------
const ReferralSection = () => {
  const { user, profile, loading: authLoading } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { userTier, loading: financialLoading } = useFinancial();
  const { config } = useSystemConfig();

  // C3/R4-B — micelio P2P simétrico + permeabilidad (flags vivos desde ui_feature_flags)
  const r4Flags = ruleJson(config, 'ui_feature_flags', {}) || {};
  const p2pEnabled = r4Flags.fgo_symmetric_myzel_enabled !== false;
  const [p2p, setP2p] = useState({ edges: [], handles: {}, perm: 1, maxG1: null, loading: true });
  const [peerInput, setPeerInput] = useState('');
  const [p2pBusy, setP2pBusy] = useState('');
  // S3 — resumen XP/progresión (tabla de niveles + puntos no captados por permeabilidad < 100 %)
  const [xpSummary, setXpSummary] = useState(null);

  const fetchXpSummary = useCallback(async () => {
    if (!user?.id) return;
    try {
      const { data, error } = await supabase.rpc('get_user_xp_and_progression_summary');
      if (!error && data?.ok) setXpSummary(data);
    } catch (err) {
      console.warn('[S3 xp summary]', err?.message || err);
    }
  }, [user?.id]);

  const fetchP2P = useCallback(async () => {
    if (!user?.id) return;
    try {
      const [permRes, maxRes, edgesRes] = await Promise.all([
        supabase.rpc('get_myzel_permeability', { p_user_id: user.id }),
        supabase.rpc('get_max_degree1_contacts', { p_user_id: user.id }),
        supabase.from('mycelium_edges').select('id,user_low_id,user_high_id,origin,status,activated_at').or(`user_low_id.eq.${user.id},user_high_id.eq.${user.id}`),
      ]);
      const edges = Array.isArray(edgesRes.data) ? edgesRes.data : [];
      const peerIds = [...new Set(edges.map((e) => (e.user_low_id === user.id ? e.user_high_id : e.user_low_id)))];
      const handles = {};
      await Promise.all(peerIds.map(async (pid) => {
        const meta = await fetchPartnerPublicMeta(pid).catch(() => null);
        handles[pid] = meta?.nickname ? `@${meta.nickname}` : (((meta?.name || '').split(' ')[0]) || 'socio');
      }));
      setP2p({
        edges,
        handles,
        perm: permRes.error ? 1 : Number(permRes.data ?? 1),
        maxG1: maxRes.error ? null : Number(maxRes.data),
        loading: false,
      });
    } catch (err) {
      console.warn('[C3 Myzel P2P]', err?.message || err);
      setP2p((p) => ({ ...p, loading: false }));
    }
  }, [user?.id]);

  const handleRefreshActivity = async () => {
    if (p2pBusy) return;
    setP2pBusy('refresh');
    try {
      const { data, error } = await supabase.rpc('refresh_myzel_activity', { p_mission_code: 'daily_refresh' });
      if (error) throw error;
      toast({
        title: t('r4.myzel.perm_refreshed', 'Micelio al 100 % de nuevo'),
        description: t('r4.myzel.perm_refreshed_desc', '+{{xp}} XP con tu multiplicador activo. Solo XP, nunca Puntos.', { xp: data?.xp_awarded ?? 10 }),
        className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]',
      });
      await fetchP2P();
      await fetchXpSummary();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.myzel.err', 'No se pudo completar la acción'), description: err?.message || String(err) });
    } finally {
      setP2pBusy('');
    }
  };

  const handleRequestPeer = async () => {
    const code = peerInput.trim().replace(/^@/, '');
    if (!code || p2pBusy) return;
    setP2pBusy('request');
    try {
      const res = await resolveQrCode(code).catch(() => null);
      const targetId = res?.user_id || (/^[0-9a-f-]{36}$/i.test(code) ? code : null);
      if (!targetId) throw new Error('TARGET_NOT_FOUND');
      const { error } = await supabase.rpc('request_peer_connection', { p_target_user_id: targetId });
      if (error) throw error;
      toast({ title: t('r4.myzel.req_sent', 'Solicitud de conexión enviada'), className: 'bg-[#1A1612] border-[#A3C9A8]/40 text-[#F4F1EA]' });
      setPeerInput('');
      await fetchP2P();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.myzel.err', 'No se pudo completar la acción'), description: err?.message || String(err) });
    } finally {
      setP2pBusy('');
    }
  };

  const handleRespond = async (edgeId, accept) => {
    if (p2pBusy) return;
    setP2pBusy(edgeId);
    try {
      const { error } = await supabase.rpc('respond_peer_connection', { p_edge_id: edgeId, p_accept: accept });
      if (error) throw error;
      await fetchP2P();
    } catch (err) {
      toast({ variant: 'destructive', title: t('r4.myzel.err', 'No se pudo completar la acción'), description: err?.message || String(err) });
    } finally {
      setP2pBusy('');
    }
  };

  // C3 — realtime + foco sobre mycelium_edges (y resumen XP)
  useEffect(() => {
    if (!user?.id) return undefined;
    if (p2pEnabled) { fetchP2P(); fetchXpSummary(); }
    const onFocus = () => { if (p2pEnabled) { fetchP2P(); fetchXpSummary(); } };
    window.addEventListener('focus', onFocus);
    const channel = supabase
      .channel(`c3_myzel_p2p_${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mycelium_edges' }, fetchP2P)
      // C6 — refresco cuando /admin actualiza system_rules_config (la curva de
      // permeabilidad vive ahí y alimenta get_myzel_permeability en vivo)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_rules_config' }, fetchP2P)
      .subscribe();
    return () => { window.removeEventListener('focus', onFocus); supabase.removeChannel(channel); };
  }, [user?.id, fetchP2P, fetchXpSummary, p2pEnabled]);

  if (authLoading || (financialLoading && !user)) {
    return <div className="space-y-6 p-4"><Skeleton className="h-10 w-64 rounded-full" /></div>;
  }

  // Red P2P simétrica (sin jerarquías: todas las aristas son iguales)
  const activeEdges = p2p.edges.filter((e) => e.status === 'ACTIVE');
  const pendingEdges = p2p.edges.filter((e) => e.status === 'PENDING');
  const peerOf = (e) => (e.user_low_id === user?.id ? e.user_high_id : e.user_low_id);
  const permPct = Math.max(0, Math.min(100, Math.round(Number(p2p.perm) * 100)));
  // S3 — puntos no captados en los últimos 7 días por permeabilidad < 100 %
  const missedP = Number(xpSummary?.missed_p_last_7d) || 0;

  return (
    <div className="space-y-8 pb-10">
      <SectionIntro id="myzel" />
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="text-center">
        <h2 className="text-3xl font-bold text-[#053127] dark:text-[#c2d2c1] mb-3">{t('c3.myzel.title', 'Mi Red — micelio entre iguales')}</h2>
        {userTier && <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-[#5b8370]/10 text-[#5b8370] border border-[#5b8370]/20">{userTier.name}</span>}
        <p className="text-muted-foreground max-w-2xl mx-auto mt-2">
          {t('c3.myzel.subtitle', 'Conexiones directas sin jerarquías: cada conexión vale lo mismo y tu permeabilidad ({{perm}} %) decide cuánto se refleja la actividad de tu red en ti.', { perm: permPct })}
        </p>
      </motion.div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {[
          { title: t('r4.myzel.stat_allies', 'Aliados directos'), value: `${activeEdges.length}${p2p.maxG1 !== null ? ` / ${p2p.maxG1}` : ''}`, icon: Users },
          // C6 — KPI superior lee EXACTAMENTE el mismo valor dinámico de
          // get_myzel_permeability que alimenta la barra inferior (permPct),
          // sin ningún número hardcodeado
          { title: t('r4.myzel.stat_perm', 'Permeabilidad del micelio'), value: permPct, suffix: ' %', icon: Gauge },
          { title: t('c3.myzel.stat_pending', 'Solicitudes pendientes'), value: pendingEdges.length, icon: Radio },
        ].map((stat, index) => {
          const Icon = stat.icon;
          return (
            <motion.div key={stat.title} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.1 }} className="bg-card rounded-xl p-6 shadow-sm border border-border">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-muted-foreground text-sm font-medium uppercase tracking-wide">{stat.title}</p>
                  <p className="text-3xl font-black text-gradient-gold drop-shadow-md mt-1 tabular-nums">
                    {p2p.loading ? <Loader2 className="h-6 w-6 animate-spin text-[#5b8370]" /> : <span>{typeof stat.value === 'number' ? formatNumber(stat.value) : stat.value}{stat.suffix || ''}</span>}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-muted"><Icon className="w-6 h-6 text-emerald-600 dark:text-[#A3C9A8]" /></div>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* C3/R4-B — Red P2P simétrica + permeabilidad del micelio */}
      {p2pEnabled && (
        <section aria-labelledby="r4-p2p" className="rounded-2xl border border-border bg-card p-5 md:p-6 shadow-sm">
          <p id="r4-p2p" className="text-[10px] font-black uppercase tracking-[0.22em] text-[#5b8370] dark:text-[#A3C9A8] mb-1 inline-flex items-center gap-1.5">
            <Link2 size={12} /> {t('r4.myzel.p2p_overline', 'Micelio entre iguales')}
          </p>
          <h3 className="text-xl font-extrabold text-[#1A1612] dark:text-[#F4F1EA] mb-1">{t('r4.myzel.p2p_title', 'Tu red directa, sin jerarquías')}</h3>
          <p className="text-xs text-muted-foreground mb-4">
            {t('r4.myzel.p2p_sub', 'Todas las conexiones valen lo mismo: no hay aliados de nivel superior ni inferior, solo conexiones directas entre socios.')}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
            <div className="rounded-2xl border border-border bg-muted/20 p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1.5">
                <Users size={12} /> {t('r4.myzel.stat_allies', 'Aliados directos')}
              </p>
              <p className="text-3xl font-black mt-1 tabular-nums text-[#1A1612] dark:text-[#F4F1EA]">
                {activeEdges.length}
                {p2p.maxG1 !== null && <span className="text-base font-bold text-muted-foreground"> / {p2p.maxG1}</span>}
              </p>
              <p className="text-[10px] text-muted-foreground mt-1">{t('r4.myzel.stat_limit', 'Tope de aliados directos según tu nivel XP actual.')}</p>
              {p2p.maxG1 !== null && activeEdges.length >= p2p.maxG1 && (
                <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-1">
                  {t('r4.myzel.limit_reached', 'Has llegado al tope de tu nivel; al subir de nivel XP tu red puede crecer.')}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-border bg-muted/20 p-4 md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1.5">
                  <Gauge size={12} /> {t('r4.myzel.stat_perm', 'Permeabilidad del micelio')}
                </p>
                <span className="text-sm font-black tabular-nums">{permPct} %</span>
              </div>
              <Progress value={permPct} className="h-2 mt-2" indicatorClassName="bg-gradient-to-r from-[#2E4F3E] to-[#A3C9A8]" />
              <p className="text-[10px] text-muted-foreground mt-1.5">
                {t('r4.myzel.perm_hint', 'Días 0–7 al 100 %; a partir del día 8 sin actividad, baja poco a poco.')}
              </p>
              {permPct < 100 && missedP > 0 && (
                <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-1.5">
                  {t('s3.missed.notice', 'Con 1 breve actualización habrías recibido {{p}} P adicionales en los últimos 7 días.', { p: formatNumber(missedP) })}
                </p>
              )}
              {permPct < 100 && (
                <Button type="button" size="sm" onClick={handleRefreshActivity} disabled={!!p2pBusy} className="mt-2 h-8 bg-gradient-gold-brand text-[#063127] font-black hover:brightness-110">
                  {p2pBusy === 'refresh' ? <Loader2 size={12} className="mr-1.5 animate-spin" /> : <RefreshCw size={12} className="mr-1.5" />}
                  {t('r4.myzel.perm_refresh', 'Actividad diaria · volver al 100 %')}
                </Button>
              )}
            </div>
          </div>

          {/* Solicitar conexión directa */}
          <div className="flex flex-wrap gap-2 mb-5">
            <Input
              value={peerInput}
              onChange={(e) => setPeerInput(e.target.value)}
              placeholder={t('r4.myzel.req_ph', 'Handle o código del socio (p. ej. @nombre)')}
              className="h-9 max-w-xs text-xs"
            />
            <Button type="button" onClick={handleRequestPeer} disabled={!peerInput.trim() || !!p2pBusy} className="h-9 bg-[#2E4F3E] text-[#F4F1EA] font-black text-xs hover:bg-[#A3C9A8] hover:text-[#1A1612]">
              {p2pBusy === 'request' ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Send size={13} className="mr-1.5" />}
              {t('r4.myzel.req_button', 'Enviar solicitud')}
            </Button>
          </div>

          {/* Conexiones activas (lista horizontal, todas iguales) */}
          {activeEdges.length > 0 && (
            <div className="mb-4">
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground mb-2">{t('r4.myzel.active_title', 'Conexiones activas')}</p>
              <div className="flex flex-wrap gap-2">
                {activeEdges.map((e) => (
                  <span key={e.id} className="inline-flex items-center gap-1.5 rounded-full border border-[#A3C9A8]/50 bg-[#A3C9A8]/10 px-3 py-1.5 text-[11px] font-bold text-[#2E4F3E] dark:text-[#A3C9A8]">
                    <HeartHandshake size={12} /> {p2p.handles[peerOf(e)] || 'socio'}
                    <span className="text-[9px] font-semibold text-muted-foreground">
                      {e.origin === 'INVITE' ? t('r4.myzel.origin_invite', 'por invitación') : t('r4.myzel.origin_peer', 'conexión directa')}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
          {!p2p.loading && activeEdges.length === 0 && pendingEdges.length === 0 && (
            <p className="text-xs text-muted-foreground border border-dashed border-border rounded-2xl p-4 mb-4 text-center">
              {t('r4.myzel.empty', 'Aún no tienes conexiones directas: invita a un socio o envía una solicitud arriba.')}
            </p>
          )}

          {/* Solicitudes pendientes */}
          {pendingEdges.length > 0 && (
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground mb-2">{t('r4.myzel.pending_title', 'Solicitudes de conexión pendientes')}</p>
              <div className="space-y-2">
                {pendingEdges.map((e) => (
                  <div key={e.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border bg-muted/30 px-4 py-2.5">
                    <span className="bio-pulse-dot h-2.5 w-2.5 rounded-full bg-[#cf9c2a] shrink-0" />
                    <span className="text-xs font-bold">{p2p.handles[peerOf(e)] || 'socio'}</span>
                    <span className="text-[10px] text-muted-foreground">{t('r4.myzel.waiting', 'Esperando respuesta')}</span>
                    <div className="ml-auto flex gap-2">
                      <Button type="button" size="sm" onClick={() => handleRespond(e.id, true)} disabled={!!p2pBusy} className="h-7 bg-[#2E4F3E] text-[#F4F1EA] text-[10px] font-black hover:bg-[#A3C9A8] hover:text-[#1A1612]">
                        <Check size={12} className="mr-1" /> {t('r4.myzel.accept', 'Aceptar')}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => handleRespond(e.id, false)} disabled={!!p2pBusy} className="h-7 text-[10px] font-black border-rose-400/40 text-rose-500 hover:bg-rose-500/10">
                        <XCircle size={12} className="mr-1" /> {t('r4.myzel.reject', 'Rechazar')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* S3 — Tabla de Progresión de Niveles XP + aviso de permeabilidad */}
      {p2pEnabled && <XpProgressionPanel summary={xpSummary} onRefreshed={fetchXpSummary} />}

      {/* Fase 4 — Tarjeta Land-Dollar + Panel de aportes Myzel */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="mt-8">
        <LandDollarCard />
      </motion.div>
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="mt-8">
        <MyzelGiftPanel />
      </motion.div>
    </div>
  );
};

export default ReferralSection;
