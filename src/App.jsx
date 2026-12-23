import React, { useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Toaster } from '@/components/ui/toaster';
import { Loader } from 'lucide-react';
import { Routes, Route, Navigate, useLocation, useParams, useNavigate } from 'react-router-dom';
import UniversalQrRouter from '@/components/UniversalQrRouter';
import ComingSoonFeatureGate from '@/components/ComingSoonFeatureGate';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { uiFeatureFlags } from '@/utils/phase95SystemConfig';
import NicknameRescueModal from '@/components/NicknameRescueModal';

// Fase 10 — páginas QR específicas de www.reforest.al
import PageDollar from '@/pages/PageDollar';
import PagePeter from '@/pages/PagePeter';
import PageUnderscore from '@/pages/PageUnderscore';
import PageStreik from '@/pages/PageStreik';
import PagePruef from '@/pages/PagePruef';

// Componentes
import Dashboard from '@/components/Dashboard';
import AdminDashboard from '@/components/admin/AdminDashboard';
import AuthScreen from '@/components/AuthScreen';
import GenesisQuest from '@/components/GenesisQuest';
import HomePage from '@/components/HomePage';
import UpdatePassword from '@/components/UpdatePassword';
import ContactPage from '@/pages/ContactPage';
import TermsAndConditions from '@/pages/TermsAndConditions';
import PrivacyPolicy from '@/pages/PrivacyPolicy';
import CookiesPolicy from '@/pages/CookiesPolicy'; 
import Impressum from '@/pages/Impressum';
import RegenerativeEconomy from '@/pages/RegenerativeEconomy';
import GoldenHour from '@/pages/GoldenHour';

// Banners Cookies
import CookieBanner from './components/ui/CookieBanner';

// Contextos y Hooks
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useAnalyticsFeedback } from '@/hooks/useAnalyticsFeedback';
import { useGenesisSync } from '@/hooks/useGenesisSync';

const AppWithAnalytics = ({ children }) => {
  useAnalyticsFeedback();
  return children;
};

