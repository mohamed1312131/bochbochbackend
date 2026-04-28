export type SubscriptionTier = 'TRIAL' | 'STANDARD' | 'PREMIUM'

export const PRODUCT_LIMITS: Record<SubscriptionTier, number> = {
  TRIAL: 10,
  STANDARD: 10,
  PREMIUM: Infinity,
}

export const MAX_IMAGES_PER_PRODUCT = 10