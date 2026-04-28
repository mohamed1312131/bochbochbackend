// Circuit breaker — per-provider failure tracker with three-state state machine.
// Reference: AI_MODULE.md §11 (circuit breaker)
//
// States:
//   CLOSED     — normal operation, requests flow through
//   OPEN       — provider marked unhealthy, reject requests immediately
//   HALF_OPEN  — cooldown elapsed, allow ONE probe; success → CLOSED, failure → OPEN
//
// Redis keys:
//   ai:breaker:{provider}:state        STRING "CLOSED" | "OPEN" | "HALF_OPEN"
//   ai:breaker:{provider}:failures     INT rolling-window failure count
//   ai:breaker:{provider}:open_until   INT unix ms when OPEN → HALF_OPEN transition eligible
//   ai:breaker:{provider}:probe_token  STRING token held by exactly one request during HALF_OPEN
//
// Failure policy:
//   - check() fails CLOSED on Redis errors (UX priority — don't block on infra)
//   - record() methods silently no-op on Redis errors
//   - All errors logged to console; Sentry wiring in Step 3.4 middleware
//
// Thresholds are intentionally conservative:
//   5 failures in 60s trips the breaker
//   60s cooldown before half-open probe

import type Redis from 'ioredis'
import * as Sentry from '@sentry/node'

// ─── Types ─────────────────────────────────────────────────────────────────

export type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN'

export interface BreakerCheckResult {
  state: BreakerState
  /** When OPEN, ISO timestamp when the breaker becomes eligible for HALF_OPEN probe */
  openUntil?: string
  /** Whether this caller has been granted the HALF_OPEN probe slot */
  canProbe?: boolean
}

// ─── Constants ─────────────────────────────────────────────────────────────

/** Failures within this window trip the breaker */
const FAILURE_WINDOW_SECONDS = 60

/** Number of failures in window that trip the breaker */
const FAILURE_THRESHOLD = 5

/** How long the breaker stays OPEN before allowing a probe */
const OPEN_DURATION_MS = 60_000

/** How long Redis holds breaker keys after last activity — prevents unbounded storage */
const KEY_TTL_SECONDS = 10 * 60 // 10 minutes of inactivity → cleaned up

// ─── Service ───────────────────────────────────────────────────────────────

export class CircuitBreaker {
  constructor(private readonly redis: Redis) {}

  /**
   * Check the breaker state for a given provider.
   *
   * Returns:
   *   - CLOSED: caller may proceed normally
   *   - OPEN: caller MUST NOT call the provider; return 503 immediately
   *   - HALF_OPEN with canProbe=true: caller is the single probe, proceed
   *   - HALF_OPEN with canProbe=false: another request holds the probe, treat as OPEN
   *
   * Fails CLOSED on Redis errors — we'd rather serve a potentially-unhealthy
   * provider than block everyone on Redis outage.
   */
  async check(providerName: string): Promise<BreakerCheckResult> {
    const keys = this.keys(providerName)

    let state: BreakerState
    let openUntilMs: number | null = null

    try {
      const [rawState, rawOpenUntil] = await this.redis.mget(
        keys.state,
        keys.openUntil,
      )
      state = (rawState as BreakerState) ?? 'CLOSED'
      openUntilMs = rawOpenUntil ? parseInt(rawOpenUntil, 10) : null

      if (Number.isNaN(openUntilMs as number)) openUntilMs = null
    } catch (err) {
      console.error('[CircuitBreaker] Redis MGET failed — failing closed:', err)
      Sentry.captureException(err, { tags: { subsystem: 'ai-breaker' } })
      return { state: 'CLOSED' }
    }

    // CLOSED — fast path.
    if (state === 'CLOSED') {
      return { state: 'CLOSED' }
    }

    // OPEN — check if cooldown elapsed.
    if (state === 'OPEN') {
      if (openUntilMs !== null && Date.now() >= openUntilMs) {
        // Transition OPEN → HALF_OPEN and grant this caller the probe token.
        // The SET NX ensures exactly one caller wins the probe slot.
        const probeGranted = await this.tryGrantProbe(providerName, keys)
        if (probeGranted) {
          return { state: 'HALF_OPEN', canProbe: true }
        }
        // Another caller already took the probe slot — we still treat this as OPEN.
        return { state: 'OPEN', openUntil: new Date(openUntilMs).toISOString() }
      }
      return openUntilMs
        ? { state: 'OPEN', openUntil: new Date(openUntilMs).toISOString() }
        : { state: 'OPEN' }
    }

    // HALF_OPEN — someone else is probing; treat caller as blocked.
    return { state: 'HALF_OPEN', canProbe: false }
  }

