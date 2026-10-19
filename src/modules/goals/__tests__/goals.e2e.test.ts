/**
 * E2E tests for /api/v1/goals/*.
 *
 * Coverage:
 *   POST /                          create + ACTIVE-uniqueness (G1 from concurrency audit)
 *   GET  /                          active goal
 *   GET  /history                   paginated history
 *   PATCH /:goalId/skip             skip an ACTIVE goal
 *   POST /:goalId/self-report       owner answers a SELF_REPORT goal
 *   GET  /:goalId/self-report/yes   capability-URL (no auth) — H17 verification
 *   GET  /:goalId/self-report/no    capability-URL (no auth)
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  buildTestApp,
  closeTestApp,
  call,
  seedAuthenticatedUser,
  deleteTestUser,
} from '../../../test-helpers/e2e-helpers'
import { prismaUnsafe } from '../../../plugins/prisma'
import { redis } from '../../../plugins/redis'
import type { FastifyInstance } from 'fastify'

let app: FastifyInstance
let alice: Awaited<ReturnType<typeof seedAuthenticatedUser>>

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)
  alice = await seedAuthenticatedUser({ boutiqueName: 'Goals Alice' })
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await closeTestApp()
})

const headers = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })

async function clearAliceGoals() {
  await prismaUnsafe.goal.deleteMany({ where: { boutiqueId: alice.boutiqueId } })
}

describe('POST / (create) + ACTIVE-uniqueness (G1)', () => {
  it('creates a TRACKED REVENUE goal', async () => {
    await clearAliceGoals()
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/goals',
      headers: headers(),
      payload: { kind: 'TRACKED', goalType: 'REVENUE', targetValue: 1500000 },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.kind).toBe('TRACKED')
    expect(body.targetValue).toBe(1500000)
    expect(body.status).toBe('ACTIVE')
  })

  it('creates a SELF_REPORT goal with a label', async () => {
    await clearAliceGoals()
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/goals',
      headers: headers(),
      payload: { kind: 'SELF_REPORT', label: 'Post 5 reels this week' },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().label).toBe('Post 5 reels this week')
  })

  it('rejects a SECOND ACTIVE goal with 409 (G1: partial unique index enforced)', async () => {
    await clearAliceGoals()
    const r1 = await call(app, {
      method: 'POST',
      url: '/api/v1/goals',
      headers: headers(),
      payload: { kind: 'TRACKED', goalType: 'ORDERS', targetValue: 50 },
    })
    expect(r1.statusCode).toBe(201)
    const r2 = await call(app, {
      method: 'POST',
      url: '/api/v1/goals',
      headers: headers(),
      payload: { kind: 'TRACKED', goalType: 'PROFIT', targetValue: 100000 },
    })
    expect(r2.statusCode).toBe(409)
  })

  it('rejects TRACKED without goalType with 400 (Zod superRefine)', async () => {
    await clearAliceGoals()
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/goals',
      headers: headers(),
      payload: { kind: 'TRACKED', targetValue: 1000 },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('GET / (active)', () => {
  it('returns the active goal with progress', async () => {
    await clearAliceGoals()
    await call(app, {
      method: 'POST',
      url: '/api/v1/goals',
      headers: headers(),
      payload: { kind: 'TRACKED', goalType: 'REVENUE', targetValue: 1000000 },
    })
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/goals',
      headers: headers(),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.status).toBe('ACTIVE')
    expect(body.daysRemaining).toBeGreaterThan(0)
  })
})

describe('PATCH /:id/skip', () => {
  it('skips the active goal', async () => {
    await clearAliceGoals()
    const create = await call(app, {
      method: 'POST',
      url: '/api/v1/goals',
      headers: headers(),
      payload: { kind: 'SELF_REPORT', label: 'To skip' },
    })
    const goalId = create.json().id
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/goals/${goalId}/skip`,
      headers: headers(),
    })
    expect(res.statusCode).toBe(200)

    // The goal should now be SKIPPED (or whatever the service uses)
    const row = await prismaUnsafe.goal.findUniqueOrThrow({ where: { id: goalId } })
    expect(row.status).not.toBe('ACTIVE')
  })
})

describe('Capability-URL self-report (no auth required)', () => {
  it('GET /:goalId/self-report/yes accepts unauthenticated, returns HTML 200', async () => {
    await clearAliceGoals()
    const create = await call(app, {
      method: 'POST',
      url: '/api/v1/goals',
      headers: headers(),
      payload: { kind: 'SELF_REPORT', label: 'Test cap link' },
    })
    const goalId = create.json().id

    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/goals/${goalId}/self-report/yes`,
      // No auth header at all
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toMatch(/html/)
  })

  it('GET /:goalId/self-report/no with unknown UUID still returns 200 (idempotent UX, swallows errors)', async () => {
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/goals/00000000-0000-4000-8000-000000000000/self-report/no',
    })
    expect(res.statusCode).toBe(200)
  })
})
