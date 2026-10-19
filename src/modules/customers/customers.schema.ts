import { z } from 'zod'
import {
  CONTACT_CHANNELS,
  MAX_DEFAULT_DISCOUNT,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_CUSTOMER,
  RISK_LEVELS,
} from './customers.types'
import { TUNISIA_GOVERNORATES } from '../orders/orders.types'

export const listCustomersQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  q: z.string().optional(),
})

export const searchCustomersSchema = z.object({
  query: z.string().min(1, 'Search query is required.').max(100),
})

export const updateCustomerSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  phone: z.string().min(1).optional(),
  address: z.string().max(500).nullable().optional(),
  city: z.string().max(100).nullable().optional(),
  governorate: z.enum(TUNISIA_GOVERNORATES).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  defaultDiscountAmount: z.number().int().min(0).max(MAX_DEFAULT_DISCOUNT).optional(),
  defaultDiscountExpiresAt: z.string().datetime().nullable().optional(),
})

// At least one of the four fields required so callers don't accidentally
// hit the endpoint with an empty body. codEnabled added by F5 (RTO uses
// it; the v1 manual UX path also exposes it on the toggles row).
export const updateCustomerTogglesSchema = z
  .object({
    isBlocked: z.boolean().optional(),
    blockReason: z.string().max(500).nullable().optional(),
    requirePrepayment: z.boolean().optional(),
    codEnabled: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.isBlocked !== undefined ||
      d.blockReason !== undefined ||
      d.requirePrepayment !== undefined ||
      d.codEnabled !== undefined,
    { message: 'At least one toggle field is required.' },
  )

// Profile fields a seller can edit on a customer's identity (vs the
// /toggles + /risk endpoints which carry their own audit semantics).
// `tags` is a full replacement (not append) — the client always sends
// the full desired list. Empty array clears all tags.
export const updateCustomerProfileSchema = z
  .object({
    birthday: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Birthday must be YYYY-MM-DD.')
      .nullable()
      .optional(),
    preferredContactChannel: z.enum(CONTACT_CHANNELS).optional(),
    tags: z
      .array(z.string().min(1).max(MAX_TAG_LENGTH))
      .max(MAX_TAGS_PER_CUSTOMER)
      .optional(),
  })
  .refine(
    (d) =>
      d.birthday !== undefined ||
      d.preferredContactChannel !== undefined ||
      d.tags !== undefined,
    { message: 'At least one profile field is required.' },
  )

// Risk level + reason. riskUpdatedAt is server-stamped, not a client
// field. reason is optional but recommended ("3 refus COD", etc.).
export const updateCustomerRiskSchema = z.object({
  riskLevel: z.enum(RISK_LEVELS),
  riskReason: z.string().max(500).nullable().optional(),
})

export const listCustomerOrdersQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
})

export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>
export type SearchCustomersInput = z.infer<typeof searchCustomersSchema>
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>
export type UpdateCustomerTogglesInput = z.infer<typeof updateCustomerTogglesSchema>
export type UpdateCustomerProfileInput = z.infer<typeof updateCustomerProfileSchema>
export type UpdateCustomerRiskInput = z.infer<typeof updateCustomerRiskSchema>
export type ListCustomerOrdersQuery = z.infer<typeof listCustomerOrdersQuerySchema>