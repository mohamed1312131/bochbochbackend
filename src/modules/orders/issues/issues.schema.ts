import { z } from 'zod'

export const ISSUE_TYPES = [
  'NOT_RECEIVED',  // Colis non reçu
  'DAMAGED',       // Colis endommagé
  'WRONG_ADDRESS', // Mauvaise adresse
] as const
export type IssueType = (typeof ISSUE_TYPES)[number]

// PENDING is reserved in the column for future flexibility (auto-detected
// issues without a chosen resolution yet) but the create endpoint always
// sets one of the three real resolutions — required upfront per spec.
export const ISSUE_RESOLUTIONS = [
  'RESEND',        // Renvoyer la commande
  'REFUND',        // Rembourser la cliente
  'STORE_CREDIT',  // Crédit boutique
] as const
export type IssueResolution = (typeof ISSUE_RESOLUTIONS)[number]

export const createIssueSchema = z.object({
  issueType: z.enum(ISSUE_TYPES),
  resolution: z.enum(ISSUE_RESOLUTIONS),
  notes: z.string().max(500).nullable().optional(),
})

export type CreateIssueInput = z.infer<typeof createIssueSchema>
