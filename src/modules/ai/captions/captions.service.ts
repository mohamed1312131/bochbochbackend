import type { FastifyBaseLogger } from 'fastify'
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
import {
  captionsResultSchema,
  CAPTIONS_PROMPT_TEMPLATE,
  CAPTIONS_PROMPT_VERSION,
  GEMINI_CAPTIONS_RESPONSE_SCHEMA,
  type CaptionsRequest,
  type CaptionsResult,
  type CaptionsRouteResponse,
} from './captions.schema'

const CIRCUIT_PROVIDER_NAME = 'gemini'

/**
 * Shape of analyze data we rely on from ai_generations.raw_response.
 * We do NOT re-validate with the full analyze Zod schema here — only
 * a subset needed for captioning. This keeps captions loosely coupled
 * from analyze schema changes.
 */
interface AnalyzeDataForCaptions {
  title_suggestion: string
  category: string
  primary_color: string
  secondary_colors?: string[]
  materials?: string[]
  style_tags?: string[]
  target_audience?: string
  occasion_tags?: string[]
  confidence?: string
}

export class CaptionsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly textProvider: TextProvider,
    private readonly circuitBreaker: CircuitBreaker,
    private readonly quotaService: QuotaService,
    private readonly costTracker: CostTracker,
    private readonly logger: FastifyBaseLogger,
  ) {}

  /**
   * Generate 5 caption variations for an analyzed session.
   */
  async generate(
    sessionId: string,
    userId: string,
    request: CaptionsRequest,
  ): Promise<CaptionsRouteResponse> {
    // ─── Phase 1: session validation ────────────────────────────────────
    const session = await this.prisma.aiSession.findUnique({
      where: { id: sessionId },
      select: { id: true, userId: true, status: true },
    })

    if (!session) {
      throw new NotFoundError('Session not found')
    }
    assertOwnership(session.userId, userId, 'Session')

    if (session.status !== 'ACTIVE') {
      throw new BadRequestError(
        `Cannot generate captions for session in status ${session.status}`,
      )
    }

    // ─── Phase 2: load analyze data ─────────────────────────────────────
    const latestAnalyze = await this.prisma.aiGeneration.findFirst({
      where: { sessionId, type: 'ANALYZE' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, rawResponse: true },
    })

    if (!latestAnalyze) {
      throw new BadRequestError(
        'Analyze the photos before generating captions.',
      )
    }

    let analyzeData: AnalyzeDataForCaptions
    try {
      analyzeData = JSON.parse(latestAnalyze.rawResponse) as AnalyzeDataForCaptions
      if (!analyzeData.title_suggestion || !analyzeData.category) {
        throw new Error('Analyze data missing required fields')
      }
    } catch (err) {
      this.logger.error(
        {
          err,
          userId,
          sessionId,
          analyzeGenerationId: latestAnalyze.id,
        },
        'Captions: failed to parse analyze data',
      )
      throw new AppError(
        500,
        'Could not read prior analysis. Please re-analyze the photos.',
        'ANALYZE_DATA_INVALID',
      )
    }

    // ─── Phase 3: circuit breaker ───────────────────────────────────────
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

    // ─── Phase 4: build prompt ──────────────────────────────────────────
    const prompt = this.buildPrompt(analyzeData, request)

    // ─── Phase 5: provider call ─────────────────────────────────────────
    let providerResponse
    try {
      providerResponse = await this.textProvider.generate({
        prompt,
        jsonSchema: GEMINI_CAPTIONS_RESPONSE_SCHEMA,
        temperature: 0.8,
      })
      await this.circuitBreaker.recordSuccess(CIRCUIT_PROVIDER_NAME)
    } catch (err) {
      await this.circuitBreaker.recordFailure(CIRCUIT_PROVIDER_NAME)
      this.logger.error(
        { err, userId, sessionId },
        'Captions: provider call failed',
      )
      throw new AppError(
        502,
        `AI caption generation failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        'AI_PROVIDER_ERROR',
      )
    }

    // ─── Phase 6: parse + validate response ─────────────────────────────
    let result: CaptionsResult
    try {
      const json = JSON.parse(providerResponse.text)
      result = captionsResultSchema.parse(json)
    } catch (err) {
      await this.circuitBreaker.recordFailure(CIRCUIT_PROVIDER_NAME)
      this.logger.error(
        {
          err,
          userId,
          sessionId,
          rawResponseSample: providerResponse.text.slice(0, 500),
          provider: providerResponse.metadata.providerName,
        },
        'Captions: parse or schema validation failed',
      )
      throw new AppError(
        502,
        'AI returned malformed captions response. Please try again.',
        'AI_PARSE_ERROR',
      )
    }

    // ─── Phase 7: transactional DB write ────────────────────────────────
    const promptSnapshot = this.buildPromptSnapshot(request, latestAnalyze.id)

    const generation = await this.prisma.$transaction(async (tx) => {
      const gen = await tx.aiGeneration.create({
        data: {
          type: 'CAPTION',
          platform: request.platform,
          provider: providerResponse.metadata.providerName,
          sessionId,
          userId,
          promptVersion: CAPTIONS_PROMPT_VERSION,
          promptSnapshot,
          rawResponse: providerResponse.text,
          tokensUsed: providerResponse.metadata.tokensUsed,
          costMillicents: providerResponse.metadata.costMillicents,
          generationTimeMs: providerResponse.metadata.latencyMs,
        },
      })

      await tx.aiSession.update({
        where: { id: sessionId },
        data: {
          lastActivityAt: new Date(),
          totalCostMillicents: {
            increment: providerResponse.metadata.costMillicents,
          },
        },
      })

      return gen
    })

    // ─── Phase 8: post-success accounting ───────────────────────────────
    await Promise.all([
      this.quotaService.increment(userId, 'captions'),
      this.costTracker.record(
        providerResponse.metadata.costMillicents,
        userId,
      ),
    ])

    // ─── Response ───────────────────────────────────────────────────────
    return {
      generationId: generation.id,
      sessionId,
      platform: request.platform,
      language: request.language,
      variations: result.variations,
      bestPostingTime: result.best_posting_time,
      confidence: result.confidence,
      tokensUsed: providerResponse.metadata.tokensUsed,
      costMillicents: providerResponse.metadata.costMillicents,
      generatedAt: generation.createdAt.toISOString(),
    }
  }

  // ─── Helpers ────────────────────────────────────────────────────────────

  /**
   * Fill placeholders in the prompt template.
   * The user's intent is embedded between the triple backticks that the
   * template already provides — we only inject the literal intent string.
   */
  private buildPrompt(
    analyze: AnalyzeDataForCaptions,
    request: CaptionsRequest,
  ): string {
    const analyzeJson = JSON.stringify(analyze, null, 2)
    const priceHint = request.priceHint
      ? `${request.priceHint}`
      : '(not provided)'

    return CAPTIONS_PROMPT_TEMPLATE
      .replace('{{ANALYZE_JSON}}', analyzeJson)
      .replace('{{PLATFORM}}', request.platform)
      .replace('{{LANGUAGE}}', request.language)
      .replace('{{PRICE_HINT}}', priceHint)
      .replace('{{INTENT}}', request.intent)
  }

  /**
   * Snapshot stored to ai_generations.prompt_snapshot.
   * Compact form — references analyze generation by ID rather than
   * duplicating the full analyze JSON.
   */
  private buildPromptSnapshot(
    request: CaptionsRequest,
    analyzeGenerationId: string,
  ): string {
    return [
      `CAPTIONS_PROMPT_VERSION=${CAPTIONS_PROMPT_VERSION}`,
      `platform=${request.platform}`,
      `language=${request.language}`,
      `priceHint=${request.priceHint ?? ''}`,
      `analyzeGenerationId=${analyzeGenerationId}`,
      '---',
      `intent=${request.intent}`,
    ].join('\n')
  }
}
