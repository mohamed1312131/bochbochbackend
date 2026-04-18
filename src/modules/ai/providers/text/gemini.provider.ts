// Gemini 2.5 Flash — generic TextProvider implementation.
// Reference: AI_MODULE.md §5 (provider abstraction)
//
// This provider knows nothing about "analyze" or "captions" — it just sends
// text + optional images + optional JSON schema to Gemini and returns the
// text response with usage metadata. Business logic lives in service classes.
//
// Pricing (April 2026, Gemini 2.5 Flash):
//   Input:  $0.075 / 1M tokens
//   Output: $0.30  / 1M tokens
//
// Thinking disabled (thinkingBudget: 0) — for structured output, reasoning
// adds latency and cost with no benefit. Individual callers can override
// by... actually they can't; this is a deliberate provider-level default.

import { GoogleGenAI } from '@google/genai'
import type {
  TextProvider,
  TextProviderRequest,
  TextProviderResponse,
  ProviderMetadata,
} from '../types'
import { PROVIDER_TIMEOUT_MS } from '../types'

// ─── Pricing constants ──────────────────────────────────────────────────────

/** $0.075 per 1M tokens = 7.5 millicents per 1M */
const INPUT_COST_PER_TOKEN_MILLICENTS = 0.0075 / 1000
/** $0.30 per 1M tokens = 30 millicents per 1M */
const OUTPUT_COST_PER_TOKEN_MILLICENTS = 0.03 / 1000

// ─── Provider ──────────────────────────────────────────────────────────────

export class GeminiTextProvider implements TextProvider {
  private client: GoogleGenAI
  private readonly model = 'gemini-2.5-flash'

  constructor(apiKey: string) {
    if (!apiKey) {
      throw new Error('GeminiTextProvider requires a non-empty apiKey')
    }
    this.client = new GoogleGenAI({ apiKey })
  }

  async generate(request: TextProviderRequest): Promise<TextProviderResponse> {
    const startedAt = Date.now()

    // Fetch image URLs as inline base64. Explicit over letting Gemini
    // fetch itself — gives consistent behavior regardless of URL signing.
    const imageParts = await Promise.all(
      (request.imageUrls ?? []).map(async (url) => {
        const response = await fetch(url)
        if (!response.ok) {
          throw new Error(
            `Failed to fetch image ${url}: ${response.status} ${response.statusText}`,
          )
        }
        const arrayBuffer = await response.arrayBuffer()
        const mimeType = response.headers.get('content-type') ?? 'image/jpeg'
        return {
          inlineData: {
            mimeType,
            data: Buffer.from(arrayBuffer).toString('base64'),
          },
        }
      }),
    )

    const contents = [
      {
        role: 'user' as const,
        parts: [
          { text: request.prompt },
          ...imageParts,
        ],
      },
    ]

    const config: Record<string, unknown> = {
      temperature: request.temperature ?? 0.3,
      thinkingConfig: { thinkingBudget: 0 },
    }

    if (request.maxOutputTokens !== undefined) {
      config.maxOutputTokens = request.maxOutputTokens
    }

    if (request.jsonSchema) {
      config.responseMimeType = 'application/json'
      config.responseSchema = request.jsonSchema
    }

    const result = await Promise.race([
      this.client.models.generateContent({
        model: this.model,
        contents,
        config,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('Gemini request exceeded 30s timeout')),
          PROVIDER_TIMEOUT_MS,
        ),
      ),
    ])

    const text = result.text
    if (!text) {
      throw new Error('Gemini returned empty response')
    }

    const usage = result.usageMetadata
    const inputTokens = usage?.promptTokenCount ?? 0
    const outputTokens = usage?.candidatesTokenCount ?? 0
    const totalTokens = usage?.totalTokenCount ?? inputTokens + outputTokens

    const costMillicents = Math.ceil(
      inputTokens * INPUT_COST_PER_TOKEN_MILLICENTS +
        outputTokens * OUTPUT_COST_PER_TOKEN_MILLICENTS,
    )

    const metadata: ProviderMetadata = {
      providerName: 'gemini',
      latencyMs: Date.now() - startedAt,
      costMillicents,
      tokensUsed: totalTokens,
    }

    return { text, metadata }
  }
}
