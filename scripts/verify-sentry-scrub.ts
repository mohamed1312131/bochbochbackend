// Local-only verification script for the Sentry beforeSend hook. Not committed
// for production. Exercises the filter + scrub logic without hitting the real
// Sentry SDK.
import { ZodError } from 'zod'
import { z } from 'zod'
import * as Sentry from '@sentry/node'
import { beforeSend } from '../src/lib/sentry-bootstrap'
import {
  AppError,
  UnauthorizedError,
  BadRequestError,
} from '../src/utils/errors'

let passed = 0
let failed = 0
function assert(label: string, cond: boolean) {
  if (cond) {
    console.log(`  PASS  ${label}`)
    passed++
  } else {
    console.log(`  FAIL  ${label}`)
    failed++
  }
}

// Helper to build a synthetic ErrorEvent shaped like what Sentry would create.
function evt(overrides: any = {}): any {
  return {
    type: undefined,
    event_id: 'test',
    request: {
      url: 'http://localhost/api/v1/products',
      method: 'GET',
      headers: {
        'authorization': 'Bearer leak-me',
        'cookie': 'sid=leak-me',
        'x-secret-token': 'leak-me',
        'user-agent': 'curl/8',
        'x-request-id': 'req-123',
        'accept': 'application/json',
        'accept-language': 'fr-TN',
      },
      cookies: { sid: 'leak-me' },
      data: undefined,
      ...(overrides.request ?? {}),
    },
    ...overrides,
  }
}

// 1. AppError filtered.
{
  const out = beforeSend(evt() as any, { originalException: new UnauthorizedError() } as any)
  assert('UnauthorizedError → null (AppError filter)', out === null)
}
{
  const out = beforeSend(evt() as any, { originalException: new BadRequestError() } as any)
  assert('BadRequestError → null', out === null)
}
{
  class CustomAppError extends AppError {
    constructor() { super(418, 'teapot', 'TEAPOT') }
  }
  const out = beforeSend(evt() as any, { originalException: new CustomAppError() } as any)
  assert('Custom AppError subclass → null', out === null)
}

// 2. Raw ZodError filtered.
{
  let zerr: ZodError | undefined
  try { z.string().parse(123) } catch (e) { zerr = e as ZodError }
  const out = beforeSend(evt() as any, { originalException: zerr } as any)
  assert('Raw ZodError → null', out === null)
}

// 3. Fastify FST_ERR_VALIDATION filtered.
{
  const fstErr: any = new Error('body must have property X')
  fstErr.code = 'FST_ERR_VALIDATION'
  fstErr.statusCode = 400
  fstErr.validation = [{ keyword: 'required' }]
  const out = beforeSend(evt() as any, { originalException: fstErr } as any)
  assert('FST_ERR_VALIDATION → null', out === null)
}

// 4. Real bug passes through.
{
  const e = new TypeError('cannot read property foo of undefined')
  const out = beforeSend(evt() as any, { originalException: e } as any)
  assert('TypeError (real bug) → event passes through', out !== null)
}

// 5. Header allow-list applied.
{
  const e = new Error('boom')
  const out = beforeSend(evt() as any, { originalException: e } as any)
  const h = out!.request!.headers!
  assert('allowed: user-agent kept', h['user-agent'] === 'curl/8')
  assert('allowed: x-request-id kept', h['x-request-id'] === 'req-123')
  assert('allowed: accept kept', h['accept'] === 'application/json')
  assert('allowed: accept-language kept', h['accept-language'] === 'fr-TN')
  assert('blocked: authorization dropped', !('authorization' in h))
  assert('blocked: cookie dropped', !('cookie' in h))
  assert('blocked: x-secret-token dropped', !('x-secret-token' in h))
}

// 6. Cookies removed.
{
  const e = new Error('boom')
  const out = beforeSend(evt() as any, { originalException: e } as any)
  assert('cookies removed', out!.request!.cookies === undefined)
}

// 7. Auth path → request.data deleted entirely.
{
  const e = new Error('boom')
  const ev = evt({
    request: {
      url: 'http://localhost/api/v1/auth/login',
      data: { email: 'user@example.com', password: 'plaintext' },
    },
  })
  const out = beforeSend(ev as any, { originalException: e } as any)
  assert('auth path: request.data dropped', out!.request!.data === undefined)
}

// 8. Non-auth path → recursive scrub of sensitive keys.
{
  const e = new Error('boom')
  const ev = evt({
    request: {
      url: 'http://localhost/api/v1/products',
      data: {
        name: 'shoe',
        password: 'should-be-scrubbed',
        nested: {
          email: 'should-be-scrubbed',
          phone: '+216-12345',
          inner: { otp: '123456', refreshToken: 'abc' },
        },
      },
    },
  })
  const out = beforeSend(ev as any, { originalException: e } as any) as any
  const d = out.request.data
  assert('scrub: password [Filtered]', d.password === '[Filtered]')
  assert('scrub: nested.email [Filtered]', d.nested.email === '[Filtered]')
  assert('scrub: nested.phone [Filtered]', d.nested.phone === '[Filtered]')
  assert('scrub: inner.otp [Filtered]', d.nested.inner.otp === '[Filtered]')
  assert('scrub: inner.refreshToken [Filtered]', d.nested.inner.refreshToken === '[Filtered]')
  assert('scrub: name preserved', d.name === 'shoe')
}

// 9. Case-insensitive header filtering.
{
  const e = new Error('boom')
  const ev = evt({
    request: {
      url: 'http://localhost/api/v1/products',
      headers: { 'User-Agent': 'curl', 'AUTHORIZATION': 'leak' },
    },
  })
  const out = beforeSend(ev as any, { originalException: e } as any) as any
  assert('case-insensitive: User-Agent kept', out.request.headers['User-Agent'] === 'curl')
  assert('case-insensitive: AUTHORIZATION dropped', !('AUTHORIZATION' in out.request.headers))
}

// 10. Console integration is disabled (so console.error doesn't leak PII via
// breadcrumbs).
{
  const client = Sentry.getClient()
  if (!client) {
    assert('integrations: client not available — manual verify init() options', false)
  } else {
    const consoleIntegration = client.getIntegrationByName?.('Console')
    assert(
      'integrations: Console integration disabled',
      consoleIntegration === undefined,
    )
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
