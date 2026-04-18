import { z } from 'zod'
import { RETURN_REASONS, MAX_RETURN_SHIPPING_COST } from '../orders.types'

export const createReturnSchema = z.object({
  orderItemId: z.string().uuid(),
  quantityReturned: z.number().int().min(1),
  reason: z.enum(RETURN_REASONS),
  refundAmount: z.number().int().min(0),
  returnShippingCost: z.number().int().min(0).max(MAX_RETURN_SHIPPING_COST),
  notes: z.string().max(500).nullable().optional(),
})

export const updateReturnStatusSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED'] as const),
})

export type CreateReturnInput = z.infer<typeof createReturnSchema>
export type UpdateReturnStatusInput = z.infer<typeof updateReturnStatusSchema>