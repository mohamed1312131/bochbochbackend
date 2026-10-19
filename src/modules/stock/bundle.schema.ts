import { z } from 'zod'

export const setBundleComponentsSchema = z.object({
  components: z
    .array(
      z.object({
        variantId: z.string().uuid(),
        quantity: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(20),
})

export type SetBundleComponentsInput = z.infer<typeof setBundleComponentsSchema>
