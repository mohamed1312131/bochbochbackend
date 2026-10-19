import cron from 'node-cron'
import * as Sentry from '@sentry/node'
import { prisma } from '../plugins/prisma'
import type { ExtendedPrismaClient } from '../plugins/prisma'

/**
 * RFM Nightly Cron (NEW_FEATURES_SPEC §2.3).
 *
 * Computes Recency / Frequency / Monetary scores per customer,
 * boutique-relative (tertiles, not fixed thresholds). Updates
 * `customer.rfmSegment` and `rfmUpdatedAt` in batch.
 *
 * Runs nightly at 02:00 Africa/Tunis. Single-instance — no advisory
 * lock needed because only one server runs the cron.
 */

export type RfmSegment =
  | 'CHAMPION'
  | 'LOYAL'
  | 'PROMISING'
  | 'AT_RISK'
  | 'DORMANT'
  | 'NEW'

interface CustomerAgg {
  customerId: string
  totalOrders: number
  totalSpent: number
  daysSinceLastOrder: number | null
}

interface BoutiqueRfmSummary {
  boutiqueId: string
  customerCount: number
  segmentCounts: Record<RfmSegment, number>
  changed: number
}

export function startRfmComputeJob() {
  // Nightly at 02:00 Tunis. The hour was chosen to avoid clashing with
  // weekly-summary email sends and to land well after the rolling daily
  // order load.
  cron.schedule(
    '0 2 * * *',
    async () => {
      console.log('[rfm-compute] Running RFM compute job...')
      try {
        await runRfmCompute()
      } catch (err) {
        Sentry.captureException(err, { tags: { subsystem: 'rfm-compute' } })
        console.error('[rfm-compute] Job failed:', err)
      }
    },
    { timezone: 'Africa/Tunis' },
  )

  console.log('[rfm-compute] RFM compute job scheduled (0 2 * * * Africa/Tunis)')
}

/**
 * Top-level orchestrator. Lists every non-deleted boutique and runs
 * [computeRfmForBoutique] for each. Errors in a single boutique are
 * captured to Sentry but don't abort the run.
 */
export async function runRfmCompute(
  prismaClient: ExtendedPrismaClient = prisma,
): Promise<BoutiqueRfmSummary[]> {
  const boutiques = await prismaClient.boutique.findMany({
    where: { deletedAt: null, archivedAt: null },
    select: { id: true },
  })

  const summaries: BoutiqueRfmSummary[] = []
  for (const b of boutiques) {
    try {
      const summary = await computeRfmForBoutique(prismaClient, b.id)
      summaries.push(summary)
    } catch (err) {
      Sentry.captureException(err, {
        tags: { subsystem: 'rfm-compute', boutiqueId: b.id },
      })
      console.error(`[rfm-compute] boutique ${b.id} failed:`, err)
    }
  }
  console.log(
    `[rfm-compute] Done. ${summaries.length} boutique(s) processed.`,
  )
  return summaries
}

/**
 * Compute and persist RFM segments for one boutique's customers.
 *
 * Algorithm:
 *  1. Aggregate per-customer R/F/M from non-cancelled, non-deleted orders.
 *  2. Customers with <2 orders → `NEW` immediately (no signal yet).
 *  3. From the eligible customers (>=2 orders), compute tertile cutoffs
 *     for each of R, F, M.
 *  4. Map each customer's raw R/F/M into a 1–3 score relative to the
 *     boutique's distribution.
 *  5. Apply segment rules.
 *  6. Update `rfmSegment` (and bump `rfmUpdatedAt`) only when the
 *     segment actually changed — mirrors the F5 `riskUpdatedAt` rule.
 */
