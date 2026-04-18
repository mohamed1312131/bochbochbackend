// Provider factory — instantiates the right providers based on config.
// Reads config once at boot; never consulted again during request handling.
// Reference: AI_MODULE.md §5

import type {
  AiProviderConfig,
  TextProvider,
  ImageProvider,
  SceneProvider,
} from './types'
import { MockTextProvider } from './text/mock.provider'
import { GeminiTextProvider } from './text/gemini.provider'
import { MockImageProvider } from './image/mock.provider'
import { MockSceneProvider } from './scene/mock.provider'
import { env } from '../../../config/env'

/**
 * The three providers the rest of the module depends on.
 * Held as a bundle on the Fastify instance.
 */
export interface AiProviders {
  text: TextProvider
  image: ImageProvider
  scene: SceneProvider
}

/**
 * Build a provider bundle from config.
 * Called once at app startup. Failures here crash the server at boot
 * (correct — misconfiguration should be loud and immediate).
 */
export function createAiProviders(config: AiProviderConfig): AiProviders {
  return {
    text: createTextProvider(config.text),
    image: createImageProvider(config.image),
    scene: createSceneProvider(config.scene),
  }
}

// ─── Text ──────────────────────────────────────────────────────────────────

function createTextProvider(cfg: AiProviderConfig['text']): TextProvider {
  switch (cfg.kind) {
    case 'mock':
      return new MockTextProvider()

    case 'gemini': {
      if (!cfg.geminiApiKey) {
        throw new Error(
          'AI_TEXT_PROVIDER=gemini but GEMINI_API_KEY is not set',
        )
      }
      return new GeminiTextProvider(cfg.geminiApiKey)
    }

    case 'claude':
      throw new Error(
        'ClaudeTextProvider not yet implemented — optional fallback, lands later. '
          + 'Set AI_TEXT_PROVIDER=mock for now.',
      )

    default: {
      const _exhaustive: never = cfg.kind
      throw new Error(`Unknown text provider kind: ${String(_exhaustive)}`)
    }
  }
}

// ─── Image ─────────────────────────────────────────────────────────────────

function createImageProvider(cfg: AiProviderConfig['image']): ImageProvider {
  switch (cfg.kind) {
    case 'mock':
      return new MockImageProvider()

    case 'photoroom':
      throw new Error(
        'PhotoroomImageProvider not yet implemented — lands in Step 4. '
          + 'Set AI_IMAGE_PROVIDER=mock for now.',
      )

    default: {
      const _exhaustive: never = cfg.kind
      throw new Error(`Unknown image provider kind: ${String(_exhaustive)}`)
    }
  }
}

// ─── Scene ─────────────────────────────────────────────────────────────────

function createSceneProvider(cfg: AiProviderConfig['scene']): SceneProvider {
  switch (cfg.kind) {
    case 'mock':
      return new MockSceneProvider()

    case 'photoroom':
      throw new Error(
        'PhotoroomSceneProvider not yet implemented. '
          + 'Set AI_SCENE_PROVIDER=mock for now.',
      )

    case 'fal':
      throw new Error(
        'FalSceneProvider not yet implemented — activates when FAL_API_KEY available. '
          + 'Set AI_SCENE_PROVIDER=mock for now.',
      )

    default: {
      const _exhaustive: never = cfg.kind
      throw new Error(`Unknown scene provider kind: ${String(_exhaustive)}`)
    }
  }
}

/**
 * Load config from the validated env module.
 * Single source of truth: src/config/env.ts.
 *
 * Called once at app startup from app.ts.
 */
export function loadAiProviderConfigFromEnv(): AiProviderConfig {
  return {
    text: {
      kind: env.AI_TEXT_PROVIDER,
      ...(env.GEMINI_API_KEY ? { geminiApiKey: env.GEMINI_API_KEY } : {}),
      ...(env.CLAUDE_API_KEY ? { claudeApiKey: env.CLAUDE_API_KEY } : {}),
    },
    image: {
      kind: env.AI_IMAGE_PROVIDER,
      ...(env.PHOTOROOM_API_KEY ? { photoroomApiKey: env.PHOTOROOM_API_KEY } : {}),
    },
    scene: {
      kind: env.AI_SCENE_PROVIDER,
      ...(env.PHOTOROOM_API_KEY ? { photoroomApiKey: env.PHOTOROOM_API_KEY } : {}),
      ...(env.FAL_API_KEY ? { falApiKey: env.FAL_API_KEY } : {}),
    },
  }
}