import { z } from 'zod'

const periodSchema = z.object({
  period: z.enum(['today', 'week', 'month']).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
})

export const profitQuerySchema = periodSchema
export const profitTrendQuerySchema = periodSchema

export type ProfitQuery = z.infer<typeof profitQuerySchema>