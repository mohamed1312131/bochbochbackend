import { z } from 'zod'

// Partial fulfillment (NEW_FEATURES_SPEC §1.5).
//  - SHIP_NOW: flip every in-stock item to SHIPPED and every backorder
//    item to BACKORDERED. Order status flips to PARTIALLY_SHIPPED.
//  - WAIT: no DB writes; return the would-be-split for UX preview.
// estimatedRestockDate is optional and applied to every backordered
// item in the same order (sellers rarely have per-item ETAs in v1).
export const partialFulfillSchema = z
  .object({
    action: z.enum(['SHIP_NOW', 'WAIT']),
    // ISO YYYY-MM-DD (same shape as F5 birthday) — converted to UTC
    // midnight Date in the service.
    estimatedRestockDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date au format YYYY-MM-DD requise.')
      .optional(),
  })
  .strict()

export type PartialFulfillInput = z.infer<typeof partialFulfillSchema>
