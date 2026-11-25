import React, { useState, useEffect, Suspense, lazy } from 'react';
import { motion } from 'framer-motion';
import {
  LayoutDashboard, Users, Sprout, Wallet, Gamepad2, ScrollText, Database, Activity, X, Settings, Globe, Share2, Layers, LineChart, Loader2, ClipboardCheck,
  FlaskConical, CheckSquare, Search, ChevronDown, UserPlus, Award, ListChecks, Trophy, Bell, Shield, QrCode, Landmark, Scroll, Lightbulb, Ban
} from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import ThemeSwitcher from '@/components/ThemeSwitcher';
import LanguageSwitcher from '@/components/ui/LanguageSwitcher';

// Lazy load admin modules...
const AdminOverview = lazy(() => import('@/components/admin/AdminOverview'));
const UserManagement = lazy(() => import('@/components/admin/UserManagement'));
const CommunityManagement = lazy(() => import('@/components/admin/CommunityManagement'));
const FinancialsManagement = lazy(() => import('@/components/admin/FinancialsManagement'));
const ContentManagement = lazy(() => import('@/components/admin/ContentManagement'));
const SystemLogs = lazy(() => import('@/components/admin/SystemLogs'));
const TierManagement = lazy(() => import('@/components/admin/TierManagement'));
const AnalyticsDashboard = lazy(() => import('@/components/admin/AnalyticsDashboard'));
const SystemValidationReport = lazy(() => import('@/components/admin/SystemValidationReport'));
const FinalDashboardTest = lazy(() => import('@/components/admin/FinalDashboardTest'));
const SchemaAuditView = lazy(() => import('@/components/admin/SchemaAuditView'));
const SchemaMapper = lazy(() => import('@/components/admin/SchemaMapper'));
const PendingRegistrations = lazy(() => import('@/components/admin/PendingRegistrations'));
const AdminQuestReview = lazy(() => import('@/components/admin/gamification/AdminQuestReview'));

// New Gamification & Founding Pioneer Modules...
const AdminGamificationActionsConfig = lazy(() => import('@/components/admin/gamification/AdminGamificationActionsConfig'));
const AdminUserHistoryLog = lazy(() => import('@/components/admin/gamification/AdminUserHistoryLog'));
const AdminUserScoring = lazy(() => import('@/components/admin/gamification/AdminUserScoring'));
const FoundingPioneerEvaluation = lazy(() => import('@/components/admin/FoundingPioneerEvaluation'));
const AdminFoundingPioneerRanking = lazy(() => import('@/components/admin/AdminFoundingPioneerRanking'));
const GamificationManagement = lazy(() => import('@/components/admin/GamificationManagement'));
const AdminNotificationCenter = lazy(() => import('@/components/admin/AdminNotificationCenter'));
const DynamicLinkGenerator = lazy(() => import('@/components/admin/DynamicLinkGenerator'));

// FASE 7 — Panel de Administración Cooperativo (7 módulos operativos reales)
const Phase7FinancialMonitor = lazy(() => import('@/components/admin/phase7/Phase7FinancialMonitor'));
const Phase7SociosBatch = lazy(() => import('@/components/admin/phase7/Phase7SociosBatch'));
const Phase7Cocreation = lazy(() => import('@/components/admin/phase7/Phase7Cocreation'));
const Phase7Pioneers = lazy(() => import('@/components/admin/phase7/Phase7Pioneers'));
const Phase7Sybil = lazy(() => import('@/components/admin/phase7/Phase7Sybil'));
const Phase7NetworkLedger = lazy(() => import('@/components/admin/phase7/Phase7NetworkLedger'));
const Phase7Missions = lazy(() => import('@/components/admin/phase7/Phase7Missions'));

