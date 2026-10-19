import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { BadRequestError, NotFoundError } from '../../../utils/errors'
import { ALLOWED_TRANSITIONS, type OrderStatus } from '../orders.types'
import type { OrderService } from '../orders.service'

export interface BulkResultRow {
  orderId: string
  ok: boolean
  error?: string
}

export interface BulkResult {
  updated: number
  results: BulkResultRow[]
}

/**
 * Bulk-action service (NEW_FEATURES_SPEC §1.7). Pre-validates every
 * order in one read pass; rejects the whole batch with 400 if any
 * pre-check fails. Only after pre-validation passes does it call
 * `OrderService.updateStatus` per orderId. Failures in the write
 * phase return a 207-style partial-progress payload at the caller.
 *
 * v1 is NOT strictly transactional across orders — a true shared-tx
 * implementation would require extracting the long updateStatus body.
 * Pre-validation gets us most of the way to "all or nothing" because
 * the common failure modes (wrong tenant, bad transition) are caught
 * before any write happens.
 */
export class BulkActionsService {
  constructor(
    private prisma: ExtendedPrismaClient,
    private orderService: OrderService,
  ) {}

  async bulkUpdateStatus(
    orderIds: string[],
    newStatus: OrderStatus,
    userId: string,
    boutiqueId: string,
  ): Promise<BulkResult> {
    return this.runBulk(orderIds, newStatus, userId, boutiqueId)
  }

  async bulkCancel(
    orderIds: string[],
    userId: string,
    boutiqueId: string,
  ): Promise<BulkResult> {
    return this.runBulk(orderIds, 'CANCELLED', userId, boutiqueId)
  }

  private async runBulk(
    orderIds: string[],
    newStatus: OrderStatus,
    userId: string,
    boutiqueId: string,
  ): Promise<BulkResult> {
    // De-dupe — a client UI bug shouldn't double-process the same id.
    const ids = [...new Set(orderIds)]

    // 1. Pre-validate phase: one query pulls every requested order
    //    scoped to the caller's tenant. Missing ids fail the batch.
    const rows = await this.prisma.order.findMany({
      where: {
        id: { in: ids },
        userId,
        boutiqueId,
        deletedAt: null,
      },
      select: { id: true, status: true },
    })

    if (rows.length !== ids.length) {
      const found = new Set(rows.map((r) => r.id))
      const missing = ids.filter((id) => !found.has(id))
      throw new NotFoundError(
        `Some orders were not found or do not belong to this boutique: ${missing.join(', ')}`,
      )
    }

    // 2. Per-order transition check. We collect all failures before
    //    throwing so the caller sees a complete list — not just the
    //    first bad one.
    const transitionErrors: BulkResultRow[] = []
    for (const row of rows) {
      const current = row.status as OrderStatus
      if (current === newStatus) continue // idempotent — no-op
      const allowed = ALLOWED_TRANSITIONS[current]
      if (!allowed.includes(newStatus)) {
        transitionErrors.push({
          orderId: row.id,
          ok: false,
          error: `Cannot transition from ${current} to ${newStatus}.`,
        })
      }
    }
    if (transitionErrors.length > 0) {
      // 400 with the full failure list — the API contract is "either
      // every order can transition or none do". The caller's UI is
      // expected to disable bulk actions when the selection is mixed.
      throw new BadRequestError(
        `Bulk operation rejected — ${transitionErrors.length} order(s) cannot transition: ` +
          transitionErrors
            .map((e) => `${e.orderId}: ${e.error}`)
            .join('; '),
      )
    }

    // 3. Write phase: sequential per-order updates via the existing
    //    single-order handler. Errors here are rare (would mean a
    //    race between pre-validate and write); we capture them per
    //    row instead of failing the whole batch — the caller can
    //    surface a partial-success snackbar.
    const results: BulkResultRow[] = []
    let updated = 0
    for (const id of ids) {
      try {
        await this.orderService.updateStatus(id, userId, boutiqueId, newStatus)
        results.push({ orderId: id, ok: true })
        updated++
      } catch (err: any) {
        results.push({
          orderId: id,
          ok: false,
          error: err?.message ?? 'Unknown error',
        })
      }
    }

    return { updated, results }
  }
}
