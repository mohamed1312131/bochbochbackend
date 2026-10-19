import { PostHog } from 'posthog-node'
import { env } from '../config/env'

let _client: PostHog | null = null

export function initPostHog(): void {
  if (!env.POSTHOG_ENABLED || !env.POSTHOG_API_KEY) {
    console.log('[posthog] disabled or no API key — skipping init')
    return
  }
  _client = new PostHog(env.POSTHOG_API_KEY, {
    host: env.POSTHOG_HOST,
    flushAt: 20,
    flushInterval: 10000,
    disabled: false,
  })
  console.log('[posthog] initialized')
}

export function shutdownPostHog(): Promise<void> {
  return _client?.shutdown() ?? Promise.resolve()
}

/**
 * Fire a server-side analytics event. Fire-and-forget — errors are logged
 * but never thrown. distinctId is the user's UUID; properties must NOT
 * contain PII (no email, no phone, no full name).
 */
export function captureEvent(
  distinctId: string,
  event: string,
  properties?: Record<string, string | number | boolean | null>,
): void {
  if (!_client) return
  try {
    _client.capture({
      distinctId,
      event,
      properties: {
        ...properties,
        $lib: 'posthog-node',
        environment: env.NODE_ENV,
      },
    })
  } catch (err) {
    console.error('[posthog] captureEvent error:', err)
  }
}
