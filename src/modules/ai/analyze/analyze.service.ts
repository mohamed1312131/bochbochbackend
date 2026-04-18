// AI analyze service — orchestrates: session validation, breaker check,
// provider call, quota increment, cost record, DB writes.
// Reference: Step 5 design doc.

import { type PrismaClient } from '@prisma/client'
import type { CircuitBreaker } from '../breaker/circuit-breaker.service'
import type { QuotaService } from '../quota/quota.service'
import type { CostTracker } from '../cost/cost-tracker.service'
import type { TextProvider } from '../providers/types'
import {
  AppError,
  BadRequestError,
  NotFoundError,
} from '../../../utils/errors'
import { assertOwnership } from '../../../utils/assert-ownership'
import type { SubscriptionTier } from '../ai.types'
import {
  analyzeResultSchema,
  ANALYZE_PROMPT,
  ANALYZE_PROMPT_VERSION,
  GEMINI_ANALYZE_RESPONSE_SCHEMA,
  type AnalyzeResult,
  type AnalyzeRouteResponse,
} from './analyze.schema'

const CIRCUIT_PROVIDER_NAME = 'gemini'

export class AnalyzeService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly textProvider: TextProvider,
    private readonly circuitBreaker: CircuitBreaker,
    private readonly quotaService: QuotaService,
    private readonly costTracker: CostTracker,
  ) {}

  /**
   * Analyze all UPLOADED photos in a session.
   *
   * Flow:
   *   1. Load session + photos, validate ownership and status
   *   2. Check circuit breaker for Gemini
   *   3. Call Gemini via TextProvider.generate()
   *   4. Record breaker success/failure
   *   5. Parse + validate response
   *   6. Write ai_generation, update ai_session_photos (transactional)
   *   7. Increment quota, record cost
   *   8. Return formatted response
   */
  async analyze(
    sessionId: string,
    userId: string,
    _tier: SubscriptionTier,
  ): Promise<AnalyzeRouteResponse> {
    // ─── 1. Session + photo validation ─────────────────────────────────────
    const session = await this.prisma.aiSession.findUnique({
      where: { id: sessionId },
      include: {
        photos: {
          where: { status: 'UPLOADED' },
          orderBy: { displayOrder: 'asc' },
        },
      },
    })

    if (!session) {
      throw new NotFoundError('Session not found')
    }
    assertOwnership(session.userId, userId, 'Session')

    if (session.status !== 'ACTIVE') {
      throw new BadRequestError(
        `Cannot analyze session in status ${session.status}`,
      )
    }

    if (session.photos.length === 0) {
      throw new BadRequestError(
        'Session has no uploaded photos to analyze. Upload at least one photo first.',
      )
    }

    // ─── 2. Circuit breaker check ──────────────────────────────────────────
    const breakerState = await this.circuitBreaker.check(CIRCUIT_PROVIDER_NAME)

    const shouldProceed =
      breakerState.state === 'CLOSED' ||
      (breakerState.state === 'HALF_OPEN' && breakerState.canProbe === true)

    if (!shouldProceed) {
      throw new AppError(
        503,
        `AI service temporarily unavailable. Try again after ${breakerState.openUntil ?? 'a few seconds'}.`,
        'AI_PROVIDER_UNAVAILABLE',
      )
    }

    // ─── 3 & 4. Provider call with breaker-aware error handling ────────────
    const photoUrls = session.photos.map((p) => p.cloudinaryUrl)
    const photoIds = session.photos.map((p) => p.id)

    let providerResponse
    try {
      providerResponse = await this.textProvider.generate({
        prompt: ANALYZE_PROMPT,
        imageUrls: photoUrls,
        jsonSchema: GEMINI_ANALYZE_RESPONSE_SCHEMA,
        temperature: 0.3,
      })
      await this.circuitBreaker.recordSuccess(CIRCUIT_PROVIDER_NAME)
    } catch (err) {
      await this.circuitBreaker.recordFailure(CIRCUIT_PROVIDER_NAME)
      throw new AppError(
        502,
        `AI analysis failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        'AI_PROVIDER_ERROR',
      )
    }

    // ─── 5. Parse + validate response ──────────────────────────────────────
    let analysis: AnalyzeResult
    try {
      const json = JSON.parse(providerResponse.text)
      analysis = analyzeResultSchema.parse(json)
    } catch {
      await this.circuitBreaker.recordFailure(CIRCUIT_PROVIDER_NAME)
      throw new AppError(
        502,
        'AI returned malformed response. Please try again.',
        'AI_PARSE_ERROR',
      )
    }

    // ─── 6. Transactional DB writes ────────────────────────────────────────
    const promptSnapshot = this.buildPromptSnapshot(photoIds)

    const generation = await this.prisma.$transaction(async (tx) => {
      const gen = await tx.aiGeneration.create({
        data: {
          type: 'ANALYZE',
          provider: providerResponse.metadata.providerName,
          sessionId,
          userId,
          promptVersion: ANALYZE_PROMPT_VERSION,
          promptSnapshot,
          rawResponse: providerResponse.text,
          tokensUsed: providerResponse.metadata.tokensUsed,
          costMillicents: providerResponse.metadata.costMillicents,
          generationTimeMs: providerResponse.metadata.latencyMs,
        },
      })

      await tx.aiSessionPhoto.updateMany({
        where: {
          sessionId,
          status: 'UPLOADED',
        },
        data: {
          analyzeGenerationId: gen.id,
          status: 'ANALYZED',
        },
      })

      await tx.aiSession.update({
        where: { id: sessionId },
        data: {
          lastActivityAt: new Date(),
          totalCostMillicents: { increment: providerResponse.metadata.costMillicents },
        },
      })

      return gen
    })

    // ─── 7. Post-success accounting ────────────────────────────────────────
    await Promise.all([
      this.quotaService.increment(userId, 'analyze'),
      this.costTracker.record(
        providerResponse.metadata.costMillicents,
        userId,
      ),
    ])

    // ─── 8. Response ───────────────────────────────────────────────────────
    return {
      generationId: generation.id,
      sessionId,
      analysis,
      photosAnalyzed: session.photos.length,
      confidence: analysis.confidence,
      tokensUsed: providerResponse.metadata.tokensUsed,
      costMillicents: providerResponse.metadata.costMillicents,
      generatedAt: generation.createdAt.toISOString(),
    }
  }

  private buildPromptSnapshot(photoIds: string[]): string {
    const photoRefs = photoIds
      .map((id, i) => `<PHOTO_${i + 1}_ID=${id}>`)
      .join('\n')
    return `${ANALYZE_PROMPT}\n\n${photoRefs}`
  }
}
