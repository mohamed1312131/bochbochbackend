// AI module — provider contracts
// Reference: AI_MODULE.md §5 (provider abstraction)
// These interfaces define the boundary between AiService and external AI vendors.
// Providers are stateless — they know their own config, nothing about our DB/Redis.

// ─── Shared ────────────────────────────────────────────────────────────────

/**
 * Every provider call returns a standard metadata envelope alongside its result.
 * AiService reads this envelope and persists it to ai_generations.
 *
 * Never mutate this shape without updating the AiGeneration Prisma model too.
 */
export interface ProviderMetadata {
  /** Provider identifier — "mock" | "gemini" | "claude" | "photoroom" | "fal" */
  providerName: string
  /** Wall-clock time from request to response, in milliseconds */
  latencyMs: number
  /** Cost of this call in millicents (1 cent = 1000 millicents) */
  costMillicents: number
  /** LLM token count, if applicable. Image providers may return null. */
  tokensUsed: number | null
  /** Provider-specific request ID for debugging (optional) */
  providerRequestId?: string
}

/**
 * Hard timeout for every provider call.
 * Reference: AI_MODULE.md §7 — 30 seconds.
 */
export const PROVIDER_TIMEOUT_MS = 30_000

// ─── Text provider ─────────────────────────────────────────────────────────

/**
 * Input to a text generation call.
 * Used for photo analysis, caption generation, WhatsApp replies.
 */
export interface TextProviderRequest {
  /** The prompt text to send to the LLM */
  prompt: string
  /** Optional image URLs to include as vision input (multimodal) */
  imageUrls?: string[]
  /** Optional JSON schema for structured output — null = free text */
  jsonSchema?: object | null
  /** Max tokens in the response. Provider enforces its own ceiling. */
  maxOutputTokens?: number
  /** Sampling temperature. 0 = deterministic, 1 = creative. */
  temperature?: number
}

/**
 * Output from a text generation call.
 * If jsonSchema was provided, `text` is a valid JSON string matching it.
 */
export interface TextProviderResponse {
  text: string
  metadata: ProviderMetadata
}

export interface TextProvider {
  /**
   * Generate text from a prompt (optionally with images).
   * Must honor PROVIDER_TIMEOUT_MS. Must throw on timeout, never return partial.
   */
  generate(request: TextProviderRequest): Promise<TextProviderResponse>
}

// ─── Image provider ────────────────────────────────────────────────────────

/**
 * Operations an image provider can perform on a product photo.
 * Single-purpose — one operation per call.
 */
export type ImageOperation = 'remove_background' | 'auto_enhance'

export interface ImageProviderRequest {
  /** Operation to perform */
  operation: ImageOperation
  /** Publicly fetchable URL of the source image (Cloudinary URL in our case) */
  sourceImageUrl: string
}

export interface ImageProviderResponse {
  /** URL of the processed image. Provider hosts it temporarily. */
  processedImageUrl: string
  metadata: ProviderMetadata
}

export interface ImageProvider {
  process(request: ImageProviderRequest): Promise<ImageProviderResponse>
}

// ─── Scene provider ────────────────────────────────────────────────────────

/**
 * Generates a lifestyle background scene for a product cutout.
 * Paired with ImageProvider.remove_background upstream.
 *
 * Core rule (AI_MODULE.md §5): provider returns a background only.
 * AiService composites the ORIGINAL product pixels on top of it.
 * AI must never touch product pixels.
 */
export interface SceneProviderRequest {
  /** Natural-language description of the scene to generate */
  scenePrompt: string
  /** Target dimensions. Provider produces exactly these dimensions. */
  widthPx: number
  heightPx: number
  /** Optional seed for deterministic output (mock only uses this) */
  seed?: number
}

export interface SceneProviderResponse {
  /** URL of the generated scene image (no product in it — background only) */
  sceneImageUrl: string
  metadata: ProviderMetadata
}

export interface SceneProvider {
  generate(request: SceneProviderRequest): Promise<SceneProviderResponse>
}

// ─── Config ────────────────────────────────────────────────────────────────

/**
 * Config passed to the provider factory.
 * Populated from environment variables, never from user input.
 */
export interface AiProviderConfig {
  text: {
    kind: 'mock' | 'gemini' | 'claude'
    geminiApiKey?: string
    claudeApiKey?: string
  }
  image: {
    kind: 'mock' | 'photoroom'
    photoroomApiKey?: string
  }
  scene: {
    kind: 'mock' | 'photoroom' | 'fal'
    photoroomApiKey?: string
    falApiKey?: string
  }
}