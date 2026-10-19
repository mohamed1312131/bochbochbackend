/**
 * E2E tests for /api/v1/customers/*.
 *
 * Coverage:
 *   GET    /                  list (auth + tenant scope)
 *   GET    /:id               get + tenant scope
 *   PUT    /:id               update (whitelist of fields)
 *   POST   /search            phone-prefix search (verifies H15 prefix-handling fix)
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
let bob: Awaited<ReturnType<typeof seedAuthenticatedUser>>
let aliceCustomerId: string
let bobCustomerId: string

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)
  alice = await seedAuthenticatedUser({ boutiqueName: 'Cust Alice' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Cust Bob' })

  const a = await prismaUnsafe.customer.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Alice customer',
      phone: '+21655443322',
    },
  })
  aliceCustomerId = a.id

  const b = await prismaUnsafe.customer.create({
    data: {
      userId: bob.userId,
      boutiqueId: bob.boutiqueId,
      name: 'Bob customer',
      phone: '+21655443323',
    },
  })
  bobCustomerId = b.id
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

const headers = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })

describe('GET / (list)', () => {
  it('returns Alice\'s customers only', async () => {
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/customers',
      headers: headers(),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    const ids = body.data.map((c: any) => c.id)
    expect(ids).toContain(aliceCustomerId)
    expect(ids).not.toContain(bobCustomerId)
  })
})

describe('GET /:id', () => {
  it('Alice gets her own customer', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${aliceCustomerId}`,
      headers: headers(),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().id).toBe(aliceCustomerId)
  })

  it('Alice gets 404 for Bob\'s customer id (no enumeration)', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${bobCustomerId}`,
      headers: headers(),
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('PUT /:id (update)', () => {
  it('updates discount + notes', async () => {
    const res = await call(app, {
      method: 'PUT',
      url: `/api/v1/customers/${aliceCustomerId}`,
      headers: headers(),
      payload: { notes: 'VIP', defaultDiscountAmount: 500 },
    })
    expect(res.statusCode).toBe(200)

    const row = await prismaUnsafe.customer.findUniqueOrThrow({ where: { id: aliceCustomerId } })
    expect(row.notes).toBe('VIP')
    expect(row.defaultDiscountAmount).toBe(500)
  })

  it('rejects PUT for cross-tenant customer id with 404', async () => {
    const res = await call(app, {
      method: 'PUT',
      url: `/api/v1/customers/${bobCustomerId}`,
      headers: headers(),
      payload: { notes: 'pwn' },
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('POST /search — phone prefix (H15 verification)', () => {
  it('finds Alice\'s customer by partial phone digits', async () => {
    // The customer's phone is +21655443322 — should be findable by '5544'
    // or '21655'. After the H15 fix the prefix logic handles +216 / 216 /
    // local digits without double-prepending.
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/customers/search',
      headers: headers(),
      payload: { query: '5544' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    const ids = (body.data ?? body).map((c: any) => c.id)
    expect(ids).toContain(aliceCustomerId)
  })

  it('does NOT find Bob\'s customer (tenant scope)', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/customers/search',
      headers: headers(),
      payload: { query: '5544' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    const ids = (body.data ?? body).map((c: any) => c.id)
    expect(ids).not.toContain(bobCustomerId)
  })
})
