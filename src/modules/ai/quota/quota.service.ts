// Quota service — per-user, per-feature monthly AI call quotas.
// Reference: AI_MODULE.md §8 (tier quotas), §7 (Redis keys)
//
// Redis key shape:   ai:quota:{userId}:{feature}:{yyyymm}
// TTL:               ~40 days (ensures natural cleanup after month rollover)
// Reset behavior:    Calendar-based (yyyymm in key = automatic reset)
// Timezone for reset: Africa/Tunis
//
// Failure policy:
//   - check() returns allowed=true on Redis errors (fail-open, UX priority)
//   - increment() silently no-ops on Redis errors
//   - Both log to console; Sentry wiring arrives in Step 3.4 middleware

import type Redis from 'ioredis'
import * as Sentry from '@sentry/node'
import type { SubscriptionTier } from '../ai.types'

// ─── Types ─────────────────────────────────────────────────────────────────

export type QuotaFeature = 'analyze' | 'enhance' | 'captions'

export interface QuotaCheckResult {
  allowed: boolean
  used: number
  limit: number
  remaining: number
  /** ISO timestamp of when this quota window rolls over */
  resetAt: string
}

// ─── Tier limits ───────────────────────────────────────────────────────────

/**
 * Monthly quota limits per tier per feature.
 *
 * These are **initial values**. Tune based on beta data — per AI_MODULE.md §8.
 * Changing these requires a deploy (intentional — quota changes are pricing changes).
 */
const TIER_MONTHLY_QUOTAS: Record<SubscriptionTier, Record<QuotaFeature, number>> = {
  TRIAL:    { analyze: 15, enhance: 10, captions: 15 },
  STANDARD: { analyze: 2,  enhance: 0,  captions: 3  },
  PREMIUM:  { analyze: 1000, enhance: 600, captions: 1000 },
}

// ─── Constants ─────────────────────────────────────────────────────────────

/**
 * Key TTL — keeps a month's counter alive for ~40 days after the month ends.
 * Long enough for audit/debug, short enough that storage stays bounded.
 */
const QUOTA_KEY_TTL_SECONDS = 40 * 24 * 60 * 60 // 40 days

// ─── Service ───────────────────────────────────────────────────────────────

export class QuotaService {
  constructor(private readonly redis: Redis) {}

  /**
   * Check whether the user can make another call for this feature.
   *
   * Returns structured info so the HTTP layer can populate rate-limit headers.
   * Does NOT increment the counter — call increment() after the AI call succeeds.
   *
   * Never throws. Returns allowed=true on Redis errors (fail-open, UX priority).
   */
  async check(
    userId: string,
    tier: SubscriptionTier,
    feature: QuotaFeature,
  ): Promise<QuotaCheckResult> {
    const limit = this.getLimit(tier, feature)
    const resetAt = this.nextResetAtISO()

    // Feature disabled for this tier — no Redis call needed.
    if (limit === 0) {
      return { allowed: false, used: 0, limit: 0, remaining: 0, resetAt }
    }

    const key = this.makeKey(userId, feature)

    let used = 0
    try {
      const raw = await this.redis.get(key)
      used = raw === null ? 0 : parseInt(raw, 10)
      if (Number.isNaN(used)) used = 0
    } catch (err) {
      console.error('[QuotaService] Redis GET failed — failing open:', err)
      Sentry.captureException(err, { tags: { subsystem: 'ai-quota' } })
      return { allowed: true, used: 0, limit, remaining: limit, resetAt }
    }

    const remaining = Math.max(0, limit - used)
    const allowed = used < limit

    return { allowed, used, limit, remaining, resetAt }
  }

