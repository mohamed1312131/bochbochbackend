/**
 * E2E tests for PATCH /customers/:id/toggles + the order-create
 * gating that blocks orders for blocked customers.
 *
 * Covers:
 *   - block from unblocked → isBlocked=true, blockedAt stamped, reason saved
 *   - unblock → isBlocked=false, blockedAt + blockReason cleared
 *   - re-block (already blocked + new reason) → blockedAt preserved
 *   - reason-only edit while blocked
 *   - requirePrepayment toggle independently
 *   - empty body → 400
 *   - cross-tenant 404
 *   - order POST blocked when customer.isBlocked=true → 409
 *   - order POST works again after unblock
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

let aliceProductId: string
let aliceVariantId: string

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Toggle Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob Toggle Shop' })

  const a1 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Toggle item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `TGL-${Date.now()}`,
          stockQuantity: 50,
          onHandQuantity: 50,
        },
      },
    },
    include: { variants: true },
  })
  aliceProductId = a1.id
  aliceVariantId = a1.variants[0]!.id
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

const aliceHeaders = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })
const bobHeaders = () => ({ ...bob.authHeader, ...bob.boutiqueHeader })

// Stable phone for the toggle-test customer so we can re-target it
// across order POSTs.
const customerPhone = `+216${Math.floor(20000000 + Math.random() * 80000000)}`

async function postOrder(headers: Record<string, string>) {
  return call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers,
    payload: {
      customer: { name: 'Toggle buyer', phone: customerPhone },
      items: [
        {
          productId: aliceProductId,
          variantId: aliceVariantId,
          quantity: 1,
          unitPrice: 12000,
        },
      ],
      shippingCost: 0,
      discountAmount: 0,
      adSpend: 0,
    },
  })
}

let customerId: string

describe('PATCH /customers/:id/toggles — fixture', () => {
  it('seeds a customer via order creation', async () => {
    const res = await postOrder(aliceHeaders())
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.customer.id).toBeTruthy()
    customerId = body.customer.id
  })
})

describe('PATCH /customers/:id/toggles — block lifecycle', () => {
  it('block from unblocked → isBlocked=true + blockedAt stamped + reason saved', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: {
        isBlocked: true,
        blockReason: 'Refus COD répété',
      },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.isBlocked).toBe(true)
    expect(body.blockReason).toBe('Refus COD répété')
    expect(body.blockedAt).toBeTruthy()
  })

  it('re-block (already blocked) preserves original blockedAt + updates reason', async () => {
    const before = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { blockedAt: true },
    })
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: {
        isBlocked: true,
        blockReason: 'Updated reason',
      },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.blockReason).toBe('Updated reason')
    // Same timestamp — no re-stamp on idempotent block
    expect(new Date(body.blockedAt).getTime()).toBe(before.blockedAt!.getTime())
  })

  it('reason-only edit while blocked', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { blockReason: 'Tertiary reason' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().blockReason).toBe('Tertiary reason')
  })

  it('unblock → isBlocked=false + blockedAt and blockReason cleared', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { isBlocked: false },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.isBlocked).toBe(false)
    expect(body.blockReason).toBeNull()
    expect(body.blockedAt).toBeNull()
  })
})

describe('PATCH /customers/:id/toggles — requirePrepayment', () => {
  it('toggles requirePrepayment independently of block state', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { requirePrepayment: true },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.requirePrepayment).toBe(true)
    expect(body.isBlocked).toBe(false) // unaffected
  })
})

describe('PATCH /customers/:id/toggles — validation + auth', () => {
  it('empty body → 400', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: {},
    })
    expect(res.statusCode).toBe(400)
  })

  it('Bob cannot toggle Alice\'s customer (cross-tenant) → 404', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: bobHeaders(),
      payload: { isBlocked: true },
    })
    expect(res.statusCode).toBe(404)
  })

  it('returns 401 without auth', async () => {
    const res = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      payload: { isBlocked: true },
    })
    expect(res.statusCode).toBe(401)
  })
})

describe('Order create gating (NEW_FEATURES_SPEC §3.4)', () => {
  it('blocked customer → POST /orders rejected with 409', async () => {
    // Block first
    const blockRes = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { isBlocked: true, blockReason: 'Frequent refusals' },
    })
    expect(blockRes.statusCode).toBe(200)

    // Try to order
    const res = await postOrder(aliceHeaders())
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toMatch(/bloqué/i)
  })

  it('blocked customer\'s profile is NOT mutated by the rejected order attempt', async () => {
    // The customer name in the rejected payload was 'Toggle buyer' — verify
    // the DB row wasn't touched (still 'Toggle buyer' but the test re-uses
    // the same name; the assertion that matters is updatedAt didn't move).
    const before = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { updatedAt: true, isBlocked: true, blockReason: true },
    })
    await postOrder(aliceHeaders()).catch(() => {})
    const after = await prismaUnsafe.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { updatedAt: true, isBlocked: true, blockReason: true },
    })
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime())
    expect(after.isBlocked).toBe(true)
    expect(after.blockReason).toBe(before.blockReason)
  })

  it('after unblock, POST /orders works again', async () => {
    const unblockRes = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/toggles`,
      headers: aliceHeaders(),
      payload: { isBlocked: false },
    })
    expect(unblockRes.statusCode).toBe(200)

    const res = await postOrder(aliceHeaders())
    expect(res.statusCode).toBe(201)
  })
})