  /**
   * Record a successful provider call.
   *
   * - In CLOSED state, no-op (absence of failure is the signal).
   * - In HALF_OPEN state, transition to CLOSED and reset failure counter.
   * - In OPEN state (shouldn't happen since we should have rejected), defensively clear.
   */
  async recordSuccess(providerName: string): Promise<void> {
    const keys = this.keys(providerName)

    try {
      const currentState = await this.redis.get(keys.state)

      if (currentState === 'HALF_OPEN' || currentState === 'OPEN') {
        // Probe succeeded → reset the breaker.
        const pipeline = this.redis.multi()
        pipeline.del(keys.state, keys.failures, keys.openUntil, keys.probeToken)
        await pipeline.exec()
      }
      // CLOSED + success = no action
    } catch (err) {
      console.error('[CircuitBreaker] recordSuccess failed — continuing:', err)
      Sentry.captureException(err, { tags: { subsystem: 'ai-breaker' } })
    }
  }

  /**
   * Record a failed provider call.
   *
   * - CLOSED: increment failure counter. If threshold crossed, trip to OPEN.
   * - HALF_OPEN: immediately trip back to OPEN for another cooldown.
   * - OPEN: no-op (we shouldn't even be calling the provider).
   */
  async recordFailure(providerName: string): Promise<void> {
    const keys = this.keys(providerName)

    try {
      const currentState = await this.redis.get(keys.state)

      // HALF_OPEN probe failed → open for another cooldown.
      if (currentState === 'HALF_OPEN') {
        await this.tripOpen(keys)
        return
      }

      // OPEN — shouldn't be hitting this, but be defensive.
      if (currentState === 'OPEN') {
        return
      }

      // CLOSED (or unset) — increment failure counter.
      // On first failure in window, also set TTL so the window is rolling.
      // Subsequent failures in the same window don't extend the TTL.
      const newCount = await this.redis.incr(keys.failures)

      if (newCount === 1) {
        await this.redis.expire(keys.failures, FAILURE_WINDOW_SECONDS)
      }

      if (newCount >= FAILURE_THRESHOLD) {
        await this.tripOpen(keys)
      }
    } catch (err) {
      console.error('[CircuitBreaker] recordFailure failed — continuing:', err)
      Sentry.captureException(err, { tags: { subsystem: 'ai-breaker' } })
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  /** Atomic: set state=OPEN and open_until=now+60s. */
  private async tripOpen(keys: BreakerKeys): Promise<void> {
    const openUntil = Date.now() + OPEN_DURATION_MS
    const pipeline = this.redis.multi()
    pipeline.set(keys.state, 'OPEN', 'EX', KEY_TTL_SECONDS)
    pipeline.set(keys.openUntil, openUntil.toString(), 'EX', KEY_TTL_SECONDS)
    // Clear failure counter — we've tripped, no point counting further.
    pipeline.del(keys.failures)
    // Clear any stale probe token from a previous cycle.
    pipeline.del(keys.probeToken)
    await pipeline.exec()
  }

  /**
   * Atomically attempt to grant the HALF_OPEN probe slot to this caller.
   * Uses SET NX so only the first caller in the race wins.
   * Returns true if this caller is the probe.
   */
  private async tryGrantProbe(
    providerName: string,
    keys: BreakerKeys,
  ): Promise<boolean> {
    const token = `probe-${providerName}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 10)}`

    // SET NX → "set if not exists" — only the first concurrent caller wins.
    // Short TTL — if the probe caller never follows up with success/failure,
    // another probe can take over after 30 seconds.
    const result = await this.redis.set(
      keys.probeToken,
      token,
      'EX',
      30,
      'NX',
    )

    if (result === 'OK') {
      // We won — flip state to HALF_OPEN.
      await this.redis.set(keys.state, 'HALF_OPEN', 'EX', KEY_TTL_SECONDS)
      return true
    }

    return false
  }

  private keys(providerName: string): BreakerKeys {
    const prefix = `ai:breaker:${providerName}`
    return {
      state: `${prefix}:state`,
      failures: `${prefix}:failures`,
      openUntil: `${prefix}:open_until`,
      probeToken: `${prefix}:probe_token`,
    }
  }
}

interface BreakerKeys {
  state: string
  failures: string
  openUntil: string
  probeToken: string
}