// Componente para manejar Referidos
const ReferralHandler = () => {
  const { username } = useParams();
  const navigate = useNavigate();

  useEffect(() => {
    const reserved = ['admin', 'dashboard', 'auth', 'login', 'register', 'contact', 'genesis-quest', 'genesis-profile', 'update-password'];
    
    if (username && !reserved.includes(username.toLowerCase())) {
      localStorage.setItem('reforestal_ref', username);
      navigate('/auth', { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  }, [username, navigate]);

  return (
    <div className="h-screen w-full flex items-center justify-center bg-slate-50 dark:bg-transparent">
      <Loader className="animate-spin text-emerald-500 w-10 h-10" />
    </div>
  );
};

const RfrstEntry = () => {
  // Fase 4/10: rfr.st/[code] (legacy) y www.reforest.al/[code] pasan por el router universal
  return <UniversalQrRouter />;
};

// Fase 10 — envoltorio de ruta con candado «Próximamente» según ui_feature_flags
const GatedRoute = ({ flagKey, children }) => {
  const { config } = useSystemConfig();
  const flags = uiFeatureFlags(config);
  if (flags[flagKey] === false) return <ComingSoonFeatureGate flagKey={flagKey} />;
  return children;
};

const AppContent = () => {
  const { loading, session, profile } = useAuth();
  const location = useLocation();

  // EA12 — corte de raíz del bucle Genesis: tampoco se redirige si la quest ya
  // quedó completada en BD o hay un perfil pendiente de sincronizar (nuevo navegador/dispositivo)
  const isNewUserWithoutOnboarding = !!session?.user?.created_at
    && (Date.now() - Date.parse(session.user.created_at)) < 7 * 24 * 60 * 60 * 1000
    && !profile?.genesis_quest_completed
    && (typeof window === 'undefined' || (window.localStorage?.getItem('onboarding_completed') !== 'true'
        && !window.localStorage?.getItem('pending_genesis_profile')));

  useGenesisSync();

  // Fase 4: enlaces directos con ?ref=... persisten la atribución (compatibilidad rfr.st)
  useEffect(() => {
    try {
      const ref = new URLSearchParams(window.location.search).get('ref');
      if (ref) {
        sessionStorage.setItem('rfr_attribution', JSON.stringify({ code: ref, resolved: null, ts: Date.now() }));
        localStorage.setItem('reforestal_ref', ref);
      }
      // FASE EA2 — origen de adquisición ?src=... (ej. tu_school) para el registro RGPD
      const src = new URLSearchParams(window.location.search).get('src');
      if (src) {
        try { sessionStorage.setItem('ea_acquisition_source', src); } catch { /* noop */ }
      }
    } catch { /* noop */ }
  }, [location.search]);

  if (loading) return <div className="flex items-center justify-center h-screen"><Loader className="w-12 h-12 animate-spin text-emerald-500" /></div>;

  return (
    <>
      <AnimatePresence mode="wait">
        <Routes location={location} key={location.pathname}>
          <Route path="/" element={<HomePage />} />
          <Route path="/auth" element={<AuthScreen />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/genesis-quest" element={<GenesisQuest />} />
          <Route path="/update-password" element={<UpdatePassword />} />
          <Route path="/terms-and-conditions" element={<TermsAndConditions />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/cookies-policy" element={<CookiesPolicy />} />
          <Route path="/regenerative-economy" element={<RegenerativeEconomy />} />
          <Route path="/impressum" element={<Impressum />} />
          
          {/* Dashboards con Rutas Protegidas */}
          <Route path="/admin/*" element={profile?.role === 'admin' ? <AdminDashboard /> : <Navigate to="/auth" />} />
          <Route path="/dashboard/*" element={session ? (isNewUserWithoutOnboarding ? <Navigate to="/genesis-quest" replace /> : <Dashboard />) : <Navigate to="/auth" />} />

          {/* Ruta de Referidos Explícita (Para cuando se comparte como /ref/usuario) */}
          <Route path="/ref/:username" element={<ReferralHandler />} />

          <Route path="/golden-hour/:slug" element={<GoldenHour />} />
          <Route path="/golden-hour" element={<GoldenHour />} />

          {/* Fase 4/10 — Router universal QR: /r/:code, rfr.st/:slug (legacy) y /anastomose/:slug */}
          <Route path="/r/:code" element={<UniversalQrRouter />} />
          <Route path="/rfr.st/:slug" element={<RfrstEntry />} />
          <Route path="/anastomose/:slug" element={<GatedRoute flagKey="anastomose_in_person"><UniversalQrRouter /></GatedRoute>} />

          {/* Fase 10 — Páginas QR específicas en la raíz de www.reforest.al */}
          <Route path="/$" element={<PageDollar />} />
          <Route path="/peter" element={<PagePeter />} />
          <Route path="/_" element={<PageUnderscore />} />
          <Route path="/streik" element={<PageStreik />} />
          <Route path="/striek" element={<Navigate to="/streik" replace />} />
          <Route path="/pruef" element={<PagePruef />} />

          {/* R1 — /premium-dashboard (legacy) redirige al dashboard; NUNCA debe caer en /:code (UniversalQrRouter) */}
          <Route path="/premium-dashboard" element={<Navigate to="/dashboard" replace />} />

          {/* Fase 10 — Ruta dinámica raíz: www.reforest.al/[nickname] y /[token-short] */}
          <Route path="/:code" element={<UniversalQrRouter />} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AnimatePresence>
      
      <CookieBanner />
      <NicknameRescueModal />
    </>
  );
};

const App = () => (
  <AppWithAnalytics>
     <div className="min-h-screen font-sans text-foreground bg-slate-50 dark:bg-transparent">
        <AppContent />
        <Toaster />
     </div>
  </AppWithAnalytics>
);

export default App;