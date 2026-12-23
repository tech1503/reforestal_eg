import React, { useState, useEffect, Suspense, lazy } from 'react';
import {
  LayoutDashboard, Users, Sprout, Wallet, Activity, X, Settings, Globe, Share2, Loader2,
  Bell, Shield, Landmark, Lightbulb, Ban, ShoppingBag, Vote, UserPlus,
  SlidersHorizontal, QrCode, UserCog, Unlock, BookOpenCheck, Lock
} from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { Button } from '@/components/ui/button';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import ThemeSwitcher from '@/components/ThemeSwitcher';
import LanguageSwitcher from '@/components/ui/LanguageSwitcher';

// FASE 9 — consola administrativa limpia: solo módulos vivos conectados a la BD real.
// Purga legacy: fuera el antiguo MLM, el antiguo Vesting 48m, los importadores
// de backers externos y los antiguos niveles de soporte (tiers).
const AdminOverview = lazy(() => import('@/components/admin/AdminOverview'));
const UserManagement = lazy(() => import('@/components/admin/UserManagement'));
const FinancialsManagement = lazy(() => import('@/components/admin/FinancialsManagement'));
const ContentManagement = lazy(() => import('@/components/admin/ContentManagement'));
const SystemLogs = lazy(() => import('@/components/admin/SystemLogs'));
const PendingRegistrations = lazy(() => import('@/components/admin/PendingRegistrations'));
const AdminNotificationCenter = lazy(() => import('@/components/admin/AdminNotificationCenter'));

// Fase 7/9 — Panel Cooperativo (módulos operativos reales contra Supabase)
const Phase7FinancialMonitor = lazy(() => import('@/components/admin/phase7/Phase7FinancialMonitor'));
const Phase7Cocreation = lazy(() => import('@/components/admin/phase7/Phase7Cocreation'));
const Phase7Sybil = lazy(() => import('@/components/admin/phase7/Phase7Sybil'));
const Phase7NetworkLedger = lazy(() => import('@/components/admin/phase7/Phase7NetworkLedger'));
const Phase7Missions = lazy(() => import('@/components/admin/phase7/Phase7Missions'));
// Fase 9 — Votaciones/Gobernanza y Catálogo Trueque (nuevos RPCs admin_*)
const Phase9Governance = lazy(() => import('@/components/admin/phase9/Phase9Governance'));
const Phase9Trueque = lazy(() => import('@/components/admin/phase9/Phase9Trueque'));
// Fase 9.5 — Gobierno total database-driven (reglas, XP, planes, campañas QR)
const Phase95Rules = lazy(() => import('@/components/admin/phase95/Phase95Rules'));
// R2-B — Agio dinámico + gestión de tramos (reemplaza al catálogo de planes de suscripción)
const AgioAndTranchesAdmin = lazy(() => import('@/components/admin/AgioAndTranchesAdmin'));
const Phase95Campaigns = lazy(() => import('@/components/admin/phase95/Phase95Campaigns'));
// Fase 10 — candados «Próximamente», QR/tokens www.reforest.al y super-admin de usuarios
const Phase10QrAndTokens = lazy(() => import('@/components/admin/phase10/Phase10QrAndTokens'));
const Phase10UserSuperAdmin = lazy(() => import('@/components/admin/phase10/Phase10UserSuperAdmin'));
// R4-B — editor de Nodos de Desbloqueo y Catálogo de la Tienda Digital
const R4GamificationAdmin = lazy(() => import('@/components/admin/R4GamificationAdmin'));
// R5-B — Libro Oficial de Socios, archivo inmutable, exportación contable y trámites del Consejo
const R5BoardGovernanceAdmin = lazy(() => import('@/components/admin/R5BoardGovernanceAdmin'));
// EA1 — Early Access: candados por sección, fase y cofundadores + ranking
const EarlyAccessControlAdmin = lazy(() => import('@/components/admin/EarlyAccessControlAdmin'));

