import { z } from 'zod'
import { CAMPAIGN_PLATFORMS } from '../orders.types'

export const createCampaignSchema = z.object({
  name: z.string().min(1).max(255),
  platform: z.enum(CAMPAIGN_PLATFORMS),
  totalSpend: z.number().int().min(0),
  startDate: z.string().date(),
  endDate: z.string().date().nullable().optional(),
})

export const updateCampaignSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  platform: z.enum(CAMPAIGN_PLATFORMS).optional(),
  totalSpend: z.number().int().min(0).optional(),
  startDate: z.string().date().optional(),
  endDate: z.string().date().nullable().optional(),
})

export type CreateCampaignInput = z.infer<typeof createCampaignSchema>
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>