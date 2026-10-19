/**
 * Sentry bootstrap — runs Sentry.init as a side effect on import.
 *
 * MUST be the FIRST import in src/server.ts so init happens before
 * dotenv, env validation, or any plugin can throw unreported.
 *
 * Reads process.env directly (not the parsed env schema) because
 * src/config/env.ts hasn't been evaluated yet at this point.
 *
 * Production gate:
 *   Sentry.init only runs when SENTRY_DSN is set AND
 *   (NODE_ENV === 'production' OR SENTRY_FORCE_ENABLE === 'true').
 *
 * beforeSend behavior — see decisions §2 and §3 in the implementation
 * prompt. We drop expected user-facing errors (AppError subclasses,
 * raw ZodError, Fastify's FST_ERR_VALIDATION) and aggressively scrub
 * request data so we don't ship secrets to Sentry.
 */
import 'dotenv/config'
import * as Sentry from '@sentry/node'
import { ZodError } from 'zod'
import { AppError } from '../utils/errors'

const dsn = process.env.SENTRY_DSN
const nodeEnv = process.env.NODE_ENV ?? 'development'
const forceEnable = process.env.SENTRY_FORCE_ENABLE === 'true'
const isProduction = nodeEnv === 'production'
const willInit = !!dsn && (isProduction || forceEnable)

if (dsn && !willInit) {
  // Auditable gate-skip log. Surfaces the case where a dev accidentally has
  // the production DSN in their .env but NODE_ENV is not 'production' —
  // they'll see this line at boot and know events won't ship.
  // eslint-disable-next-line no-console
  console.log(
    `[sentry] skipping init — DSN is set but NODE_ENV=${nodeEnv} ` +
      `and SENTRY_FORCE_ENABLE not true. Sentry will not capture events.`,
  )
}

if (willInit) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENV ?? nodeEnv,
    release: resolveRelease(),
    tracesSampleRate: 0,
    sampleRate: 1.0,
    // We rely on default integrations (httpIntegration etc.) for capturing
    // request context. The beforeSend hook below does all scrubbing — we
    // do not turn off requestDataIntegration because we still want url,
    // method, route, and the whitelisted headers in events.
    // Disable consoleIntegration — it attaches console.error lines as breadcrumbs
    // to subsequent events. Future code may interpolate PII (phone, email, etc.)
    // into console.error messages. Disabling this integration removes that
    // attack surface entirely. console.error still logs to stdout normally.
    integrations: (defaults) => defaults.filter((i) => i.name !== 'Console'),
    beforeSend,
  })
  // eslint-disable-next-line no-console
  console.log(
    `[sentry] initialized env=${process.env.SENTRY_ENV ?? nodeEnv} ` +
      `release=${resolveRelease()} forced=${forceEnable}`,
  )
}

function resolveRelease(): string {
  const fromNpm = process.env.npm_package_version
  if (fromNpm) return `dido-backend@${fromNpm}`
  if (process.env.SENTRY_RELEASE) return process.env.SENTRY_RELEASE
  return 'dido-backend@unknown'
}

const ALLOWED_HEADERS = new Set([
  'user-agent',
  'x-request-id',
  'accept',
  'accept-language',
])

const SCRUB_KEYS = new Set([
  'password',
  'otp',
  'idtoken',
  'accesstoken',
  'refreshtoken',
  'phone',
  'email',
  'authorization',
  'cookie',
])

const SENSITIVE_PATH_PATTERNS = [/\/auth\//]

export function beforeSend(
  event: Sentry.ErrorEvent,
  hint: Sentry.EventHint,
): Sentry.ErrorEvent | null {
  const original = hint.originalException

  // Filter expected user-facing errors so we don't burn Sentry quota
  // on 4xx responses that are part of normal operation.
  if (original instanceof AppError) return null
  if (original instanceof ZodError) return null

  // fastify-type-provider-zod surfaces validation failures via Fastify's
  // standard validation pipeline (code FST_ERR_VALIDATION + validation
  // array), NOT as raw ZodError. Drop those too.
  if (
    original &&
    typeof original === 'object' &&
    'code' in (original as Record<string, unknown>) &&
    (original as { code?: unknown }).code === 'FST_ERR_VALIDATION'
  ) {
    return null
  }

  // Scrub request data.
  if (event.request) {
    if (event.request.headers) {
      event.request.headers = filterHeaders(event.request.headers)
    }
    delete event.request.cookies

    const url = event.request.url ?? ''
    if (SENSITIVE_PATH_PATTERNS.some((p) => p.test(url))) {
      delete event.request.data
    } else if (event.request.data !== undefined) {
      event.request.data = scrubDeep(event.request.data)
    }
  }

  return event
}

function filterHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (ALLOWED_HEADERS.has(k.toLowerCase())) out[k] = v
  }
  return out
}

function scrubDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrubDeep)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SCRUB_KEYS.has(k.toLowerCase()) ? '[Filtered]' : scrubDeep(v)
    }
    return out
  }
  return value
}
