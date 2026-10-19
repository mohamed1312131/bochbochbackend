import { z } from 'zod'

export const productVariantInputSchema = z.object({
  stockQuantity: z.number().int().min(0).default(0),
  costPrice: z.number().int().positive().nullable().optional(),
  sellPrice: z.number().int().positive().nullable().optional(),
  attributes: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        value: z.string().min(1).max(255),
      })
    )
    .min(1),
})

export const createProductSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().max(2000).optional(),
  category: z.string().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  baseCostPrice: z.number().int().positive(),
  baseSellPrice: z.number().int().positive(),
  initialStock: z.number().int().min(0).default(0),
  lowStockThreshold: z.number().int().min(0).optional(),
  backorderEnabled: z.boolean().optional(),
  isBundle: z.boolean().optional(),
  variants: z.array(productVariantInputSchema).max(50).optional(),
})

export const updateProductSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(2000).optional(),
  category: z.string().max(100).optional(),
  categoryId: z.string().uuid().nullable().optional(),
  baseCostPrice: z.number().int().positive().optional(),
  baseSellPrice: z.number().int().positive().optional(),
  isActive: z.boolean().optional(),
  lowStockThreshold: z.number().int().min(0).nullable().optional(),
  backorderEnabled: z.boolean().optional(),
})

export const quickStockUpdateSchema = z.object({
  quantity: z.number().int().min(0),
  variantUpdatedAt: z.string().datetime(),
})

export const attachImageSchema = z.object({
  cloudinaryPublicId: z.string().min(1),
  url: z.string().url(),
  isPrimary: z.boolean().default(false),
  altText: z.string().max(255).optional(),
})

export const listProductsQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  name: z.string().optional(),
  category: z.string().optional(),
  isActive: z.coerce.boolean().optional(),
})

export type ProductVariantInput = z.infer<typeof productVariantInputSchema>
export type CreateProductInput = z.infer<typeof createProductSchema>
export type UpdateProductInput = z.infer<typeof updateProductSchema>
export type QuickStockUpdateInput = z.infer<typeof quickStockUpdateSchema>
export type AttachImageInput = z.infer<typeof attachImageSchema>
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>