import { z } from 'zod'

export const BoutiqueResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  archivedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
})

export const BoutiqueListResponseSchema = z.object({
  data: z.array(BoutiqueResponseSchema),
})

export type BoutiqueResponse = z.infer<typeof BoutiqueResponseSchema>

export const ALLOWED_CATEGORIES = [
  'Vêtements',
  'Accessoires',
  'Beauté',
  'Alimentation',
  'Électronique',
  'Maison',
  'Services',
  'Autre',
] as const

export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/

export const boutiquePatchBody = z.object({
  name: z.string().min(1).max(120).optional(),
  category: z.enum(ALLOWED_CATEGORIES).optional(),
  city: z.string().min(1).max(50).optional(),
  brandColor: z.string().regex(HEX_COLOR_RE).optional(),
  address: z.string().max(255).optional(),
  email: z.string().email().max(255).optional(),
  mf: z.string().max(20).optional(),
})

export type BoutiquePatchInput = z.infer<typeof boutiquePatchBody>
