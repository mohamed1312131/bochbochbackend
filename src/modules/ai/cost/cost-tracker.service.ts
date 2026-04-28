// Cost tracker — daily AI spend accumulator with hard ceiling.
// Reference: AI_MODULE.md §10 (cost controls)
//
// Purpose: Last-line defense against cost explosions. When daily spend
// exceeds the configured ceiling, all AI calls return 503 until midnight.
//
// Redis keys:
//   ai:cost:daily:{yyyymmdd}            INT millicents (global, all users)
//   ai:cost:user:{userId}:{yyyymmdd}    INT millicents (per-user; unused v1)
// TTL: 3 days (enough for debugging, short enough to stay tidy)
//
// Failure policy:
//   - check() fails open on Redis errors (UX priority)
//   - record() silently no-ops on Redis errors
//   - All errors logged to console; Sentry wiring in Step 3.4 middleware

import type Redis from 'ioredis'
import * as Sentry from '@sentry/node'

// ─── Types ─────────────────────────────────────────────────────────────────

export interface CostCheckResult {
  allowed: boolean
  /** Spent today in millicents (1 cent = 1000 millicents) */
  spentMillicents: number
  /** Daily ceiling in millicents */
  ceilingMillicents: number
  /** ISO timestamp of when this counter rolls over (midnight Tunis) */
  resetAt: string
}

// ─── Constants ─────────────────────────────────────────────────────────────

/**
 * Key TTL — 3 days covers weekend debugging, stays tidy.
 * Global ceiling shouldn't matter after today anyway.
 */
const COST_KEY_TTL_SECONDS = 3 * 24 * 60 * 60 // 3 days

/**
 * USD to millicents. $1 = 100 cents = 100,000 millicents.
 * Keep conversions explicit — no float math on money.
 */
const MILLICENTS_PER_USD = 100_000

// ─── Service ───────────────────────────────────────────────────────────────

export class CostTracker {
  private readonly ceilingMillicents: number

  constructor(
    private readonly redis: Redis,
    /** Daily ceiling in USD. Comes from AI_DAILY_COST_CEILING_USD env var. */
    ceilingUsd: number,
  ) {
    if (!Number.isFinite(ceilingUsd) || ceilingUsd <= 0) {
      throw new Error(
        `CostTracker: ceilingUsd must be a positive finite number (got ${ceilingUsd})`,
      )
    }
    this.ceilingMillicents = Math.round(ceilingUsd * MILLICENTS_PER_USD)
  }

  /**
   * Check if another AI call is allowed under today's cost ceiling.
   *
   * Does NOT charge anything. Call record() after the AI call to log cost.
   * Never throws — fails open on Redis errors.
   */
  async check(): Promise<CostCheckResult> {
    const resetAt = this.nextResetAtISO()
    const key = this.dailyGlobalKey()

    let spent = 0
    try {
      const raw = await this.redis.get(key)
      spent = raw === null ? 0 : parseInt(raw, 10)
      if (Number.isNaN(spent)) spent = 0
    } catch (err) {
      console.error('[CostTracker] Redis GET failed — failing open:', err)
      Sentry.captureException(err, { tags: { subsystem: 'ai-cost-tracker' } })
      return {
        allowed: true,
        spentMillicents: 0,
        ceilingMillicents: this.ceilingMillicents,
        resetAt,
      }
    }

    return {
      allowed: spent < this.ceilingMillicents,
      spentMillicents: spent,
      ceilingMillicents: this.ceilingMillicents,
      resetAt,
    }
  }

  /**
   * Record cost from a completed AI call.
   * Updates both the global daily total and the per-user daily total.
   *
   * Silently no-ops on Redis errors. If accounting breaks, serving users
   * is still the priority — we'll notice the Redis outage via other monitors.
   */
  async record(costMillicents: number, userId: string): Promise<void> {
    if (!Number.isFinite(costMillicents) || costMillicents < 0) {
      console.error(
        `[CostTracker] Ignoring invalid cost: ${costMillicents} for user ${userId}`,
      )
      Sentry.captureMessage('CostTracker: invalid cost input', {
        level: 'warning',
        tags: { subsystem: 'ai-cost-tracker' },
        extra: { userId, costMillicents },
      })
      return
    }

    // INCRBY is a no-op-equivalent for 0, but still triggers EXPIRE,
    // so guard against the common case of "call was free (mock provider)".
    if (costMillicents === 0) return

    const globalKey = this.dailyGlobalKey()
    const userKey = this.dailyUserKey(userId)

    try {
      const pipeline = this.redis.multi()
      pipeline.incrby(globalKey, costMillicents)
      pipeline.expire(globalKey, COST_KEY_TTL_SECONDS)
      pipeline.incrby(userKey, costMillicents)
      pipeline.expire(userKey, COST_KEY_TTL_SECONDS)
      await pipeline.exec()
    } catch (err) {
      console.error('[CostTracker] Redis INCRBY failed — continuing:', err)
      Sentry.captureException(err, { tags: { subsystem: 'ai-cost-tracker' } })
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private dailyGlobalKey(): string {
    return `ai:cost:daily:${this.currentYearMonthDay()}`
  }

  private dailyUserKey(userId: string): string {
    return `ai:cost:user:${userId}:${this.currentYearMonthDay()}`
  }

  /**
   * Current year-month-day as YYYYMMDD in Africa/Tunis timezone.
   */
  private currentYearMonthDay(): string {
    const now = new Date()
    const tunis = new Date(now.getTime() + 60 * 60 * 1000) // UTC+1
    const year = tunis.getUTCFullYear()
    const month = String(tunis.getUTCMonth() + 1).padStart(2, '0')
    const day = String(tunis.getUTCDate()).padStart(2, '0')
    return `${year}${month}${day}`
  }

  /**
   * Midnight Tunis tomorrow = 23:00 UTC today.
   */
  private nextResetAtISO(): string {
    const now = new Date()
    const tunis = new Date(now.getTime() + 60 * 60 * 1000)

    const year = tunis.getUTCFullYear()
    const month = tunis.getUTCMonth()
    const day = tunis.getUTCDate()

    // Midnight tomorrow in Tunis
    const tomorrow = new Date(Date.UTC(year, month, day + 1, 0, 0, 0))
    tomorrow.setUTCHours(tomorrow.getUTCHours() - 1) // -1 for Tunis offset

    return tomorrow.toISOString()
  }
}