export async function computeRfmForBoutique(
  prismaClient: ExtendedPrismaClient,
  boutiqueId: string,
): Promise<BoutiqueRfmSummary> {
  // 1. Per-customer aggregates. We include every customer in the
  //    boutique, even those with no orders — they get NEW.
  const aggs = await prismaClient.$queryRaw<
    Array<{
      customer_id: string
      total_orders: bigint | number
      total_spent: bigint | number
      last_order_date: Date | null
    }>
  >`
    SELECT
      c.id                                                    AS customer_id,
      COUNT(o.id)                                             AS total_orders,
      COALESCE(SUM(o.total_revenue - o.discount_amount), 0)   AS total_spent,
      MAX(o.created_at)                                       AS last_order_date
    FROM customers c
    LEFT JOIN orders o
      ON o.customer_id = c.id
     AND o.status != 'CANCELLED'
     AND o.deleted_at IS NULL
    WHERE c.boutique_id = ${boutiqueId}::uuid
      AND c.deleted_at IS NULL
    GROUP BY c.id
  `

  const now = Date.now()
  const customers: CustomerAgg[] = aggs.map((row) => {
    const totalOrders = Number(row.total_orders)
    const totalSpent = Number(row.total_spent)
    const daysSinceLastOrder = row.last_order_date
      ? Math.floor(
          (now - new Date(row.last_order_date).getTime()) /
            (1000 * 60 * 60 * 24),
        )
      : null
    return {
      customerId: row.customer_id,
      totalOrders,
      totalSpent,
      daysSinceLastOrder,
    }
  })

  // 2. Bucket customers by eligibility for RFM scoring. Customers with
  //    <2 orders aren't enough signal — they map to NEW.
  const scoringEligible = customers.filter((c) => c.totalOrders >= 2)

  // Pre-fetch existing segment per customer so we can avoid a no-op
  // rfmUpdatedAt bump.
  const existing = await prismaClient.customer.findMany({
    where: {
      boutiqueId,
      deletedAt: null,
      id: { in: customers.map((c) => c.customerId) },
    },
    select: { id: true, rfmSegment: true },
  })
  const existingByCustomer = new Map(
    existing.map((e) => [e.id, e.rfmSegment]),
  )

  // 3. Tertiles. Need 2+ eligible customers to have a meaningful split.
  //    With 1 eligible customer, fall through to NEW for everyone.
  const segmentByCustomer = new Map<string, RfmSegment>()
  for (const c of customers) {
    if (c.totalOrders < 2) segmentByCustomer.set(c.customerId, 'NEW')
  }

  if (scoringEligible.length >= 2) {
    // For Recency: smaller daysSinceLastOrder is better. Treat null
    // (no orders) as +∞ — but those customers were already filtered
    // out by the totalOrders >= 2 condition.
    const r = scoringEligible.map((c) => c.daysSinceLastOrder ?? 0)
    const f = scoringEligible.map((c) => c.totalOrders)
    const m = scoringEligible.map((c) => c.totalSpent)

    const rCuts = tertiles(r) // ascending — lower R days = better
    const fCuts = tertiles(f) // ascending — higher F orders = better
    const mCuts = tertiles(m) // ascending — higher M spent = better

    for (const c of scoringEligible) {
      // Recency: invert direction (lower days → higher score).
      const rScore = inverseTertileScore(c.daysSinceLastOrder ?? 0, rCuts)
      const fScore = tertileScore(c.totalOrders, fCuts)
      const mScore = tertileScore(c.totalSpent, mCuts)
      segmentByCustomer.set(
        c.customerId,
        assignSegment(rScore, fScore, mScore),
      )
    }
  } else {
    // Boutique too small for meaningful tertiles — everyone is NEW.
    for (const c of scoringEligible) {
      segmentByCustomer.set(c.customerId, 'NEW')
    }
  }

  // 4. Persist. Only stamp rfmUpdatedAt when the segment actually
  //    changed (idempotent re-run is a no-op for that column).
  const segmentCounts: Record<RfmSegment, number> = {
    CHAMPION: 0,
    LOYAL: 0,
    PROMISING: 0,
    AT_RISK: 0,
    DORMANT: 0,
    NEW: 0,
  }
  let changed = 0
  const stampedAt = new Date()
  for (const [customerId, segment] of segmentByCustomer) {
    segmentCounts[segment]++
    const prior = existingByCustomer.get(customerId)
    if (prior === segment) continue
    await prismaClient.customer.update({
      where: { id: customerId },
      data: { rfmSegment: segment, rfmUpdatedAt: stampedAt },
    })
    changed++
  }

  return {
    boutiqueId,
    customerCount: customers.length,
    segmentCounts,
    changed,
  }
}

/**
 * Compute tertile cutoffs for an ascending-sorted array of numeric
 * scores. Returns the (0.333, 0.667) percentiles. Values below the
 * first cut → score 1, between cuts → score 2, above the second → 3.
 */
function tertiles(values: number[]): [number, number] {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return [0, 0]
  if (sorted.length === 1) return [sorted[0]!, sorted[0]!]
  const p1Idx = Math.floor((sorted.length - 1) * (1 / 3))
  const p2Idx = Math.floor((sorted.length - 1) * (2 / 3))
  return [sorted[p1Idx]!, sorted[p2Idx]!]
}

/** Higher value = higher score. */
function tertileScore(value: number, cuts: [number, number]): 1 | 2 | 3 {
  const [low, high] = cuts
  if (value <= low) return 1
  if (value <= high) return 2
  return 3
}

/** Lower value = higher score (Recency: fewer days = better). */
function inverseTertileScore(
  value: number,
  cuts: [number, number],
): 1 | 2 | 3 {
  const [low, high] = cuts
  if (value <= low) return 3
  if (value <= high) return 2
  return 1
}

/**
 * Map an (R, F, M) triple to a segment label. Order matters — the
 * first matching rule wins (Champion before Loyal because Champion is
 * the strict super-set).
 */
function assignSegment(r: 1 | 2 | 3, f: 1 | 2 | 3, m: 1 | 2 | 3): RfmSegment {
  if (r === 3 && f === 3 && m >= 2) return 'CHAMPION'
  if (f === 3 && r >= 2) return 'LOYAL'
  if (r === 3 && (f === 1 || f === 2)) return 'PROMISING'
  if (r === 1 && (f === 2 || f === 3)) return 'AT_RISK'
  if (r === 1 && f === 1) return 'DORMANT'
  return 'NEW'
}
