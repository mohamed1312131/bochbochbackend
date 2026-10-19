/**
 * E2E tests for /api/v1/subscriptions/*.
 *
 * After the Wave-1 Paymee removal the only routes are read-only:
 *   GET /me        → SubscriptionState (admin-managed; canPay=false)
 *   GET /plans     → STANDARD plan info
 *   GET /payments  → cursor-paginated payment history
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  buildTestApp,
  closeTestApp,
  call,
  seedAuthenticatedUser,
  deleteTestUser,
} from '../../../test-helpers/e2e-helpers'
import { redis } from '../../../plugins/redis'
import type { FastifyInstance } from 'fastify'

let app: FastifyInstance
let alice: Awaited<ReturnType<typeof seedAuthenticatedUser>>

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)
  alice = await seedAuthenticatedUser({ boutiqueName: 'Subs Alice' })
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await closeTestApp()
})

describe('GET /api/v1/subscriptions/me', () => {
  it('returns the current user\'s subscription with canPay=false (admin-managed)', async () => {
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/subscriptions/me',
      headers: alice.authHeader,
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.tier).toBeTruthy()
    expect(body.status).toBeTruthy()
    // No payment gateway in v1 — admin grants access manually.
    expect(body.canPay).toBe(false)
  })

  it('rejects unauthenticated with 401', async () => {
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/subscriptions/me',
    })
    expect(res.statusCode).toBe(401)
  })
})

describe('GET /api/v1/subscriptions/plans', () => {
  it('returns the STANDARD plan info', async () => {
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/subscriptions/plans',
      headers: alice.authHeader,
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.plans).toHaveLength(1)
    expect(body.plans[0].id).toBe('STANDARD')
    expect(body.plans[0].priceMillimes).toBeGreaterThan(0)
    expect(body.plans[0].periodDays).toBe(30)
  })
})

describe('GET /api/v1/subscriptions/payments', () => {
  it('returns empty data for a fresh user', async () => {
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/subscriptions/payments',
      headers: alice.authHeader,
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(Array.isArray(body.data)).toBe(true)
    expect(body.data).toHaveLength(0)
    expect(body.hasMore).toBe(false)
    expect(body.nextCursor).toBeNull()
  })

  it('respects the limit query parameter', async () => {
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/subscriptions/payments?limit=10',
      headers: alice.authHeader,
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.length).toBeLessThanOrEqual(10)
  })

  it('rejects POST /checkout (route was removed in Wave 1)', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/subscriptions/checkout',
      headers: alice.authHeader,
      payload: { planId: 'STANDARD' },
    })
    expect(res.statusCode).toBe(404)
  })
})
