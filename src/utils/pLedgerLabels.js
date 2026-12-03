/**
 * C2 — Etiquetas legibles (i18n) para estados de lotes y tipos de evento del
 * ledger de Puntos. Los códigos internos de BD viven SOLO aquí: los
 * componentes visibles (WalletSection, Phase7FinancialMonitor, …) nunca
 * muestran jerga interna cruda (docs/BRAND_SEO_I18N_RULES.md §1).
 */

// Estado interno de p_lots para puntos recientes en maduración
export const LOT_STATE_IN_MATURATION = 'UNMATURED';

// Tipo de evento de p_ledger_events que registra una solicitud de retiro pendiente
export const P_EVENT_CASHOUT_REQUESTED = 'STAGE_A_CASHOUT_REQUESTED';

// Tipos de evento de p_ledger_events → clave i18n legible (r3.wallet.history.events.*)
const EVENT_LABEL_KEY = {
  ISSUE: 'r3.wallet.history.events.ISSUE',
  MATURATION: 'r3.wallet.history.events.MATURATION',
  EARLY_MATURATION: 'r3.wallet.history.events.EARLY_MATURATION',
  SPEND: 'r3.wallet.history.events.SPEND',
  PARK_WEG_B: 'r3.wallet.history.events.PARK_WEG_B',
  UNPARK_WEG_B: 'r3.wallet.history.events.UNPARK_WEG_B',
  WEG_B_CONVERSION: 'r3.wallet.history.events.WEG_B_CONVERSION',
  WEG_A_AMORTIZATION: 'r3.wallet.history.events.WEG_A_AMORTIZATION',
  WEG_X_CONTRIBUTION: 'r3.wallet.history.events.WEG_X_CONTRIBUTION',
  CASHOUT_LOCK: 'r3.wallet.history.events.CASHOUT_LOCK',
  STAGE_A_CASHOUT_REQUESTED: 'r3.wallet.history.events.STAGE_A_CASHOUT_REQUESTED',
  STAGE_B_NOTICE: 'r3.wallet.history.events.STAGE_B_NOTICE',
  STAGE_A_EXPIRED_TO_STAGE_B: 'r3.wallet.history.events.STAGE_A_EXPIRED_TO_STAGE_B',
  DIGITAL_SHOP_PURCHASE: 'r3.wallet.history.events.DIGITAL_SHOP_PURCHASE',
  LEGACY_BACKFILL: 'r3.wallet.history.events.LEGACY_BACKFILL',
  MYZEL_ACTIVITY: 'r3.wallet.history.events.MYZEL_ACTIVITY',
  MISSION_BUYIN: 'r3.wallet.history.events.MISSION_BUYIN',
  MISSION_ENTRY: 'r3.wallet.history.events.MISSION_ENTRY',
};

export const EVENT_OTHER_KEY = 'r3.wallet.history.events.OTHER';

/** Clave i18n legible para un event_type del ledger (con fallback OTHER). */
export const pEventLabelKey = (type) => EVENT_LABEL_KEY[type] || EVENT_OTHER_KEY;
