import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { useTranslation } from 'react-i18next';
import { Wallet, Coins, Sparkles, Info } from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useFinancial } from '@/contexts/FinancialContext';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { supabase } from '@/lib/customSupabaseClient';
import { formatNumber } from '@/lib/utils';

/**
 * C3 — Panel de Mi Red: saldo de Puntos + aporte anónimo a la caja
 *      comunitaria de bienvenida vía contribute_p_to_welcome_pool.
 *      Sin destinatario, solo XP para el donante (0 Puntos), aviso
 *      informativo anual de 256,00 € (sin citas legales).
 */
const MyzelGiftPanel = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  // Mismo saldo de Puntos que usa el panel principal (motor FGO: get_p_wallet_summary)
  const { impactCredits, refreshFinancials } = useFinancial();
  // EA4 — en early_access no se muestran referencias fiscales en €
  const { isEarlyAccess } = useSystemConfig();

  const puntosDisponibles = Number(impactCredits) || 0;

  const [welcomeAmount, setWelcomeAmount] = useState('');
  const [welcomeLoading, setWelcomeLoading] = useState(false);

  // EA13 — en early_access la sección de Aportes/Regalos queda oculta POR COMPLETO;
  // al cambiar phase_mode a 'production' desde /admin se reactiva automáticamente.
  if (isEarlyAccess) return null;

  const mpp = 1000; // 1 Punto = 1.000 unidades internas (fgo_micro_p_per_p)

  const handleWelcomeContribution = async () => {
    if (!user) return;
    const amount = parseInt(welcomeAmount, 10);
    if (isNaN(amount) || amount <= 0) {
      toast({ variant: 'destructive', title: t('common.error', 'Error'), description: t('myzel.invalid_amount', 'Introduce una cantidad válida.') });
      return;
    }
    setWelcomeLoading(true);
    try {
      // Único RPC del panel: aporte anónimo a la caja de bienvenida (solo XP, 0 Puntos)
      const { data, error } = await supabase.rpc('contribute_p_to_welcome_pool', {
        p_micro_p: Math.round(amount * mpp),
      });
      if (error) throw error;
      toast({
        title: t('c3.gift.ok_title', 'Aporte registrado'),
        // EA4 — en early_access el aviso no menciona € ni límites fiscales
        description: isEarlyAccess
          ? t('ea2.myzel.gift_ok_desc', '+{{xp}} XP y reconocimiento comunitario (0 Puntos).', { xp: data?.xp_awarded ?? amount })
          : t('c3.gift.ok_desc', {
              eur: (data?.pool_eur ?? amount / 100).toFixed(2),
              xp: data?.xp_awarded ?? amount,
              year: Number(data?.year_eur ?? 0).toFixed(2),
              defaultValue: `Aporte de {{eur}} € a la caja de bienvenida. Has recibido +{{xp}} XP (0 Puntos). Este año: {{year}} € de 256,00 €.`,
            }),
      });
      setWelcomeAmount('');
      await refreshFinancials();
    } catch (error) {
      console.error('Error en contribute_p_to_welcome_pool:', error);
      toast({
        variant: 'destructive',
        title: t('c3.gift.err_title', 'No se pudo registrar el aporte'),
        description: error?.message || t('c3.gift.err_desc', 'Error desconocido.'),
      });
    } finally {
      setWelcomeLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5 }}
      className="max-w-3xl mx-auto p-8 bg-gradient-to-br from-[#053127] to-[#5b8370] text-white rounded-xl shadow-xl"
    >
      <h2 className="text-3xl font-bold text-center mb-6">{t('c3.gift.title', 'Mi Red / Aportes')}</h2>
      <p className="text-center mb-6 text-sm">{t('c3.gift.subtitle', 'Tu saldo de Puntos y el aporte anónimo a la caja comunitaria de bienvenida.')}</p>

      <div className="space-y-6">
        {/* ===================== SALDO DE PUNTOS ===================== */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mb-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-gradient-to-br from-emerald-500/30 to-amber-400/20 border border-emerald-400/40 shadow-glow">
                <Wallet className="w-4 h-4 text-emerald-300" />
              </div>
              <h3 className="text-base font-black tracking-tight text-white">
                {t('c3.gift.wallet_title', 'Tu saldo de Puntos')}
              </h3>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-200/90 bg-white/10 border border-emerald-400/30 px-2.5 py-1 rounded-full">
              {t('myzel.wallet.synced', 'Sincronizada con tu Dashboard')}
            </span>
          </div>
          <p className="text-xs text-white/60 mb-3">
            {t('c3.gift.wallet_sub', 'Saldo real leído desde la misma fuente que usa tu panel principal.')}
          </p>

          <div className="relative overflow-hidden rounded-2xl bg-card border border-emerald-500/50 shadow-premium">
            <div className="pointer-events-none absolute -top-12 -right-12 w-32 h-32 rounded-full bg-emerald-500/25 blur-2xl" />
            <div className="relative p-5">
              <div className="flex items-center gap-2 mb-2">
                <Coins className="w-4 h-4 text-emerald-600 dark:text-emerald-300" />
                <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
                  {t('c3.gift.wallet_label', 'Puntos disponibles')}
                </span>
              </div>
              <div className="flex items-end gap-2">
                <span className="text-4xl font-black leading-none tabular-nums text-emerald-600 dark:text-emerald-300">
                  {formatNumber(puntosDisponibles)}
                </span>
                <span className="pb-1 text-xs font-bold uppercase tracking-wider text-emerald-600/80 dark:text-emerald-300/80">
                  P
                </span>
              </div>
              <div className="mt-3 h-1.5 w-full rounded-full bg-emerald-500/15 overflow-hidden">
                <div className="h-full w-full bg-gradient-to-r from-emerald-500 to-emerald-300" />
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {t('c3.gift.wallet_hint', 'Disponibles para aportar a la caja comunitaria de bienvenida.')}
              </p>
            </div>
          </div>
        </motion.div>

        {/* ===================== APORTE COMUNITARIO DE BIENVENIDA (C3) ===================== */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="rounded-2xl bg-white/10 border border-emerald-300/30 p-5"
        >
          <div className="flex items-center gap-2.5 mb-1">
            <div className="p-2 rounded-xl bg-gradient-to-br from-emerald-500/30 to-amber-400/20 border border-emerald-300/40">
              <Sparkles className="w-4 h-4 text-emerald-200" />
            </div>
            <h3 className="text-base font-black tracking-tight text-white">
              {t('c3.gift.welcome_title', 'Aporte comunitario de bienvenida')}
            </h3>
          </div>
          <p className="text-xs text-white/70 mb-3">
            {t('c3.gift.welcome_desc', 'Destina Puntos a la caja comunitaria de bienvenida. No hay destinatario: tu aporte otorga solo XP y reconocimiento (0 Puntos para ti).')}
          </p>
          {/* EA12 — en Early Access la Caja de Patrocinio Weg X está cerrada (0 € en juego);
              el formulario de aporte solo se habilita en producción (eG constituida) */}
          {!isEarlyAccess ? (
            <>
          <div className="flex gap-2">
            <Input
              value={welcomeAmount}
              inputMode="decimal"
              placeholder={t('c3.gift.amount_ph', 'Cantidad en Puntos')}
              onChange={(e) => setWelcomeAmount(e.target.value)}
              className="bg-white text-[#053127]"
            />
            <Button onClick={handleWelcomeContribution} disabled={welcomeLoading} className="bg-[#063127] hover:bg-[#0a4d3d] text-white shadow-lg shrink-0">
              {welcomeLoading ? t('dashboard.processing', 'Procesando...') : t('c3.gift.cta', 'Aportar a la comunidad')}
            </Button>
          </div>
          <p className="mt-2 text-[10px] text-white/50">
            {t('c3.gift.note', 'Sin destinatario · 0 Puntos para ti · solo XP y reconocimiento comunitario')}
          </p>
          <p className="mt-1.5 text-[10px] text-white/50 inline-flex items-center gap-1">
            <Info size={11} />
            {t('c3.gift.limit_note', 'Aviso informativo anual: límite de 256,00 € por socio y año natural.')}
          </p>
            </>
          ) : (
            <p className="text-[11px] leading-relaxed text-white/70 inline-flex items-start gap-1.5 rounded-xl bg-white/5 border border-white/10 px-3 py-2.5">
              <Info size={12} className="mt-0.5 shrink-0" />
              <span>{t('ea2.myzel.weg_x_locked', 'La caja de patrocinio comunitaria se habilita al constituirse la cooperativa eG: en Early Access no se mueve dinero.')}</span>
            </p>
          )}
        </motion.div>
      </div>
    </motion.div>
  );
};

export default MyzelGiftPanel;
