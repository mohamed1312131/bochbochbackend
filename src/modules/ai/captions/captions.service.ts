import type { FastifyBaseLogger } from 'fastify'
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
import {
  captionVariationSchema,
  CAPTIONS_PROMPT_TEMPLATE,
  CAPTIONS_PROMPT_VERSION,
  GEMINI_CAPTIONS_RESPONSE_SCHEMA,
  type CaptionVariation,
  type CaptionsRequest,
  type CaptionsResult,
  type CaptionsRouteResponse,
} from './captions.schema'
import { z } from 'zod'

const CIRCUIT_PROVIDER_NAME = 'gemini'

/**
 * Minimum number of valid variations required to consider a generation
 * usable. Fewer than this triggers the silent retry path; if retry also
 * falls short we throw AI_PARSE_ERROR and leave quota untouched.
 */
const MIN_VALID_VARIATIONS = 3

/** Cap on Gemini output tokens — empirically enough for 5 Derja captions
 *  with hashtags and CTAs. Prevents mid-string truncation. */
const CAPTIONS_MAX_OUTPUT_TOKENS = 3000

/** Top-level fields we still validate after per-variation filtering. */
const captionsTopLevelSchema = z.object({
  best_posting_time: z.string().min(3).max(50),
  confidence: z.enum(['high', 'medium', 'low']),
})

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
    private readonly prisma: ExtendedPrismaClient,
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
    boutiqueId: string,
    request: CaptionsRequest,
  ): Promise<CaptionsRouteResponse> {
    // ─── Phase 1: session validation ────────────────────────────────────
    const session = await this.prisma.aiSession.findFirst({
      where: { id: sessionId, userId, boutiqueId },
      select: { id: true, status: true },
    })

    if (!session) {
      throw new NotFoundError('Session not found')
    }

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

    // ─── Phase 5 + 6: provider call → parse, with one silent retry ──────
    // First attempt: creative temperature.
    const firstAttempt = await this.runAttempt(prompt, {
      temperature: 0.8,
      maxOutputTokens: CAPTIONS_MAX_OUTPUT_TOKENS,
      userId,
      sessionId,
      attemptLabel: 'primary',
    })

    // Successful provider response with ≥ MIN_VALID_VARIATIONS → ship.
    // Otherwise retry once at lower temperature (more format-compliant).
    let providerResponse = firstAttempt.providerResponse
    let result = firstAttempt.result

    if (!result) {
      this.logger.warn(
        {
          userId,
          sessionId,
          validCount: firstAttempt.validCount,
          reason: firstAttempt.reason,
        },
        'Captions: primary attempt yielded insufficient variations — retrying',
      )

      const retryAttempt = await this.runAttempt(prompt, {
        temperature: 0.5,
        maxOutputTokens: CAPTIONS_MAX_OUTPUT_TOKENS,
        userId,
        sessionId,
        attemptLabel: 'retry',
      })

      if (!retryAttempt.result) {
        await this.circuitBreaker.recordFailure(CIRCUIT_PROVIDER_NAME)
        this.logger.error(
          {
            userId,
            sessionId,
            primaryValidCount: firstAttempt.validCount,
            retryValidCount: retryAttempt.validCount,
            primaryReason: firstAttempt.reason,
            retryReason: retryAttempt.reason,
          },
          'Captions: retry also failed — returning AI_PARSE_ERROR',
        )
        throw new AppError(
          502,
          'AI returned malformed captions response. Please try again.',
          'AI_PARSE_ERROR',
        )
      }

      providerResponse = retryAttempt.providerResponse
      result = retryAttempt.result
    }

    // Non-null by construction: either primary succeeded, or retry did.
    const finalResult: CaptionsResult = result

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
          boutiqueId,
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
      variations: finalResult.variations,
      bestPostingTime: finalResult.best_posting_time,
      confidence: finalResult.confidence,
      partial: finalResult.partial,
      tokensUsed: providerResponse.metadata.tokensUsed,
      costMillicents: providerResponse.metadata.costMillicents,
      generatedAt: generation.createdAt.toISOString(),
    }
  }

  // ─── Provider attempt + parse helper ────────────────────────────────────

  /**
   * One provider round-trip followed by per-variation validation.
   *
   * Returns `result: null` when the attempt is recoverable via retry:
   *   - provider threw (network / timeout / 5xx)
   *   - JSON.parse failed (malformed response)
   *   - top-level schema (best_posting_time/confidence) missing
   *   - fewer than MIN_VALID_VARIATIONS survived per-variation safeParse
   *
   * Throws only for non-recoverable provider errors (we record circuit
   * failure and surface them). Parse/validation failures are soft — the
   * caller decides whether to retry.
   */
  private async runAttempt(
    prompt: string,
    opts: {
      temperature: number
      maxOutputTokens: number
      userId: string
      sessionId: string
      attemptLabel: 'primary' | 'retry'
    },
  ): Promise<{
    providerResponse: Awaited<ReturnType<TextProvider['generate']>>
    result: CaptionsResult | null
    validCount: number
    reason: string | null
  }> {
    let providerResponse
    try {
      providerResponse = await this.textProvider.generate({
        prompt,
        jsonSchema: GEMINI_CAPTIONS_RESPONSE_SCHEMA,
        temperature: opts.temperature,
        maxOutputTokens: opts.maxOutputTokens,
      })
      await this.circuitBreaker.recordSuccess(CIRCUIT_PROVIDER_NAME)
    } catch (err) {
      // Hard provider failure — surface immediately, no silent retry here.
      await this.circuitBreaker.recordFailure(CIRCUIT_PROVIDER_NAME)
      this.logger.error(
        { err, userId: opts.userId, sessionId: opts.sessionId, attempt: opts.attemptLabel },
        'Captions: provider call failed',
      )
      throw new AppError(
        502,
        `AI caption generation failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        'AI_PROVIDER_ERROR',
      )
    }

    // JSON parse.
    let raw: unknown
    try {
      raw = JSON.parse(providerResponse.text)
    } catch (err) {
      this.logger.warn(
        {
          err,
          userId: opts.userId,
          sessionId: opts.sessionId,
          attempt: opts.attemptLabel,
          rawResponseSample: providerResponse.text.slice(0, 500),
        },
        'Captions: JSON.parse failed',
      )
      return { providerResponse, result: null, validCount: 0, reason: 'json_parse' }
    }

    const obj = (raw ?? {}) as { variations?: unknown }

    // Per-variation safeParse — keep what's valid, log what isn't.
    const rawVariations = Array.isArray(obj.variations) ? obj.variations : []
    const validVariations: CaptionVariation[] = []
    const rejections: Array<{ index: number; issues: string }> = []

    for (let i = 0; i < rawVariations.length; i++) {
      const parsed = captionVariationSchema.safeParse(rawVariations[i])
      if (parsed.success) {
        validVariations.push(parsed.data)
      } else {
        rejections.push({
          index: i,
          issues: parsed.error.issues
            .map((x) => `${x.path.join('.')}:${x.code}`)
            .join(','),
        })
      }
    }

    if (rejections.length > 0) {
      this.logger.warn(
        {
          userId: opts.userId,
          sessionId: opts.sessionId,
          attempt: opts.attemptLabel,
          validCount: validVariations.length,
          rejectionCount: rejections.length,
          rejections,
        },
        'Captions: some variations rejected by schema',
      )
    }

    if (validVariations.length < MIN_VALID_VARIATIONS) {
      return {
        providerResponse,
        result: null,
        validCount: validVariations.length,
        reason: `below_min_valid (${validVariations.length}/${MIN_VALID_VARIATIONS})`,
      }
    }

    // Cap at 5 (defensive — Gemini shouldn't produce more, but if it does,
    // drop excess; downstream contract is max 5).
    const variations = validVariations.slice(0, 5)

    // Validate top-level fields. If Gemini omitted best_posting_time or
    // confidence, treat as retryable.
    const topLevel = captionsTopLevelSchema.safeParse(obj)
    if (!topLevel.success) {
      this.logger.warn(
        {
          userId: opts.userId,
          sessionId: opts.sessionId,
          attempt: opts.attemptLabel,
          issues: topLevel.error.issues.map((x) => x.code),
        },
        'Captions: top-level fields missing/invalid',
      )
      return {
        providerResponse,
        result: null,
        validCount: variations.length,
        reason: 'top_level_invalid',
      }
    }

    return {
      providerResponse,
      result: {
        variations,
        best_posting_time: topLevel.data.best_posting_time,
        confidence: topLevel.data.confidence,
        partial: variations.length < 5,
      },
      validCount: variations.length,
      reason: null,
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
