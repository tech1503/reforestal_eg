import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Routes, Route, Navigate } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useI18n } from '@/contexts/I18nContext';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { uiFeatureFlags } from '@/utils/phase95SystemConfig';
import ComingSoonFeatureGate from '@/components/ComingSoonFeatureGate';
import { Loader2, Menu } from 'lucide-react';

// Fase 10 — envoltorio de sección con candado «Próximamente» (ui_feature_flags)
const GatedSection = ({ flagKey, children }) => {
  const { config } = useSystemConfig();
  const flags = uiFeatureFlags(config);
  if (flags[flagKey] === false) return <ComingSoonFeatureGate flagKey={flagKey} />;
  return children;
};

// FASE EA2 — guard de candados reversibles por ruta (section_locks, editables
// en vivo desde /admin). Al desactivar el candado, la vista original abre en
// vivo: las rutas y los componentes subyacentes quedan 100 % intactos.
const EA_LOCK_BY_PATH = [
  ['/tranches', 'tranches', true], // el gate de tramos incluye CTA a /dashboard/cofounders
  ['/subscription', 'tranches', true],
  ['/subscriptions', 'tranches', true],
  ['/exchange', 'trueque', false],
  ['/trueque', 'trueque', false],
  ['/governance', 'governance', false],
  ['/serendipity', 'serendipity', false],
  ['/field-pioneer', 'field_pioneer', false],
];
const EARouteGuard = ({ children }) => {
  const { isSectionLocked } = useSystemConfig();
  const location = useLocation();
  const hit = EA_LOCK_BY_PATH.find(([p]) => location.pathname.includes(p));
  if (hit && isSectionLocked(hit[1])) {
    return <ComingSoonFeatureGate eaLockKey={hit[1]} cofoundersCta={hit[2]} />;
  }
  return children;
};

// Componentes de Estructura
import Sidebar from '@/components/Sidebar';
import Header from '@/components/Header';

// Secciones del Dashboard
import DashboardSection from '@/components/sections/DashboardSection';
import FoundingMembersSection from '@/components/sections/FoundingMembersSection';
import ReferralSection from '@/components/sections/ReferralSection';
import TranchesSection from '@/components/sections/TranchesSection';
import WalletSection from '@/components/sections/WalletSection';
import QuestsSection from '@/components/sections/QuestsSection';
import SkillTreeSection from '@/components/sections/SkillTreeSection';
import FieldPioneerSection from '@/components/sections/FieldPioneerSection';
// Fase 6 — Trueque, Gobernanza y Lotería Serendipity
import TruequeSection from '@/components/sections/TruequeSection';
import GovernanceSection from '@/components/sections/GovernanceSection';
import SerendipitySection from '@/components/sections/SerendipitySection';
import ProfileSettings from '@/components/sections/ProfileSettings';
// FASE EA2 — Ranking de cofundadores (/dashboard/cofounders)
import CofoundersRankingSection from '@/components/sections/CofoundersRankingSection';

// Componente Dinámico
import MissionPlayer from '@/components/MissionPlayer'; 

