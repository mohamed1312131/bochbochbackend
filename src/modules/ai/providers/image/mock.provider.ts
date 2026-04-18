// Mock image provider — returns placeholder URLs, zero-cost, no network.
// Reference: AI_MODULE.md §5

import type {
  ImageProvider,
  ImageProviderRequest,
  ImageProviderResponse,
} from '../types'

export class MockImageProvider implements ImageProvider {
  async process(request: ImageProviderRequest): Promise<ImageProviderResponse> {
    const startedAt = Date.now()

    // Simulate processing time
    await new Promise((resolve) => setTimeout(resolve, 20))

    // Return a deterministic placeholder URL encoding the requested operation
    // Real providers return a URL to their own CDN; mock just tags the input.
    const processedImageUrl = `${request.sourceImageUrl}?mock_op=${request.operation}`

    const latencyMs = Date.now() - startedAt

    return {
      processedImageUrl,
      metadata: {
        providerName: 'mock',
        latencyMs,
        costMillicents: 0,
        tokensUsed: null,
        providerRequestId: `mock-image-${Date.now()}`,
      },
    }
  }
}