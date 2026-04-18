// AI analyze — schemas for the analyze endpoint.
// Reference: Step 5 design doc, curated 9-field schema.
//
// Validates both:
//   - Gemini's structured JSON response (via analyzeResultSchema)
//   - The route's response shape (via analyzeResponseSchema)

import { z } from 'zod'

// ─── Gemini output (curated 9-field schema) ─────────────────────────────────

export const analyzeResultSchema = z.object({
  title_suggestion: z.string().min(1).max(120),
  category: z.enum([
    'clothing', 'bags', 'shoes', 'accessories',
    'jewelry', 'beauty', 'home', 'electronics', 'other',
  ]),
  primary_color: z.string().min(1).max(30),
  secondary_colors: z.array(z.string().min(1).max(30)).max(5),
  materials: z.array(z.string().min(1).max(40)).max(8),
  style_tags: z.array(z.string().min(1).max(40)).max(10),
  target_audience: z.enum(['women', 'men', 'unisex', 'kids', 'unknown']),
  occasion_tags: z.array(z.string().min(1).max(40)).max(6),
  confidence: z.enum(['high', 'medium', 'low']),
})

export type AnalyzeResult = z.infer<typeof analyzeResultSchema>

// ─── Gemini response schema (OpenAPI subset format) ────────────────────────

/**
 * Gemini's responseSchema format. Mirrors analyzeResultSchema above, in
 * OpenAPI subset format that Gemini's structured output mode expects.
 */
export const GEMINI_ANALYZE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    title_suggestion: { type: 'string' },
    category: {
      type: 'string',
      enum: [
        'clothing', 'bags', 'shoes', 'accessories',
        'jewelry', 'beauty', 'home', 'electronics', 'other',
      ],
    },
    primary_color: { type: 'string' },
    secondary_colors: { type: 'array', items: { type: 'string' } },
    materials: { type: 'array', items: { type: 'string' } },
    style_tags: { type: 'array', items: { type: 'string' } },
    target_audience: {
      type: 'string',
      enum: ['women', 'men', 'unisex', 'kids', 'unknown'],
    },
    occasion_tags: { type: 'array', items: { type: 'string' } },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
    },
  },
  required: [
    'title_suggestion', 'category', 'primary_color',
    'secondary_colors', 'materials', 'style_tags',
    'target_audience', 'occasion_tags', 'confidence',
  ],
} as const

// ─── Prompt (versioned) ────────────────────────────────────────────────────

export const ANALYZE_PROMPT_VERSION = 'v1.0'

export const ANALYZE_PROMPT = `You are a product analyst for a Tunisian social commerce platform.

Analyze the product photos provided and return a structured JSON description.

CRITICAL RULES:
- Only describe what is VISIBLY present in the photos
- Do NOT guess properties you cannot see (condition, exact size, brand, price)
- Use English for all values
- Be conservative: prefer "unknown" over inventing details
- Rate your own confidence based on photo quality and product visibility
- If photos are blurry or the product is not the clear subject, set confidence to "low"`

// ─── URL params ────────────────────────────────────────────────────────────

export const analyzeSessionIdParamSchema = z.object({
  sessionId: z.string().uuid(),
})

export type AnalyzeSessionIdParam = z.infer<typeof analyzeSessionIdParamSchema>

// ─── Route response shape ──────────────────────────────────────────────────

export interface AnalyzeRouteResponse {
  generationId: string
  sessionId: string
  analysis: AnalyzeResult
  photosAnalyzed: number
  confidence: AnalyzeResult['confidence']
  tokensUsed: number | null
  costMillicents: number
  generatedAt: string
}