const Dashboard = () => {
  const [isSidebarOpen, setSidebarOpen] = useState(false);
  const { profile, loading: authLoading } = useAuth();
  
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();

  const getActiveSection = () => {
      const path = location.pathname;
      if (path.includes('/profile')) return 'profile';
      if (path.includes('/quests') || path.includes('/mission/')) return 'quests';
      if (path.includes('/skilltree')) return 'skilltree';
      if (path.includes('/field-pioneer')) return 'field_pioneer';
      if (path.includes('/myzel')) return 'myzel';
      if (path.includes('/wallet')) return 'wallet';
      if (path.includes('/exchange') || path.includes('/trueque')) return 'trueque';
      if (path.includes('/governance')) return 'governance';
      if (path.includes('/serendipity')) return 'serendipity';
      if (path.includes('/founding_members') || path.includes('/pioneer')) return 'founding_members';
      if (path.includes('/cofounders')) return 'cofounders';
      if (path.includes('/tranches') || path.includes('/subscription')) return 'tranches';
      return 'dashboard';
  };

  const activeSection = getActiveSection();

  
  const handleSetActiveSection = (sectionId) => {
      
      console.debug(`Navigating to section: ${sectionId}`);
  };

  useEffect(() => {
    if (!authLoading && profile?.role === 'admin') {
      navigate('/admin', { replace: true });
    }
  }, [profile, authLoading, navigate]);

  if (authLoading) return (
      <div className="flex h-screen items-center justify-center bg-background">
          <Loader2 className="animate-spin text-emerald-600 w-8 h-8" />
          <span className="sr-only">{t('common.loading')}</span>
      </div>
  );

  // R2-B: suscripciones de pago eliminadas (corte FGO) — un único dashboard para todos los socios.

  // UI-2.1 — el lienzo raíz comparte el fondo exacto del tema (bg-background en claro;
  // en oscuro queda transparente para mostrar el verde selva #063127 del body),
  // igual que Sidebar y Header.
  return (
    <div className="flex h-screen bg-background dark:bg-transparent overflow-hidden font-sans text-sm">
      {!isSidebarOpen && (
        <button
          className="md:hidden fixed top-3 left-4 z-50 p-2 bg-white/90 backdrop-blur text-emerald-800 border border-emerald-100 rounded-lg shadow-md hover:bg-emerald-50 transition-all"
          onClick={() => setSidebarOpen(true)}
          aria-label={t('navigation.menu') || "Open Menu"}
        >
          <Menu className="w-5 h-5" />
        </button>
      )}

      <Sidebar
        activeSection={activeSection}
        setActiveSection={handleSetActiveSection}
        isOpen={isSidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 h-screen transition-all duration-300">
        <Header
          activeSection={activeSection}
          toggleSidebar={() => setSidebarOpen(!isSidebarOpen)}
          isSidebarOpen={isSidebarOpen}
        />

        <main className="flex-1 overflow-y-auto p-4 md:p-6 scroll-smooth pb-24 relative bg-background dark:bg-transparent">
          <div className="max-w-7xl mx-auto space-y-6">
            <AnimatePresence mode="wait">
              {/* FASE EA2 — candados reversibles por ruta (section_locks) alrededor del router */}
              <EARouteGuard>
              <Routes>
                  <Route index element={<DashboardSection />} />
                  <Route path="profile" element={<ProfileSettings />} />
                  
                  <Route path="founding_members" element={<FoundingMembersSection />} />
                  {/* FASE EA2 — Cofundadores + ranking pionero (siempre disponible en Early Access) */}
                  <Route path="cofounders" element={<CofoundersRankingSection />} />

                  <Route path="myzel" element={<ReferralSection />} />
                  <Route path="wallet" element={<WalletSection />} />
                  {/* Fase 9: Exchange/Canje unificado en Trueque (Mercado Comunitario) */}
                  <Route path="exchange" element={<Navigate to="/dashboard/trueque" replace />} />

                  <Route path="quests" element={<QuestsSection />} />
                  {/* Fase 5 — Skill-Tree 2.5D y módulo D2D Feld-Pionier */}
                  <Route path="skilltree" element={<SkillTreeSection />} />
                  <Route path="field-pioneer" element={<GatedSection flagKey="field_pioneer_d2d"><FieldPioneerSection /></GatedSection>} />
                  {/* R2-B/C2 — Participaciones y Tramos: ruta canónica; alias legacy redirigen sin montar vistas duplicadas */}
                  <Route path="tranches" element={<TranchesSection />} />
                  <Route path="subscriptions" element={<Navigate to="/dashboard/tranches" replace />} />
                  <Route path="subscription" element={<Navigate to="/dashboard/tranches" replace />} />
                  {/* Fase 6/10 — Trueque, Gobernanza y Sorteos Comunitarios */}
                  <Route path="trueque" element={<TruequeSection />} />
                  <Route path="governance" element={<GatedSection flagKey="governance_voting"><GovernanceSection /></GatedSection>} />
                  <Route path="serendipity" element={<GatedSection flagKey="sorteos_comunitarios"><SerendipitySection /></GatedSection>} />

                  
                  <Route path="mission/:id" element={<MissionPlayer />} />
                  
                  <Route path="*" element={<DashboardSection />} />
              </Routes>
              </EARouteGuard>
            </AnimatePresence>
          </div>
        </main>
      </div>
    </div>
  );
};

export default Dashboard;