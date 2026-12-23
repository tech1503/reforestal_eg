import React from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard,
  LogOut,
  ChevronLeft,
  Landmark,
  Users,
  Award,
  Star,
  Lock,
  User,
  Wallet,
  Network,
  ShieldCheck,
  ShoppingBag,
  Scale,
  Ticket,
  Rocket
} from 'lucide-react';
import { useAuth } from '@/contexts/SupabaseAuthContext';
import { useSystemConfig } from '@/contexts/SystemConfigContext';
import { uiFeatureFlags } from '@/utils/phase95SystemConfig';
// EA13 — <PillarXpBars /> ya no vive en el Sidebar (vuelve al diseño original);
// las barras por pilar se renderizan en la tarjeta «Ver árbol de habilidades»
// del Dashboard y en el Perfil.
// import PillarXpBars from '@/components/ui/PillarXpBars';
import { cn } from '@/lib/utils';
import { useNavigate } from 'react-router-dom';
import logoDorado from '@/assets/icons/Logo-Reforestal-1.svg';

// Componente para inyectar el gradiente SVG para los iconos de Lucide
const GoldGradientSVG = () => (
  <svg width="0" height="0" className="absolute pointer-events-none">
    <linearGradient id="icon-gold-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop stopColor="#734b07" offset="0%" />
      <stop stopColor="#cf9c2a" offset="25%" />
      <stop stopColor="#fef1a7" offset="50%" />
      <stop stopColor="#cf9c2a" offset="75%" />
      <stop stopColor="#734b07" offset="100%" />
    </linearGradient>
  </svg>
);

