import { z } from 'zod'
import { STOCK_MOVEMENT_TYPES, ADJUSTMENT_REASON_CODES } from './stock.types'

export const restockSchema = z.object({
  quantity: z.number().int().positive(),
  costPerUnitMillimes: z.number().int().positive(),
  supplierName: z.string().max(200).optional(),
  notes: z.string().max(1000).optional(),
  idempotencyKey: z.string().min(1).max(100),
})

export const adjustSchema = z.object({
  newOnHandQuantity: z.number().int().min(0),
  reasonCode: z.enum(ADJUSTMENT_REASON_CODES),
  notes: z.string().max(1000).optional(),
  photoUrl: z.string().url().optional(),
  idempotencyKey: z.string().min(1).max(100),
})

export const movementFiltersSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  types: z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',') : v),
    z.array(z.enum(STOCK_MOVEMENT_TYPES)).optional(),
  ),
  reasonCodes: z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',') : v),
    z.array(z.enum(ADJUSTMENT_REASON_CODES)).optional(),
  ),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
})

export const dormantDaysSchema = z.object({
  dormantDays: z.coerce.number().int().min(1).max(365).default(60),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})

export type RestockInput = z.infer<typeof restockSchema>
export type AdjustInput = z.infer<typeof adjustSchema>
export type MovementFiltersInput = z.infer<typeof movementFiltersSchema>
export type DormantDaysQuery = z.infer<typeof dormantDaysSchema>
