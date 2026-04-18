export type SubscriptionTier = 'TRIAL' | 'FREE' | 'PRO'

export const PRODUCT_LIMITS: Record<SubscriptionTier, number> = {
  TRIAL: 10,
  FREE: 10,
  PRO: Infinity,
}

export const MAX_IMAGES_PER_PRODUCT = 10