const Sidebar = ({ activeSection, setActiveSection, isOpen, onClose }) => {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();
  // Fase 10: candados «Próximamente» desde ui_feature_flags (BD, en vivo)
  // FASE EA2: candados dinámicos section_locks (reversibles desde /admin)
  const { config, isEarlyAccess, isSectionLocked } = useSystemConfig();
  const flags = uiFeatureFlags(config);
  // UI-1 — marca condicional según phase_mode: «Reforestal» en Early Access, «Reforestal eG» en producción
  const brandName = isEarlyAccess ? 'Reforestal' : t('navigation.brand', 'Reforestal eG');
  // UI-2.1 — candado SOLO como ícono <Lock /> a la derecha (accesible vía title/aria-label);
  // el texto «Próximamente» ya no se renderiza en las filas del Sidebar.
  const lockLabel = t('navigation.coming_soon', 'Próximamente');

  const basePath = '/dashboard';

  const menuItems = [
    { 
      id: 'dashboard', 
      label: t('navigation.dashboard'), 
      icon: LayoutDashboard, 
      locked: false,
      href: `${basePath}`, 
      translationKey: 'navigation.dashboard'
    },
    { 
      id: 'profile', 
      label: t('navigation.profile'), 
      icon: User, 
      locked: false,
      href: `${basePath}/profile`,
      translationKey: 'navigation.profile'
    },
    {
      id: 'wallet',
      label: t('navigation.wallet'),
      icon: Wallet,
      locked: false,
      href: `${basePath}/wallet`,
      translationKey: 'navigation.wallet'
    },
    {
      id: 'myzel',
      label: t('navigation.myzel'),
      icon: Users,
      locked: false,
      href: `${basePath}/myzel`,
      translationKey: 'navigation.myzel'
    },
    {
      id: 'quests',
      label: t('navigation.quests'),
      icon: Award,
      locked: false,
      href: `${basePath}/quests`,
      translationKey: 'navigation.quests'
    },
    {
      id: 'skilltree',
      label: t('navigation.skilltree', 'Skill-Tree'),
      icon: Network,
      locked: false,
      href: `${basePath}/skilltree`,
      translationKey: 'navigation.skilltree'
    },
    {
      // FASE EA2 — Cofundadores + ranking pionero (siempre disponible en Early Access)
      id: 'cofounders',
      label: t('navigation.cofounders', 'Cofundadores'),
      icon: Rocket,
      locked: false,
      href: `${basePath}/cofounders`,
      translationKey: 'navigation.cofounders'
    },
    {
      // UI-2.2 — Participaciones y Tramos también con candado EA (isSectionLocked('tranches'))
      id: 'tranches',
      label: t('navigation.tranches'),
      icon: Landmark,
      locked: isSectionLocked('tranches'),
      href: `${basePath}/tranches`,
      translationKey: 'navigation.tranches'
    },
    {
      id: 'trueque',
      label: t('navigation.trueque', 'Mercado Comunitario'),
      icon: ShoppingBag,
      locked: false,
      href: `${basePath}/trueque`,
      translationKey: 'navigation.trueque'
    },
    {
      id: 'governance',
      label: t('navigation.governance', 'Gobernanza'),
      icon: Scale,
      locked: !flags.governance_voting,
      href: `${basePath}/governance`,
      translationKey: 'navigation.governance'
    },
    {
      id: 'serendipity',
      label: t('navigation.serendipity', 'Sorteos Comunitarios'),
      icon: Ticket,
      locked: !flags.sorteos_comunitarios,
      href: `${basePath}/serendipity`,
      translationKey: 'navigation.serendipity'
    },
    {
      id: 'field_pioneer',
      label: t('navigation.field_pioneer', 'Feld-Pionier D2D'),
      icon: ShieldCheck,
      locked: !flags.field_pioneer_d2d,
      href: `${basePath}/field-pioneer`,
      translationKey: 'navigation.field_pioneer'
    },
    {
      // EA12 — la ruta /dashboard/founding_members sigue viva en Dashboard.jsx;
      // en el menú solo queda visible Cofundadores (enlace discreto a Pioneros
      // dentro de CofoundersRankingSection). Se conserva el item, oculto.
      id: 'founding_members',
      label: t('navigation.founding_pioneer'),
      icon: Star,
      locked: false,
      hidden: true,
      href: `${basePath}/founding_members`,
      translationKey: 'navigation.founding_members'
    },

  ];

  const handleNavigation = (item) => {
    if (item.href) {
        navigate(item.href);
        
        if (setActiveSection) {
            setActiveSection(item.id);
        }

        if (onClose) onClose();
    }
  };

  const handleSignOut = async () => {
      await signOut();
  };

  return (
    <>
      <GoldGradientSVG />

      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="sidebar-backdrop"
            className="fixed inset-0 bg-black/50 z-30 md:hidden backdrop-blur-sm"
            onClick={onClose}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={shouldReduceMotion ? { duration: 0.08 } : { duration: 0.25, ease: 'easeOut' }}
          />
        )}
      </AnimatePresence>

      <aside
        aria-label={t('navigation.menu', 'Navegación principal')}
        className={cn(
            // UI-2.1 — mismo fondo exacto que el lienzo del Dashboard (bg-background en claro;
            // transparente en oscuro para dejar ver el verde selva #063127 del body),
            // separado solo por un borde sutil.
            "fixed inset-y-0 left-0 z-40 w-64 transform transition-transform duration-300 ease-in-out motion-reduce:transition-none bg-background dark:bg-transparent border-r border-border md:relative md:translate-x-0 flex flex-col shadow-2xl md:shadow-none",
            isOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="p-4 flex items-center justify-between h-[64px] border-b border-border w-full bg-transparent">
          <div className="flex items-center gap-3">
               <img src={logoDorado} alt={brandName} className="w-8 h-8" />
               <span className="font-bold text-lg text-[#063127] dark:text-white tracking-tight">{brandName}</span>
          </div>
          <button
            onClick={onClose}
            className="md:hidden text-foreground/70 hover:bg-muted p-2 rounded-lg transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fef1a7]"
            aria-label={t('common.close', 'Cerrar')}
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        </div>

        <nav className="sidebar-nav flex-1 overflow-y-auto py-6 px-3 space-y-2" aria-label={t('navigation.menu', 'Navegación principal')}>
          {menuItems.filter((item) => !item.hidden).map((item) => {
             const isActive = activeSection === item.id;
             // FASE EA2 — candado dinámico por sección (section_locks, reversible desde /admin)
             const isLocked = item.locked || isSectionLocked(item.id);
             const isHighlight = item.id === 'quests'; 
             
             return (
                <button
                    key={item.id}
                    onClick={() => handleNavigation(item)}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                       "w-full flex items-center gap-3 px-3 py-3 rounded-lg transition-all duration-200 motion-reduce:transition-none group relative overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fef1a7] focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      
                      // Estilos para ítems normales
                      isActive && !isHighlight && "bg-muted text-foreground font-bold shadow-sm border border-border",
                      !isActive && !isHighlight && "text-foreground/75 hover:bg-muted hover:text-foreground border border-transparent",
                      
                      // Estilos para el ítem DESTACADO (Quests)
                      isActive && isHighlight && "bg-gradient-forest border border-[#cf9c2a] shadow-glow",
                      !isActive && isHighlight && "border border-[#cf9c2a]/40 hover:bg-muted hover:border-[#cf9c2a] shadow-glow",
                      
                      isLocked && !isActive && "opacity-75"
                   )}
                >
                   <div className="relative z-10 flex-shrink-0 overflow-visible">
                       <item.icon 
                          size={20} 
                          className={cn(
                            "w-5 h-5 shrink-0 overflow-visible transition-colors duration-200 drop-shadow-md",
                            isLocked && "opacity-75"
                          )} 
                          style={{ stroke: 'url(#icon-gold-gradient)' }}
                       />
                       {/* UI-2.1 — el candado ya no va como mini-insignia sobre el ícono:
                           solo queda el <Lock /> a la derecha de la fila (ver más abajo). */}
                   </div>
                   
                   <div className="flex-1 min-w-0 relative z-10 whitespace-nowrap">
                       <span className={cn(
                          "block truncate text-sm tracking-wide transition-all duration-200",
                          !isActive && "font-medium",
                          isActive && "font-bold",
                          isHighlight && isActive && "text-[#FEF1A7] font-bold",
                           isHighlight && !isActive && "text-gradient-gold font-bold"
                       )}>
                           {t(item.translationKey)}
                       </span>
                   </div>
                   {/* SYNC-2 (B10) — <Lock /> como hermano derecho con shrink-0, FUERA del
                       contenedor con overflow-hidden: el candado dorado nunca se recorta
                       (ej. «Participaciones y Tramos» en early_access). */}
                   {isLocked && (
                     <span
                       className="relative z-10 shrink-0 inline-flex items-center text-[#8F6B19] dark:text-[#fef1a7]"
                       role="img"
                       aria-label={lockLabel}
                       title={lockLabel}
                     >
                       <Lock size={14} aria-hidden="true" className="shrink-0 drop-shadow-sm" style={{ stroke: 'url(#icon-gold-gradient)' }} />
                     </span>
                   )}
                </button>
             )
          })}
        </nav>

        {/* EA13 — Sidebar vuelve al diseño original: sin barras de XP por pilar.
            <PillarXpBars /> vive ahora en DashboardSection (tarjeta Skill-Tree)
            y en ProfileSettings. */}
        {/* <div className="px-4 pb-2 pt-0">
          <PillarXpBars />
        </div> */}

        <div className="p-4 border-t border-border w-full bg-transparent">
            <button
               onClick={handleSignOut}
               className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-foreground/80 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400 transition-colors duration-200 motion-reduce:transition-none font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fef1a7]"
            >
              <LogOut 
                 size={18} 
                 className="drop-shadow-md"
                 style={{ stroke: 'url(#icon-gold-gradient)' }}
              />
              <span className="text-sm">{t('navigation.logout')}</span>
           </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;