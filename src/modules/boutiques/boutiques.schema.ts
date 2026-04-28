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
