// AI analyze service — orchestrates: session validation, breaker check,
// provider call, quota increment, cost record, DB writes.
// Reference: Step 5 design doc.

import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import type { CircuitBreaker } from '../breaker/circuit-breaker.service'
import type { QuotaService } from '../quota/quota.service'
import type { CostTracker } from '../cost/cost-tracker.service'
import type { TextProvider } from '../providers/types'
import {
  AppError,
  BadRequestError,
  NotFoundError,
} from '../../../utils/errors'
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
    private readonly prisma: ExtendedPrismaClient,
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
    boutiqueId: string,
    _tier: SubscriptionTier,
  ): Promise<{ response: AnalyzeRouteResponse; cached: boolean }> {
    // ─── 1. Session + photo validation ─────────────────────────────────────
    const session = await this.prisma.aiSession.findFirst({
      where: { id: sessionId, userId, boutiqueId },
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

    if (session.status !== 'ACTIVE') {
      throw new BadRequestError(
        `Cannot analyze session in status ${session.status}`,
      )
    }

    // ─── 1a. Idempotent cache hit ──────────────────────────────────────────
    // If there are no UPLOADED photos left but a prior ANALYZE generation
    // exists on this session, return that previous result unchanged.
    // Preserves quota and cost when the seller re-enters the hub without
    // uploading new photos. A fresh UPLOADED photo falls through to the
    // normal path below.
    if (session.photos.length === 0) {
      const cached = await this.findLatestAnalysisForSession(sessionId)
      if (cached) {
        return { response: cached, cached: true }
      }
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
          boutiqueId,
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
      response: {
        generationId: generation.id,
        sessionId,
        analysis,
        photosAnalyzed: session.photos.length,
        confidence: analysis.confidence,
        tokensUsed: providerResponse.metadata.tokensUsed,
        costMillicents: providerResponse.metadata.costMillicents,
        generatedAt: generation.createdAt.toISOString(),
      },
      cached: false,
    }
  }

  /**
   * Reconstruct the most recent ANALYZE result for a session from DB.
   * Returns null when no prior analyze exists or its stored payload is
   * unparseable (in which case the caller should surface BadRequest rather
   * than mask a broken row).
   *
   * photosAnalyzed is sourced from the count of photos linked to THIS
   * generation (analyzeGenerationId match) — not the session's current
   * photo count — so the number stays stable even if later uploads happen.
   *
   * Public so GET /sessions/:id/state can reuse it for rehydration.
   */
  async findLatestAnalysisForSession(
    sessionId: string,
  ): Promise<AnalyzeRouteResponse | null> {
    const gen = await this.prisma.aiGeneration.findFirst({
      where: { sessionId, type: 'ANALYZE' },
      orderBy: { createdAt: 'desc' },
    })
    if (!gen) return null

    let analysis: AnalyzeResult
    try {
      analysis = analyzeResultSchema.parse(JSON.parse(gen.rawResponse))
    } catch {
      // Stored payload doesn't match current schema — treat as no cache so
      // the caller falls through to the fresh-upload required path.
      return null
    }

    const photosAnalyzed = await this.prisma.aiSessionPhoto.count({
      where: { sessionId, analyzeGenerationId: gen.id },
    })

    return {
      generationId: gen.id,
      sessionId,
      analysis,
      photosAnalyzed,
      confidence: analysis.confidence,
      tokensUsed: gen.tokensUsed,
      costMillicents: gen.costMillicents,
      generatedAt: gen.createdAt.toISOString(),
    }
  }

  private buildPromptSnapshot(photoIds: string[]): string {
    const photoRefs = photoIds
      .map((id, i) => `<PHOTO_${i + 1}_ID=${id}>`)
      .join('\n')
    return `${ANALYZE_PROMPT}\n\n${photoRefs}`
  }
}