const AdminDashboard = () => {
  const [activeSection, setActiveSection] = useState('overview');
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const { signOut, profile, loading } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();

  useEffect(() => {
    if (!loading && profile && profile.role !== 'admin') {
      navigate('/dashboard', { replace: true });
    }
  }, [profile, loading, navigate]);

  // EA12 — menú lateral en 2 GRUPOS VISUALES. Se conservan TODAS las pestañas,
  // sus ids y los deep-links ?tab=<id>: solo cambia la agrupación visual.
  // Grupo 1 — activo hoy en Early Access; Grupo 2 — preparado para la eG fundada.
  const eaItems = [
    { id: 'overview', label: t('admin.overview', 'Overview'), icon: LayoutDashboard, component: AdminOverview },
    { id: 'coop_ea1', label: t('ea1.tab', 'Bloqueos y Cofundadores'), icon: Lock, component: EarlyAccessControlAdmin },
    { id: 'coop_missions', label: t('phase7.tabs.missions', 'Misiones'), icon: Sprout, component: Phase7Missions },
    { id: 'coop_cocreation', label: t('phase7.tabs.cocreation', 'Co-Creación'), icon: Lightbulb, component: Phase7Cocreation },
    { id: 'coop_network', label: t('phase7.tabs.network', 'Myzel, Ledger & QR'), icon: Share2, component: Phase7NetworkLedger },
    { id: 'coop_r4', label: t('r4.admin.tab', 'Desbloqueos y Tienda'), icon: Unlock, component: R4GamificationAdmin },
    { id: 'coop_campaigns', label: t('phase9.tabs.campaigns', 'Campañas QR'), icon: QrCode, component: Phase95Campaigns },
    // Fase 10 — QR/tokens y gestión total de usuarios (la pestaña de secciones «Próximamente» quedó fuera en C1)
    { id: 'coop_qr_tokens', label: t('phase10.tabs.qr_tokens', 'QR & Tokens www.reforest.al'), icon: QrCode, component: Phase10QrAndTokens },
    { id: 'coop_superadmin', label: t('phase10.tabs.superadmin', 'Usuarios (Super Admin)'), icon: UserCog, component: Phase10UserSuperAdmin },
    { id: 'users', label: t('admin.user_management', 'Users'), icon: Users, component: UserManagement },
    { id: 'coop_sybil', label: t('phase7.tabs.sybil', 'Sybil & Eventos'), icon: Ban, component: Phase7Sybil },
    { id: 'coop_rules', label: t('phase9.tabs.rules', 'Reglas del sistema'), icon: SlidersHorizontal, component: Phase95Rules },
    { id: 'notifications', label: t('admin.notifications.title', 'Notifications'), icon: Bell, component: AdminNotificationCenter },
    { id: 'logs', label: t('admin.logs', 'Logs'), icon: Activity, component: SystemLogs },
  ];

  const prodItems = [
    { id: 'coop_financial', label: t('phase7.tabs.financial', 'Finanzmonitor'), icon: Landmark, component: Phase7FinancialMonitor },
    { id: 'financials', label: t('admin.financials.title', 'Financials'), icon: Wallet, component: FinancialsManagement },
    { id: 'coop_agio_tranches', label: t('phase9.tabs.agio_tranches', 'Agio & Tramos'), icon: Landmark, component: AgioAndTranchesAdmin },
    { id: 'coop_board_r5', label: t('admin.r5.tab', 'Consejo: Libro, Archivo y Contabilidad'), icon: BookOpenCheck, component: R5BoardGovernanceAdmin },
    { id: 'coop_governance', label: t('phase7.tabs.governance', 'Votaciones'), icon: Vote, component: Phase9Governance },
    { id: 'coop_trueque', label: t('phase7.tabs.trueque', 'Mercado Comunitario'), icon: ShoppingBag, component: Phase9Trueque },
    { id: 'content', label: t('admin.content', 'Content'), icon: Globe, component: ContentManagement },
    { id: 'pending', label: t('admin.data.pending_approvals', 'Pending Registrations'), icon: UserPlus, component: PendingRegistrations },
  ];

  const menuItems = [
    {
      id: 'group_ea',
      label: t('admin.group.ea', 'Activo hoy (Early Access)'),
      icon: Shield,
      groupHeader: true,
      children: eaItems
    },
    {
      id: 'group_prod',
      label: t('admin.group.prod', 'Preparado para eG Fundada (Producción)'),
      icon: Landmark,
      groupHeader: true,
      children: prodItems
    },
  ];

  let ActiveComponent = AdminOverview;
  menuItems.forEach(item => {
    if (item.id === activeSection) ActiveComponent = item.component;
    else if (item.children) {
      const child = item.children.find(childItem => childItem.id === activeSection);
      if (child) ActiveComponent = child.component;
    }
  });

  // SYNC-6 — deep-link ?tab=<id> (AdminNotificationCenter navega a la pestaña
  // admin correspondiente con /admin?tab=users|coop_ea1|coop_cocreation|coop_r4)
  const [searchParams] = useSearchParams();
  useEffect(() => {
    const tab = searchParams.get('tab');
    if (!tab) return;
    const all = menuItems.flatMap((it) => [it, ...(it.children || [])]);
    if (all.some((it) => it.id === tab)) setActiveSection(tab);
  }, [searchParams]);

  if (loading || profile?.role !== 'admin') return <div className="h-screen flex items-center justify-center bg-background"><Loader2 className="animate-spin text-gold" /></div>;

  return (
    <div className="flex h-screen bg-background overflow-hidden transition-colors duration-300">
      <aside
        className={`
          fixed inset-y-0 left-0 z-50 w-64 bg-[#063127] text-white shadow-xl transform transition-transform duration-300 ease-in-out border-r border-gold/20
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
          md:relative md:translate-x-0
          ${!sidebarOpen && 'md:w-20'}
        `}
      >
        <div className="h-full flex flex-col">
          <div className={`h-16 flex items-center ${sidebarOpen ? 'px-6 justify-between' : 'justify-center'} border-b border-white/10`}>
            {sidebarOpen ? (
              <>
                <div className="font-black text-xl tracking-tight flex items-center gap-2 text-white">
                  <Settings className="h-6 w-6 text-gold" />
                  <span>Admin<span className="text-gold">Panel</span></span>
                </div>
                <button onClick={() => setSidebarOpen(false)} className="md:hidden text-white/60 hover:text-gold transition-colors">
                  <X size={20} />
                </button>
              </>
            ) : (
              <Settings className="h-8 w-8 text-gold" />
            )}
          </div>

          <nav className="flex-1 overflow-y-auto py-4 space-y-1 px-3 custom-scrollbar">
            {menuItems.map((item) => {
              const isActive = activeSection === item.id || (item.children && item.children.some(child => child.id === activeSection));
              if (item.children) {
                // EA12 — grupo visual: rótulo de grupo + pestañas siempre visibles
                return (
                  <div key={item.id} className="relative">
                    {sidebarOpen ? (
                      <p className="px-3 pt-4 pb-1.5 text-[10px] font-black uppercase tracking-[0.22em] text-gold/70 flex items-center gap-2">
                        <item.icon size={13} className="shrink-0" />
                        {item.label}
                      </p>
                    ) : (
                      <div className="flex justify-center pt-4 pb-1 text-gold/50"><item.icon size={16} /></div>
                    )}
                    <div className={`${sidebarOpen ? 'pl-2' : ''} space-y-1`}>
                      {item.children.map(child => {
                        const isChildActive = activeSection === child.id;
                        return (
                          <button
                            key={child.id}
                            onClick={() => setActiveSection(child.id)}
                            className={`
                              w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-all duration-200 group relative
                              ${isChildActive ? 'bg-white/10 text-gold font-bold' : 'text-white/60 hover:bg-white/5 hover:text-gold'}
                              ${!sidebarOpen && 'justify-center'}
                              text-sm
                            `}
                          >
                            <child.icon size={16} className={isChildActive ? 'text-gold' : 'text-white/60 group-hover:text-gold'} />
                            {sidebarOpen && <span className="font-normal text-sm">{child.label}</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              } else {
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveSection(item.id)}
                    className={`
                      w-full flex items-center gap-3 px-3 py-3 rounded-lg transition-all duration-200 group relative
                      ${isActive ? 'bg-gradient-gold text-[#063127] shadow-glow font-bold' : 'text-white/60 hover:bg-white/5 hover:text-gold'}
                      ${!sidebarOpen && 'justify-center'}
                    `}
                  >
                    <item.icon size={20} className={isActive ? 'text-[#063127]' : 'text-white/60 group-hover:text-gold'} />
                    {sidebarOpen && <span className="font-medium text-sm">{item.label}</span>}
                  </button>
                );
              }
            })}
          </nav>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 h-screen">
        <header className="bg-[#063127] border-b border-gold/20 h-16 flex items-center justify-between px-4 md:px-8 shadow-sm z-10 text-white">
          <h2 className="text-lg font-semibold flex items-center gap-2">{t('admin.title', 'Admin Panel')}</h2>
          <div className="flex items-center gap-3">
            <LanguageSwitcher />
            <ThemeSwitcher />
            <Button variant="ghost" onClick={signOut} className="text-white hover:text-gold hover:bg-white/5 transition-colors">{t('navigation.sign_out', 'Sign Out')}</Button>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto bg-background text-foreground p-4 md:p-6 lg:p-8">
          <Suspense fallback={<div className="flex justify-center p-10"><Loader2 className="animate-spin text-gold" /></div>}>
            <ActiveComponent />
          </Suspense>
        </main>
      </div>
    </div>
  );
};

export default AdminDashboard;
