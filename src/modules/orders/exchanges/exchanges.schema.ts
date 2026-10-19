import { z } from 'zod'

// 200_000 millimes = 200 TND. Realistic upper bound for any single
// exchange-related cost line; guards against accidental data entry.
const MAX_COST = 200_000

export const createExchangeSchema = z.object({
  originalVariantId: z.string().uuid().nullable().optional(),
  newProductId: z.string().uuid(),
  newVariantId: z.string().uuid(),
  returnShippingCost: z.number().int().min(0).max(MAX_COST).nullable().optional(),
  redeliveryCost: z.number().int().min(0).max(MAX_COST).nullable().optional(),
  priceDifference: z.number().int().min(-MAX_COST).max(MAX_COST).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
})

export type CreateExchangeInput = z.infer<typeof createExchangeSchema>
