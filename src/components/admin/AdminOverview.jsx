import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Users, UserPlus, UserCheck, FileDigit, Coins, Landmark, PiggyBank, Activity, AlertCircle } from 'lucide-react';
import { supabase } from '@/lib/customSupabaseClient';
import StatsCard from '@/components/ui/StatsCard';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { Skeleton } from '@/components/ui/skeleton';
import { useTranslation } from 'react-i18next';
import AdminPanelHint from '@/components/admin/AdminPanelHint';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { formatP } from '@/utils/formatPoints';

// C1 — Overview 100 % FGO en vivo: socios por estado (coop_membership_status),
// Land-Dollars activos, Puntos (P) emitidos (p_lots) y las Dos Cajas.
// Cero lecturas a tablas legacy de niveles/beneficios.
const AdminOverview = () => {
  const { t, i18n } = useTranslation();
  const { isEarlyAccess } = useSystemConfig();
  const locale = i18n.language;
  const [stats, setStats] = useState({
    totalMembers: 0,
    prospect: 0,
    activeMember: 0,
    landDollarsActive: 0,
    pointsIssued: 0,
    pointsCirculating: 0,
    pointsShop: 0,
    communityPoolP: 0,
    welcomePoolEur: 0,
  });
  const [statusDistribution, setStatusDistribution] = useState([]);
  const [poolData, setPoolData] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchStats();

    const channel = supabase
      .channel('overview-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => fetchStats())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'land_dollar_tokens' }, () => fetchStats())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'p_lots' }, () => fetchStats())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'community_pool_ledger' }, () => fetchStats())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'welcome_sponsorship_pool' }, () => fetchStats())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const fetchStats = async () => {
    setLoading(true);
    try {
      // 1. Socios por estado (PROSPECT / ACTIVE_MEMBER / NOTICE_GIVEN / TERMINATED)
      const { data: profiles } = await supabase.from('profiles').select('id, coop_membership_status');
      const distMap = (profiles || []).reduce((acc, p) => {
        const st = p.coop_membership_status || 'PROSPECT';
        const existing = acc.find(d => d.name === st);
        if (existing) { existing.value += 1; } else { acc.push({ name: st, value: 1 }); }
        return acc;
      }, []);
      const countOf = (s) => (profiles || []).filter(p => (p.coop_membership_status || 'PROSPECT') === s).length;

      // 2. Land-Dollars activos
      const { data: landDollarsData } = await supabase
        .from('land_dollar_tokens')
        .select('id')
        .eq('is_active', true)
        .or('status.eq.active,status.eq.issued');
      const landDollarsActive = landDollarsData?.length || 0;

      // 3. Puntos (P) emitidos — ledger FGO de 4 estados (p_lots, Micro-P iniciales)
      const { data: lots } = await supabase.from('p_lots').select('micro_p_initial');
      const pointsIssued = (lots || []).reduce((sum, l) => sum + (Number(l.micro_p_initial) || 0), 0) / 1000;

      // 3b. Desglose para cuadrar con Gestión Financiera: en circulación (ledger
      // neto) y canjeados en tienda digital (DIGITAL_SHOP_PURCHASE + SPEND pareado).
      const { data: pEv } = await supabase.from('p_ledger_events').select('delta_micro_p, event_type, metadata');
      const pointsCirculating = (pEv || []).reduce((sum, e) => sum + (Number(e.delta_micro_p) || 0), 0) / 1000;
      const pointsShop = (pEv || []).reduce((sum, e) => {
        const isShop = e.event_type === 'DIGITAL_SHOP_PURCHASE'
          || (e.event_type === 'SPEND' && String(e.metadata?.context || '').startsWith('DIGITAL_SHOP:'));
        return isShop ? sum + Math.abs(Number(e.delta_micro_p) || 0) / 1000 : sum;
      }, 0);

      // 4. Saldos de las Dos Cajas
      const { data: poolRows } = await supabase.from('community_pool_ledger').select('delta_micro_p');
      const communityPoolP = (poolRows || []).reduce((sum, r) => sum + (Number(r.delta_micro_p) || 0), 0) / 1000;
      const { data: wegxRows } = await supabase.from('welcome_sponsorship_pool').select('delta_eur');
      const welcomePoolEur = (wegxRows || []).reduce((sum, r) => sum + (Number(r.delta_eur) || 0), 0);

      setStats({
        totalMembers: profiles?.length || 0,
        prospect: countOf('PROSPECT'),
        activeMember: countOf('ACTIVE_MEMBER'),
        landDollarsActive,
        pointsIssued,
        pointsCirculating,
        pointsShop,
        communityPoolP,
        welcomePoolEur,
      });

      setStatusDistribution(distMap);
      setPoolData([
        { name: t('admin.c1.caja_comunitaria', 'Caja comunitaria (P)'), value: communityPoolP },
        // ADMIN-SYNC 4 — en Early Access se oculta la barra € de Las dos cajas
        ...(isEarlyAccess ? [] : [
          { name: t('admin.c1.caja_bienvenida', 'Caja de bienvenida (€)'), value: Number(Number(welcomePoolEur).toFixed(2)) },
        ]),
      ]);
    } catch (err) {
      console.error("Error fetching overview stats:", err);
    } finally {
      setLoading(false);
    }
  };

  const statsCards = [
    {
        title: t('admin.c1.socios_total', 'Socios totales'),
        value: stats.totalMembers,
        icon: Users,
        color: 'blue'
    },
    {
        title: t('admin.c1.socios_prospect', 'Socios en prospección'),
        value: stats.prospect,
        icon: UserPlus,
        color: 'amber'
    },
    {
        title: t('admin.c1.socios_active', 'Socios activos'),
        value: stats.activeMember,
        icon: UserCheck,
        color: 'green'
    },
    {
        title: t('admin.c1.land_dollars_activos', 'Land-Dollars activos'),
        value: stats.landDollarsActive,
        icon: FileDigit,
        color: 'amber'
    },
    {
        title: t('admin.c1.puntos_emitidos', 'Puntos (P) emitidos'),
        // ADMIN-SYNC 1 — formato único P (0–2 decimales) + desglose legible
        value: formatP(stats.pointsIssued, locale),
        change: t('admin.c1.puntos_sub', 'En circulación: {{circ}} · Canjeados en tienda: {{shop}}', {
          circ: formatP(stats.pointsCirculating, locale),
          shop: formatP(stats.pointsShop, locale),
        }),
        icon: Coins,
        color: 'purple'
    },
    {
        title: t('admin.c1.caja_comunitaria', 'Caja comunitaria (P)'),
        value: formatP(stats.communityPoolP, locale),
        icon: Landmark,
        color: 'green'
    },
    // ADMIN-SYNC 4 — tarjeta € oculta durante Early Access (visible en producción)
    ...(isEarlyAccess ? [] : [{
        title: t('admin.c1.caja_bienvenida', 'Caja de bienvenida (€)'),
        value: `€${Number(stats.welcomePoolEur).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        icon: PiggyBank,
        color: 'blue'
    }]),
  ];

  const COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ec4899'];

  if (loading) {
    return <div className="space-y-6"><div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">{[1, 2, 3, 4, 5, 6, 7].map(i => <Skeleton key={i} className="h-32 rounded-xl" />)}</div></div>;
  }

  return (
    <div className="space-y-6">
      <AdminPanelHint text={t('admin.hints.overview', 'Vista general en vivo de usuarios, cofundadores y actividad FGO (p_lots / xp_award_log). Solo lectura.')} />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {statsCards.map((stat, index) => (
          <motion.div key={stat.title} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.08 }}>
            <StatsCard {...stat} />
          </motion.div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }} className="bg-background rounded-xl p-6 shadow-sm border">
          <h3 className="text-lg font-semibold mb-4 flex items-center">
              <Activity className="w-5 h-5 mr-2 text-foreground" />
              {t('admin.c1.socios_por_estado', 'Socios por estado')}
          </h3>
          {statusDistribution.length > 0 ? (
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie data={statusDistribution} cx="50%" cy="50%" labelLine={false} label={({ percent }) => `${(percent * 100).toFixed(0)}%`} outerRadius={100} fill="#8884d8" dataKey="value">
                  {statusDistribution.map((entry, index) => <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />)}
                </Pie>
                <Tooltip /><Legend />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[300px] flex flex-col items-center justify-center text-slate-400">
                <AlertCircle className="w-8 h-8 mb-2 opacity-50" />
                <p>{t('admin.c1.sin_datos', 'Sin datos disponibles')}</p>
            </div>
          )}
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }} className="bg-background rounded-xl p-6 shadow-sm border">
          <h3 className="text-lg text-foreground font-semibold mb-4">{t('admin.c1.dos_cajas', 'Las dos cajas')}</h3>
          {poolData.length > 0 ? (
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={poolData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="value" fill="#10b981" name={t('admin.c1.dos_cajas', 'Las dos cajas')} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[300px] flex flex-col items-center justify-center text-slate-400">
                <AlertCircle className="w-8 h-8 mb-2 opacity-50" />
                <p>{t('admin.c1.sin_datos', 'Sin datos disponibles')}</p>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
};

export default AdminOverview;
