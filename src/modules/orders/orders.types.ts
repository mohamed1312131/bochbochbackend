export const ORDER_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
] as const

export type OrderStatus = typeof ORDER_STATUSES[number]

export const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING:   ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['SHIPPED', 'CANCELLED'],
  SHIPPED:   ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: [],
}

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