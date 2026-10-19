import { z } from 'zod'
import { RTO_REASONS, RTO_TARGET_STATUSES } from '../orders.types'

export const markRtoSchema = z.object({
  reason: z.enum(RTO_REASONS),
  status: z.enum(RTO_TARGET_STATUSES),
})

export type MarkRtoInput = z.infer<typeof markRtoSchema>