const AdminDashboard = () => {
  const [activeSection, setActiveSection] = useState('overview');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [gamificationExpanded, setGamificationExpanded] = useState(false);
  const [pioneerExpanded, setPioneerExpanded] = useState(false);
  const [coopExpanded, setCoopExpanded] = useState(true);

  const { signOut, profile, loading } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();

  useEffect(() => {
    if (!loading && profile && profile.role !== 'admin') {
      navigate('/dashboard', { replace: true });
    }
  }, [profile, loading, navigate]);

  // Auto-Expand Logic
  useEffect(() => {
    const settingsSubItems = ['schema_mapping', 'schema_audit', 'final_test', 'validation', 'logs'];
    if (settingsSubItems.includes(activeSection)) setSettingsExpanded(true);

    const gamificationSubItems = ['gamification_actions_config', 'gamification_history', 'gamification_scoring', 'gamification_quests', 'quest_moderation'];
    if (gamificationSubItems.includes(activeSection)) setGamificationExpanded(true);

    const pioneerSubItems = ['founding_eval', 'founding_ranking'];
    if (pioneerSubItems.includes(activeSection)) setPioneerExpanded(true);

    const coopSubItems = ['coop_financial', 'coop_socios', 'coop_cocreation', 'coop_pioneers', 'coop_sybil', 'coop_network', 'coop_missions'];
    if (coopSubItems.includes(activeSection)) setCoopExpanded(true);
  }, [activeSection]);

  const coopItems = [
    { id: 'coop_financial', label: t('phase7.tabs.financial', 'Finanzmonitor'), icon: Landmark, component: Phase7FinancialMonitor },
    { id: 'coop_socios', label: t('phase7.tabs.socios', 'Socios § 30 GenG'), icon: Scroll, component: Phase7SociosBatch },
    { id: 'coop_cocreation', label: t('phase7.tabs.cocreation', 'Co-Creación'), icon: Lightbulb, component: Phase7Cocreation },
    { id: 'coop_pioneers', label: t('phase7.tabs.pioneers', 'Pioneros'), icon: Trophy, component: Phase7Pioneers },
    { id: 'coop_sybil', label: t('phase7.tabs.sybil', 'Sybil & Eventos'), icon: Ban, component: Phase7Sybil },
    { id: 'coop_network', label: t('phase7.tabs.network', 'Myzel, Ledger & QR'), icon: Share2, component: Phase7NetworkLedger },
    { id: 'coop_missions', label: t('phase7.tabs.missions', 'Misiones'), icon: Sprout, component: Phase7Missions },
  ];

  const menuItems = [
    { id: 'overview', label: t('admin.overview', 'Overview'), icon: LayoutDashboard, component: AdminOverview },
    { id: 'notifications', label: t('admin.notifications.title', 'Notifications'), icon: Bell, component: AdminNotificationCenter },
    { id: 'analytics', label: t('admin.analytics.title', 'Analytics'), icon: LineChart, component: AnalyticsDashboard },
    { id: 'pending', label: t('admin.data.pending_approvals', 'Pending Registrations'), icon: UserPlus, component: PendingRegistrations },
    {
      id: 'pioneer_group',
      label: t('navigation.founding_pioneer', 'Founding Pioneer'),
      icon: Award,
      state: [pioneerExpanded, setPioneerExpanded],
      children: [
        { id: 'founding_eval', label: t('admin.evaluation', 'Evaluation'), icon: ListChecks, component: FoundingPioneerEvaluation },
        { id: 'founding_ranking', label: t('admin.ranking', 'Ranking'), icon: Trophy, component: AdminFoundingPioneerRanking },
      ]
    },
    {
      id: 'gamification_group',
      label: t('admin.gamification', 'Gamification'),
      icon: Gamepad2,
      state: [gamificationExpanded, setGamificationExpanded],
      children: [
        { id: 'gamification_scoring', label: t('admin.scoring', 'Scoring'), icon: Activity, component: AdminUserScoring },
        { id: 'gamification_actions_config', label: t('admin.impact_credits.action', 'Actions'), icon: Settings, component: AdminGamificationActionsConfig },
        { id: 'gamification_history', label: t('admin.analytics.audit_history', 'History'), icon: ScrollText, component: AdminUserHistoryLog },
        { id: 'gamification_quests', label: t('navigation.quests', 'Quests'), icon: Sprout, component: GamificationManagement },
        { id: 'quest_moderation', label: t('admin.quest_moderation', 'Quest Moderation'), icon: Shield, component: AdminQuestReview }
      ]
    },
    {
      id: 'coop_group',
      label: t('phase7.title', 'Verwaltungsrat'),
      icon: Shield,
      state: [coopExpanded, setCoopExpanded],
      children: coopItems
    },
    { id: 'users', label: t('admin.user_management', 'Users'), icon: Users, component: UserManagement },
    { id: 'community', label: t('admin.communityy', 'Community'), icon: Globe, component: CommunityManagement },
    { id: 'financials', label: t('admin.financials.title', 'Financials'), icon: Wallet, component: FinancialsManagement },
    { id: 'dynamic_links', label: t('admin.dynamicLinks.menu', 'QR Dinámico'), icon: QrCode, component: DynamicLinkGenerator },
    { id: 'tiers', label: t('admin.data.tier', 'Tiers'), icon: Layers, component: TierManagement },
    // Fase 7: restos legacy de MlmManagement/VestingManagement sustituidos por la vista pura Myzel/Ledger/QR
    { id: 'myzel', label: t('admin.myzel', 'Myzel Network'), icon: Share2, component: Phase7NetworkLedger },
    { id: 'vesting', label: t('admin.vesting', 'Vesting'), icon: ScrollText, component: Phase7NetworkLedger },
    { id: 'content', label: t('admin.content', 'Content'), icon: FlaskConical, component: ContentManagement },
    {
      id: 'settings_group',
      label: t('admin.settings', 'Settings'),
      icon: Settings,
      state: [settingsExpanded, setSettingsExpanded],
      children: [
        { id: 'schema_mapping', label: t('admin.schema_mapping', 'Schema Mapping'), icon: Search, component: SchemaMapper },
        { id: 'schema_audit', label: t('admin.schema_audit', 'Schema Audit'), icon: Database, component: SchemaAuditView },
        { id: 'final_test', label: t('admin.final_validation', 'Final Validation'), icon: CheckSquare, component: FinalDashboardTest },
        { id: 'validation', label: t('admin.system_health', 'System Health'), icon: ClipboardCheck, component: SystemValidationReport },
        { id: 'logs', label: t('admin.logs', 'Logs'), icon: Activity, component: SystemLogs },
      ]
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
                const [isExpanded, setIsExpanded] = item.state;
                return (
                  <div key={item.id} className="relative">
                    <button
                      onClick={() => { setIsExpanded(!isExpanded); if (!sidebarOpen) setSidebarOpen(true); }}
                      className={`
                        w-full flex items-center gap-3 px-3 py-3 rounded-lg transition-all duration-200 group relative
                        ${isActive ? 'bg-gradient-gold text-[#063127] shadow-glow font-bold' : 'text-white/60 hover:bg-white/5 hover:text-gold'}
                        ${!sidebarOpen && 'justify-center'}
                      `}
                    >
                      <item.icon size={20} className={isActive ? 'text-[#063127]' : 'text-white/60 group-hover:text-gold'} />
                      {sidebarOpen && <span className="font-medium text-sm flex-1 text-left">{item.label}</span>}
                      {sidebarOpen && <ChevronDown size={16} className={`transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />}
                    </button>
                    {sidebarOpen && isExpanded && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="pl-8 pt-1 space-y-1 overflow-hidden">
                        {item.children.map(child => {
                          const isChildActive = activeSection === child.id;
                          return (
                            <button
                              key={child.id}
                              onClick={() => setActiveSection(child.id)}
                              className={`
                                w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-all duration-200 group relative
                                ${isChildActive ? 'bg-white/10 text-gold font-bold' : 'text-white/60 hover:bg-white/5 hover:text-gold'}
                                text-sm
                              `}
                            >
                              <child.icon size={16} className={isChildActive ? 'text-gold' : 'text-white/60 group-hover:text-gold'} />
                              <span className="font-normal text-sm">{child.label}</span>
                            </button>
                          );
                        })}
                      </motion.div>
                    )}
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