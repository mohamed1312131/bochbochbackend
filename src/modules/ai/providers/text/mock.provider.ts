// Mock text provider — deterministic, zero-cost, no network.
// Used in dev, smoke tests, and as a fallback when AI_TEXT_PROVIDER=mock.
// Reference: AI_MODULE.md §5 (provider abstraction)

import type {
  TextProvider,
  TextProviderRequest,
  TextProviderResponse,
} from '../types'

export class MockTextProvider implements TextProvider {
  async generate(request: TextProviderRequest): Promise<TextProviderResponse> {
    const startedAt = Date.now()

    // Deterministic canned responses keyed on the request shape.
    // Never random — determinism makes tests assertable.
    let text: string

    if (request.jsonSchema) {
      // Caller wants structured output. Return a minimal valid-ish JSON object.
      // Real providers would actually follow the schema; mock just returns shape.
      text = JSON.stringify({
        mock: true,
        promptEcho: request.prompt.slice(0, 50),
        imageCount: request.imageUrls?.length ?? 0,
      })
    } else if (request.imageUrls && request.imageUrls.length > 0) {
      // Simulate vision analysis output
      text = `[MOCK ANALYSIS] Received ${request.imageUrls.length} image(s). Product looks clean, well-lit, and centered. Suggested caption tone: casual.`
    } else {
      // Plain text generation
      text = `[MOCK TEXT] Response to: "${request.prompt.slice(0, 80)}"`
    }

    // Simulate a small amount of work so latency is non-zero
    await new Promise((resolve) => setTimeout(resolve, 10))

    const latencyMs = Date.now() - startedAt

    return {
      text,
      metadata: {
        providerName: 'mock',
        latencyMs,
        costMillicents: 0,
        tokensUsed: request.prompt.length + text.length, // rough proxy
        providerRequestId: `mock-text-${Date.now()}`,
      },
    }
  }
}