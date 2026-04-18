import { z } from 'zod'
import { TUNISIA_GOVERNORATES, ORDER_STATUSES } from './orders.types'

// ─── Customer input ───────────────────────────────────────────────────────────

export const customerInputSchema = z.object({
  name: z.string().min(1).max(255),
  phone: z.string().min(1),
  address: z.string().max(500).optional(),
  city: z.string().max(100).optional(),
  governorate: z.enum(TUNISIA_GOVERNORATES).optional(),
})

// ─── Order item input ─────────────────────────────────────────────────────────

export const orderItemInputSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid(),
  quantity: z.number().int().min(1),
  unitPrice: z.number().int().min(0),
  // unitCost intentionally NOT accepted from client — fetched server-side
})

// ─── Create order ─────────────────────────────────────────────────────────────

export const createOrderSchema = z.object({
  customer: customerInputSchema,
  items: z.array(orderItemInputSchema).min(1),
  shippingCost: z.number().int().min(0).default(0),
  discountAmount: z.number().int().min(0).default(0),
  adSpend: z.number().int().min(0).default(0),
  adCampaignId: z.string().uuid().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
})

// ─── Update status ────────────────────────────────────────────────────────────

export const updateOrderStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES),
})

// ─── List orders ──────────────────────────────────────────────────────────────

export const listOrdersQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(ORDER_STATUSES).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
})

export type CreateOrderInput = z.infer<typeof createOrderSchema>
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>