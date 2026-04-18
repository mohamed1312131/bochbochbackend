// Middleware factory: gate endpoint access by AI quota (per user, per feature).
// Reference: AI_MODULE.md §8, §9
//
// Returns 402 Payment Required when user has exhausted their monthly quota.
// Sets X-AI-Quota-* response headers regardless of outcome.
//
// Usage in route definition:
//   preHandler: requireQuota('analyze')
//
// Expects request.userId and request.userTier (set by authenticate middleware).

import type { FastifyRequest, FastifyReply, onRequestHookHandler } from 'fastify'
import type { QuotaFeature } from '../modules/ai/quota/quota.service'
import type { SubscriptionTier } from '../modules/ai/ai.types'
import { AppError } from '../utils/errors'

class QuotaExceededError extends AppError {
  constructor(feature: QuotaFeature, limit: number, resetAt: string) {
    super(
      402,
      `Monthly quota exceeded for ${feature} (${limit}/month). Upgrade or wait until ${resetAt}.`,
      'QUOTA_EXCEEDED',
    )
  }
}

export function requireQuota(feature: QuotaFeature): onRequestHookHandler {
  return async function requireQuotaHandler(
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    const userId = request.userId
    const tier = request.userTier as SubscriptionTier

    if (!userId || !tier) {
      throw new Error(
        'requireQuota must come after authenticate middleware — userId/tier missing',
      )
    }

    const result = await request.server.quotaService.check(userId, tier, feature)

    // Always set headers — useful even on success for UI state.
    reply.header('X-AI-Quota-Feature', feature)
    reply.header('X-AI-Quota-Limit', result.limit.toString())
    reply.header('X-AI-Quota-Remaining', result.remaining.toString())
    reply.header('X-AI-Quota-Reset', result.resetAt)

    if (!result.allowed) {
      throw new QuotaExceededError(feature, result.limit, result.resetAt)
    }
  }
}
