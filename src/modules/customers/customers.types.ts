export const MIN_ORDERS_FOR_PREDICTION = 4
export const MIN_ORDERS_FOR_RETURN_FLAG = 5
export const HIGH_RETURN_RATE_THRESHOLD = 0.3
export const MAX_DEFAULT_DISCOUNT = 100_000  // 100 TND in millimes
export const SEARCH_RESULT_LIMIT = 5
export const CUSTOMER_ORDERS_PAGE_SIZE = 10

export type CustomerSortBy = 'lastOrderDate' | 'totalSpent' | 'totalOrders'

// Customer profile constants (NEW_FEATURES_SPEC §2.1).
// Stored as VARCHAR(20) on customers; validated via Zod enum here.
export const CONTACT_CHANNELS = [
  'WHATSAPP',
  'SMS',
  'CALL',
  'INSTAGRAM_DM',
  'FACEBOOK_DM',
] as const
export type ContactChannel = (typeof CONTACT_CHANNELS)[number]

export const RISK_LEVELS = ['GREEN', 'YELLOW', 'RED'] as const
export type RiskLevel = (typeof RISK_LEVELS)[number]

export const RFM_SEGMENTS = [
  'CHAMPION',
  'LOYAL',
  'PROMISING',
  'AT_RISK',
  'DORMANT',
  'NEW',
] as const
export type RfmSegment = (typeof RFM_SEGMENTS)[number]

// Tag policy: small per-customer cap so the chip strip stays readable
// and Postgres array updates stay cheap.
export const MAX_TAGS_PER_CUSTOMER = 20
export const MAX_TAG_LENGTH = 50

// Auto-disable COD threshold (Feature 6 — RTO). Surfaced here so
// both updateToggles (Feature 3) and the RTO handler reference the
// same number.
export const COD_AUTO_DISABLE_THRESHOLD = 3