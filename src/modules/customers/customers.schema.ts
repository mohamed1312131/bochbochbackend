import { z } from 'zod'
import { MAX_DEFAULT_DISCOUNT } from './customers.types'

export const listCustomersQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  q: z.string().optional(),
})

export const searchCustomersSchema = z.object({
  query: z.string().min(1, 'Search query is required.').max(100),
})

export const updateCustomerSchema = z.object({
  notes: z.string().max(1000).nullable().optional(),
  defaultDiscountAmount: z.number().int().min(0).max(MAX_DEFAULT_DISCOUNT).optional(),
  defaultDiscountExpiresAt: z.string().datetime().nullable().optional(),
})

export const listCustomerOrdersQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
})

export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>
export type SearchCustomersInput = z.infer<typeof searchCustomersSchema>
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>
export type ListCustomerOrdersQuery = z.infer<typeof listCustomerOrdersQuerySchema>