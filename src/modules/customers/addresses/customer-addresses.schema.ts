import { z } from 'zod'
import { TUNISIA_GOVERNORATES } from '../../orders/orders.types'
import {
  MAX_ADDRESS_CITY_LENGTH,
  MAX_ADDRESS_DELIVERY_NOTES_LENGTH,
  MAX_ADDRESS_LABEL_LENGTH,
  MAX_ADDRESS_LINE_LENGTH,
} from './customer-addresses.types'

// POST /customers/:id/addresses
export const createAddressSchema = z
  .object({
    label: z
      .string()
      .trim()
      .max(
        MAX_ADDRESS_LABEL_LENGTH,
        `Le libellé ne doit pas dépasser ${MAX_ADDRESS_LABEL_LENGTH} caractères.`,
      )
      .optional()
      .nullable(),
    addressLine: z
      .string()
      .trim()
      .min(1, 'L\'adresse est requise.')
      .max(
        MAX_ADDRESS_LINE_LENGTH,
        `L'adresse ne doit pas dépasser ${MAX_ADDRESS_LINE_LENGTH} caractères.`,
      ),
    city: z
      .string()
      .trim()
      .min(1, 'La ville est requise.')
      .max(
        MAX_ADDRESS_CITY_LENGTH,
        `La ville ne doit pas dépasser ${MAX_ADDRESS_CITY_LENGTH} caractères.`,
      ),
    governorate: z.enum(TUNISIA_GOVERNORATES),
    deliveryNotes: z
      .string()
      .trim()
      .max(
        MAX_ADDRESS_DELIVERY_NOTES_LENGTH,
        `Les notes ne doivent pas dépasser ${MAX_ADDRESS_DELIVERY_NOTES_LENGTH} caractères.`,
      )
      .optional()
      .nullable(),
    isDefault: z.boolean().optional(),
  })
  .strict()

export type CreateAddressInput = z.infer<typeof createAddressSchema>

// PATCH /customers/:id/addresses/:addrId
// Note: `isDefault` is intentionally excluded — the dedicated
// `/default` endpoint owns that flip. Trying to set it here yields a
// 400 (strict mode).
export const updateAddressSchema = z
  .object({
    label: z
      .string()
      .trim()
      .max(MAX_ADDRESS_LABEL_LENGTH)
      .optional()
      .nullable(),
    addressLine: z
      .string()
      .trim()
      .min(1, 'L\'adresse est requise.')
      .max(MAX_ADDRESS_LINE_LENGTH)
      .optional(),
    city: z
      .string()
      .trim()
      .min(1, 'La ville est requise.')
      .max(MAX_ADDRESS_CITY_LENGTH)
      .optional(),
    governorate: z.enum(TUNISIA_GOVERNORATES).optional(),
    deliveryNotes: z
      .string()
      .trim()
      .max(MAX_ADDRESS_DELIVERY_NOTES_LENGTH)
      .optional()
      .nullable(),
  })
  .strict()
  .refine(
    (v) => Object.keys(v).length > 0,
    'Au moins un champ à modifier est requis.',
  )

export type UpdateAddressInput = z.infer<typeof updateAddressSchema>
