// AI module — shared types
// Step 1.2: placeholder. Real provider interfaces arrive in Step 1.3,
// real session/generation types arrive in Step 2.

/**
 * Subscription tiers that can use AI features.
 * Mirrors products.types.ts pattern.
 */
export type SubscriptionTier = 'TRIAL' | 'STANDARD' | 'PREMIUM'

/**
 * AI session status. Mirrors the DB CHECK constraint on ai_sessions.status.
 * Source of truth: migration 20260418130000 §6.
 */
export type AiSessionStatus = 'ACTIVE' | 'COMPLETED' | 'ABANDONED' | 'EXPIRED'

/**
 * AI session photo status. Mirrors the DB CHECK constraint.
 */
export type AiSessionPhotoStatus = 'UPLOADED' | 'ANALYZED' | 'ENHANCED' | 'DROPPED'

/**
 * AI generation type. Extend as new AI features land.
 * Matches ai_generations.type column values.
 */
export type AiGenerationType = 'ANALYZE' | 'CAPTION' | 'ENHANCE' | 'WHATSAPP' | 'AD_CREATIVE'

/**
 * Platform destinations for captions / ads.
 */
export type AiPlatform = 'INSTAGRAM' | 'FACEBOOK' | 'TIKTOK' | 'WHATSAPP'