  /**
   * Increment the counter for this user/feature.
   * Call AFTER a successful AI call, not before (otherwise failed calls
   * still deduct quota).
   *
   * Silently no-ops on Redis errors — we log and continue rather than
   * bubble the error up to the user.
   */
  async increment(userId: string, feature: QuotaFeature): Promise<void> {
    const key = this.makeKey(userId, feature)

    try {
      // INCR creates the key with value 1 if it doesn't exist.
      // EXPIRE is a no-op if the key already has a TTL, so setting it
      // every time is cheap and self-healing.
      const pipeline = this.redis.multi()
      pipeline.incr(key)
      pipeline.expire(key, QUOTA_KEY_TTL_SECONDS)
      await pipeline.exec()
    } catch (err) {
      console.error('[QuotaService] Redis INCR failed — continuing:', err)
      Sentry.captureException(err, { tags: { subsystem: 'ai-quota' } })
    }
  }

  /**
   * Read current usage without any allowance check.
   * Used by settings/profile endpoints ("show me my quota").
   */
  async read(
    userId: string,
    tier: SubscriptionTier,
    feature: QuotaFeature,
  ): Promise<QuotaCheckResult> {
    return this.check(userId, tier, feature)
  }

  /**
   * Aggregate status for all three features at once.
   * Called by GET /ai/quota-status on every AI Studio hub open.
   *
   * Returns tier, per-feature counters (used/limit/remaining), and the
   * reset boundary. Resilient to Redis failures via the same fail-open
   * semantics as check() — the user sees fresh limits, not an error.
   */
  async getStatusForUser(
    userId: string,
    tier: SubscriptionTier,
  ): Promise<{
    tier: SubscriptionTier
    features: Record<QuotaFeature, { used: number; limit: number; remaining: number }>
    resetsAt: string
  }> {
    const features: QuotaFeature[] = ['analyze', 'enhance', 'captions']
    const [analyze, enhance, captions] = await Promise.all(
      features.map((f) => this.read(userId, tier, f)),
    )

    return {
      tier,
      features: {
        analyze: { used: analyze.used, limit: analyze.limit, remaining: analyze.remaining },
        enhance: { used: enhance.used, limit: enhance.limit, remaining: enhance.remaining },
        captions: { used: captions.used, limit: captions.limit, remaining: captions.remaining },
      },
      // All three share the same reset boundary — pick any.
      resetsAt: analyze.resetAt,
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private getLimit(tier: SubscriptionTier, feature: QuotaFeature): number {
    const tierLimits = TIER_MONTHLY_QUOTAS[tier]
    if (!tierLimits) {
      throw new Error(`Unknown subscription tier: ${tier}`)
    }
    const limit = tierLimits[feature]
    if (limit === undefined) {
      throw new Error(`Unknown quota feature: ${feature}`)
    }
    return limit
  }

  private makeKey(userId: string, feature: QuotaFeature): string {
    const yyyymm = this.currentYearMonth()
    return `ai:quota:${userId}:${feature}:${yyyymm}`
  }

  /**
   * Current year-month as YYYYMM in Africa/Tunis timezone.
   * Africa/Tunis = UTC+1 year-round (no DST since 2008).
   *
   * At 23:00 UTC on April 30, it's 00:00 Tunis May 1 → returns "202605".
   */
  private currentYearMonth(): string {
    const now = new Date()
    const tunis = new Date(now.getTime() + 60 * 60 * 1000) // +1 hour
    const year = tunis.getUTCFullYear()
    const month = String(tunis.getUTCMonth() + 1).padStart(2, '0')
    return `${year}${month}`
  }

  /**
   * Next reset timestamp in ISO format.
   * Always the 1st of next month at 00:00 Africa/Tunis (23:00 UTC previous day).
   */
  private nextResetAtISO(): string {
    const now = new Date()
    const tunis = new Date(now.getTime() + 60 * 60 * 1000)

    const year = tunis.getUTCFullYear()
    const month = tunis.getUTCMonth() // 0-indexed

    // First day of next month at 00:00 Tunis = 23:00 UTC on last day of current month
    const nextMonth = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0))
    nextMonth.setUTCHours(nextMonth.getUTCHours() - 1) // -1 for Tunis offset

    return nextMonth.toISOString()
  }
}