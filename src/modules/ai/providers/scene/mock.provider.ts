// Mock scene provider — returns a solid-color placeholder, zero-cost, no network.
// Reference: AI_MODULE.md §5

import type {
  SceneProvider,
  SceneProviderRequest,
  SceneProviderResponse,
} from '../types'

export class MockSceneProvider implements SceneProvider {
  async generate(request: SceneProviderRequest): Promise<SceneProviderResponse> {
    const startedAt = Date.now()

    // Simulate scene generation (slower than text/image — Fal is 5-15s real)
    await new Promise((resolve) => setTimeout(resolve, 50))

    // Return a placeholder via a well-known image service.
    // via.placeholder.com is permanently online for this purpose.
    // Dimensions encoded in URL so downstream code sees correct size hints.
    const sceneImageUrl = `https://via.placeholder.com/${request.widthPx}x${request.heightPx}/EEEEEE/AAAAAA?text=mock+scene`

    const latencyMs = Date.now() - startedAt

    return {
      sceneImageUrl,
      metadata: {
        providerName: 'mock',
        latencyMs,
        costMillicents: 0,
        tokensUsed: null,
        providerRequestId: `mock-scene-${Date.now()}`,
      },
    }
  }
}