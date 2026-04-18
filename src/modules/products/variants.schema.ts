import { z } from 'zod'

export const createVariantSchema = z.object({
  stockQuantity: z.number().int().min(0).default(0),
  costPrice: z.number().int().positive().nullable().optional(),
  sellPrice: z.number().int().positive().nullable().optional(),
  imageId: z.string().uuid().nullable().optional(),
  attributes: z.array(
    z.object({
      name: z.string().min(1).max(100),
      value: z.string().min(1).max(255),
    })
  ).default([]),
})

export const updateVariantSchema = z.object({
  stockQuantity: z.number().int().min(0).optional(),
  costPrice: z.number().int().positive().nullable().optional(),
  sellPrice: z.number().int().positive().nullable().optional(),
  imageId: z.string().uuid().nullable().optional(),
  isActive: z.boolean().optional(),
})

export type CreateVariantInput = z.infer<typeof createVariantSchema>
export type UpdateVariantInput = z.infer<typeof updateVariantSchema>