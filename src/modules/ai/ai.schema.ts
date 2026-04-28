// AI module — Zod validation schemas
// Reference: AI_CAPTION_IMAGE_FLOW.md §11 (session lifecycle)
// Pattern mirrors src/modules/products/products.schema.ts

import { z } from 'zod'
import type { AiPlatform } from './ai.types'

// ─── Sessions ──────────────────────────────────────────────────────────────

/**
 * POST /api/v1/ai/sessions
 * productId and platform are both optional:
 *   - productId absent → user is working from a fresh photo, not a catalog product
 *   - platform absent → user hasn't chosen a destination platform yet
 */
export const createSessionSchema = z.object({
  productId: z.string().uuid().optional(),
  platform: z
    .enum(['INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'WHATSAPP'])
    .optional(),
  clientMetadata: z
    .object({
      appVersion: z.string().max(32).optional(),
      locale: z.string().max(10).optional(),
      deviceModel: z.string().max(100).optional(),
    })
    .optional(),
})

export type CreateSessionInput = z.infer<typeof createSessionSchema>

/**
 * GET /api/v1/ai/sessions/:id
 * PATCH /api/v1/ai/sessions/:id/abandon
 */
export const sessionIdParamSchema = z.object({
  id: z.string().uuid(),
})

export type SessionIdParam = z.infer<typeof sessionIdParamSchema>

export const photoSessionIdParamSchema = z.object({
  sessionId: z.string().uuid(),
})
export type PhotoSessionIdParam = z.infer<typeof photoSessionIdParamSchema>

/**
 * Client-visible session shape. Never includes internal fields like
 * totalCostMillicents — that's for admin/analytics only.
 */
export interface SessionResponse {
  id: string
  status: 'ACTIVE' | 'COMPLETED' | 'ABANDONED' | 'EXPIRED'
  productId: string | null
  platform: AiPlatform | null
  startedAt: string
  lastActivityAt: string
  completedAt: string | null
  abandonedAt: string | null
}

/**
 * One photo row in the SessionStateResponse payload.
 * Intentionally a strict subset of AiSessionPhoto — no internal fields
 * like contentHash or rejectedReason leak through here.
 */
export interface SessionStatePhoto {
  id: string
  cloudinaryUrl: string
  status: 'UPLOADED' | 'ANALYZED' | 'ENHANCED' | 'DROPPED'
  displayOrder: number
  uploadedAt: string
}

/**
 * Full hydration payload for GET /api/v1/ai/sessions/:id/state.
 * Lets Flutter rebuild the AI Studio UI in one round trip on app wake.
 * latestAnalysis uses the exact shape of the analyze cache-hit response
 * so the client doesn't branch on where the data came from.
 */
export interface SessionStateResponse {
  session: SessionResponse
  photos: SessionStatePhoto[]
  latestAnalysis:
    | import('./analyze/analyze.schema').AnalyzeRouteResponse
    | null
}
