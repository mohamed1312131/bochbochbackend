import { z } from 'zod'
import { ORDER_STATUSES } from '../orders.types'

// Bulk actions (NEW_FEATURES_SPEC §1.7). Hard cap of 50 orderIds per
// request — keeps the per-call latency bounded and gives us a clean
// rate-limit anchor.
export const BULK_MAX_ORDER_IDS = 50

export const bulkStatusSchema = z
  .object({
    orderIds: z
      .array(z.string().uuid())
      .min(1, 'Au moins une commande est requise.')
      .max(
        BULK_MAX_ORDER_IDS,
        `Maximum ${BULK_MAX_ORDER_IDS} commandes par opération.`,
      ),
    newStatus: z.enum(ORDER_STATUSES),
  })
  .strict()

export type BulkStatusInput = z.infer<typeof bulkStatusSchema>

export const bulkCancelSchema = z
  .object({
    orderIds: z
      .array(z.string().uuid())
      .min(1, 'Au moins une commande est requise.')
      .max(
        BULK_MAX_ORDER_IDS,
        `Maximum ${BULK_MAX_ORDER_IDS} commandes par opération.`,
      ),
  })
  .strict()

export type BulkCancelInput = z.infer<typeof bulkCancelSchema>
