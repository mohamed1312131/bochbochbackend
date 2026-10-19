export const ORDER_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'EXCHANGE_IN_PROGRESS',
  'ISSUE_OPEN',
  'RTO_IN_TRANSIT',
  'RTO_RECEIVED',
  'PARTIALLY_SHIPPED',
] as const

export type OrderStatus = typeof ORDER_STATUSES[number]

export const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING:              ['CONFIRMED', 'CANCELLED'],
  CONFIRMED:            ['SHIPPED', 'CANCELLED', 'PARTIALLY_SHIPPED'],
  SHIPPED:              ['DELIVERED', 'CANCELLED', 'EXCHANGE_IN_PROGRESS', 'ISSUE_OPEN', 'RTO_IN_TRANSIT', 'PARTIALLY_SHIPPED'],
  DELIVERED:            ['EXCHANGE_IN_PROGRESS', 'ISSUE_OPEN'],
  CANCELLED:            [],
  // EXCHANGE_IN_PROGRESS → DELIVERED only. Cancelling from this state is
  // not supported in v1 because the existing CANCELLED handler restores
  // stock from committed_quantity, which is already 0 by the time an
  // exchange starts (orders entered exchange from SHIPPED or DELIVERED,
  // both past the SALE-time commit). Restoring would either fail the CAS
  // or double-credit the seller's stock. To undo an exchange, soft-delete
  // the OrderExchange row directly.
  EXCHANGE_IN_PROGRESS: ['DELIVERED'],
  // ISSUE_OPEN is terminal in v1. The issue create endpoint already
  // restored stock and recorded the seller's chosen resolution; further
  // transitions would risk double-restore (CANCELLED path) or fall into
  // the EXCHANGE_IN_PROGRESS → DELIVERED committed-quantity edge case.
  // To undo, soft-delete the OrderIssue row directly.
  ISSUE_OPEN:           [],
  // RTO flow (Feature 6). Re-attempt sends it back to SHIPPED via the
  // regular PATCH /:id/status (status-only). RECEIVED branch carries
  // the side effects (stock restore + COD increment).
  RTO_IN_TRANSIT:       ['RTO_RECEIVED', 'SHIPPED'],
  // RTO_RECEIVED is terminal in v1, same rationale as ISSUE_OPEN.
  RTO_RECEIVED:         [],
  // PARTIALLY_SHIPPED (Feature 7). Exits to DELIVERED (clears committed
  // for SHIPPED items via existing DELIVERED handler) or CANCELLED
  // (restores committed via existing CANCELLED handler — safe because
  // partial-fulfill is record-keeping only and does not touch stock).
  PARTIALLY_SHIPPED:    ['DELIVERED', 'CANCELLED'],
}

// Per-item fulfillment status for partial-shipment flow (Feature 7).
// Stored as VARCHAR(20) on OrderItem.fulfillmentStatus.
//  - PENDING: default for newly-created items, before partial-fulfill ran
//  - SHIPPED: item left in this partial-fulfill batch
//  - BACKORDERED: item kept behind (waiting on stock)
// NB: this is independent of the parent Order.status — an order may
// be PARTIALLY_SHIPPED while its items are split SHIPPED/BACKORDERED.
export const ITEM_FULFILLMENT_STATUSES = [
  'PENDING',
  'SHIPPED',
  'BACKORDERED',
] as const
export type ItemFulfillmentStatus = (typeof ITEM_FULFILLMENT_STATUSES)[number]

// Reason codes for an RTO event (NEW_FEATURES_SPEC §1.3). Stored as
// VARCHAR(20) on Order.rtoReason; validated via Zod here.
export const RTO_REASONS = [
  'REFUSED',        // Client a refusé
  'UNREACHABLE',    // Client injoignable
  'ADDRESS_ERROR',  // Adresse incorrecte
  'OTHER',
] as const
export type RtoReason = (typeof RTO_REASONS)[number]

// The two RTO target statuses callable on POST /:id/rto. SHIPPED
// reverts go through the regular PATCH /:id/status path (clean
// status-only transition).
export const RTO_TARGET_STATUSES = ['RTO_IN_TRANSIT', 'RTO_RECEIVED'] as const
export type RtoTargetStatus = (typeof RTO_TARGET_STATUSES)[number]

export const RETURN_REASONS = [
  'DEFECTIVE',
  'WRONG_ITEM',
  'CHANGED_MIND',
  'REFUSED',
  'OTHER',
] as const

export type ReturnReason = typeof RETURN_REASONS[number]

export const RETURN_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const
export type ReturnStatus = typeof RETURN_STATUSES[number]

export const CAMPAIGN_PLATFORMS = ['FACEBOOK', 'INSTAGRAM', 'TIKTOK'] as const
export type CampaignPlatform = typeof CAMPAIGN_PLATFORMS[number]

export const TUNISIA_GOVERNORATES = [
  'Tunis', 'Ariana', 'Ben Arous', 'Manouba',
  'Nabeul', 'Zaghouan', 'Bizerte', 'Béja',
  'Jendouba', 'Kef', 'Siliana', 'Sousse',
  'Monastir', 'Mahdia', 'Sfax', 'Kairouan',
  'Kasserine', 'Sidi Bouzid', 'Gabes', 'Mednine',
  'Tataouine', 'Gafsa', 'Tozeur', 'Kebili',
] as const

export type TunisiaGovernorate = typeof TUNISIA_GOVERNORATES[number]

// Max return shipping cost — 50 TND (data entry guard)
export const MAX_RETURN_SHIPPING_COST = 50_000