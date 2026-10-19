/**
 * E2E tests for Feature 13 — Bulk Actions (NEW_FEATURES_SPEC §1.7).
 *
 * Covers:
 *   - POST /orders/bulk/status happy path (5 PENDING → CONFIRMED)
 *   - Pre-validate fails when ANY order has a bad transition (no
 *     writes occur — every order's status remains unchanged)
 *   - Cross-tenant orders return 404 (caller never sees the foreign
 *     ids' status)
 *   - Max 50 enforced by Zod
 *   - Bulk /cancel restocks committed_quantity for each order's items
 *   - Idempotent same-status no-op orders don't break the batch
 *   - Auth required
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

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Bulk Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob Bulk Shop' })

  const p = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Bulk test item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `BULK-${Date.now()}`,
          stockQuantity: 1000,
          onHandQuantity: 1000,
        },
      },
    },
    include: { variants: true },
  })
  aliceProductId = p.id
  aliceVariantId = p.variants[0]!.id
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

const aliceHeaders = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })
const bobHeaders = () => ({ ...bob.authHeader, ...bob.boutiqueHeader })

async function createOrder(
  owner: Awaited<ReturnType<typeof seedAuthenticatedUser>> = alice,
  productId: string = aliceProductId,
  variantId: string = aliceVariantId,
): Promise<string> {
  const phone =
    `+216${Math.floor(20000000 + Math.random() * 80000000)}`
  const res = await call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers: { ...owner.authHeader, ...owner.boutiqueHeader },
    payload: {
      customer: { name: 'Bulk buyer', phone },
      items: [
        { productId, variantId, quantity: 1, unitPrice: 12000 },
      ],
      shippingCost: 0,
      discountAmount: 0,
      adSpend: 0,
    },
  })
  if (res.statusCode !== 201) {
    throw new Error(`order create failed: ${res.statusCode} ${res.body}`)
  }
  return res.json().id as string
}

async function transitionTo(orderId: string, status: string) {
  const r = await call(app, {
    method: 'PATCH',
    url: `/api/v1/orders/${orderId}/status`,
    headers: aliceHeaders(),
    payload: { status },
  })
  if (r.statusCode !== 200) {
    throw new Error(`transition failed: ${r.statusCode} ${r.body}`)
  }
}

describe('POST /orders/bulk/status — auth + Zod', () => {
  it('401 without auth', async () => {
    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/status',
      payload: {
        orderIds: ['11111111-1111-4111-8111-111111111111'],
        newStatus: 'CONFIRMED',
      },
    })
    expect(r.statusCode).toBe(401)
  })

  it('Zod rejects empty orderIds', async () => {
    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/status',
      headers: aliceHeaders(),
      payload: { orderIds: [], newStatus: 'CONFIRMED' },
    })
    expect(r.statusCode).toBe(400)
  })

  it('Zod rejects 51 orderIds (max=50)', async () => {
    // Use properly-formatted v4 UUIDs so we exercise the max-length
    // check, not the per-element validator.
    const fake = Array.from(
      { length: 51 },
      (_, i) =>
        `11111111-1111-4111-8111-${i.toString().padStart(12, '0')}`,
    )
    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/status',
      headers: aliceHeaders(),
      payload: { orderIds: fake, newStatus: 'CONFIRMED' },
    })
    expect(r.statusCode).toBe(400)
  })

  it('Zod rejects unknown newStatus', async () => {
    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/status',
      headers: aliceHeaders(),
      payload: {
        orderIds: ['11111111-1111-4111-8111-111111111111'],
        newStatus: 'BANANA',
      },
    })
    expect(r.statusCode).toBe(400)
  })
})

describe('POST /orders/bulk/status — happy path', () => {
  it('confirms 5 PENDING orders in one call', async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push(await createOrder())

    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/status',
      headers: aliceHeaders(),
      payload: { orderIds: ids, newStatus: 'CONFIRMED' },
    })
    expect(r.statusCode).toBe(200)
    const body = r.json()
    expect(body.updated).toBe(5)
    expect(body.results).toHaveLength(5)
    expect(body.results.every((row: any) => row.ok === true)).toBe(true)

    // Every order is now CONFIRMED.
    const rows = await prismaUnsafe.order.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true },
    })
    expect(rows.every((r) => r.status === 'CONFIRMED')).toBe(true)
  })

  it('idempotent: re-running with the same target newStatus is a no-op', async () => {
    const id1 = await createOrder()
    await transitionTo(id1, 'CONFIRMED')
    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/status',
      headers: aliceHeaders(),
      payload: { orderIds: [id1], newStatus: 'CONFIRMED' },
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().updated).toBe(1)
  })
})

describe('POST /orders/bulk/status — pre-validate fails entire batch', () => {
  it('rejects with 400 if ANY order has a bad transition', async () => {
    const valid = await createOrder() // PENDING
    const invalid = await createOrder()
    await transitionTo(invalid, 'CONFIRMED')
    await transitionTo(invalid, 'SHIPPED')
    await transitionTo(invalid, 'DELIVERED') // DELIVERED → CONFIRMED is not allowed

    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/status',
      headers: aliceHeaders(),
      payload: { orderIds: [valid, invalid], newStatus: 'CONFIRMED' },
    })
    expect(r.statusCode).toBe(400)

    // The valid order should still be PENDING — no partial write.
    const dbValid = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: valid },
    })
    expect(dbValid.status).toBe('PENDING')
  })

  it('rejects with 404 when an orderId belongs to another tenant', async () => {
    const aliceOrder = await createOrder()
    // Seed a Bob-owned product so we can create his order independently.
    const bobP = await prismaUnsafe.product.create({
      data: {
        userId: bob.userId,
        boutiqueId: bob.boutiqueId,
        name: 'Bob bulk',
        baseCostPrice: 5000,
        baseSellPrice: 12000,
        variants: {
          create: {
            boutiqueId: bob.boutiqueId,
            sku: `BULK-BOB-${Date.now()}`,
            stockQuantity: 100,
            onHandQuantity: 100,
          },
        },
      },
      include: { variants: true },
    })
    const bobOrder = await createOrder(bob, bobP.id, bobP.variants[0]!.id)

    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/status',
      headers: aliceHeaders(),
      payload: { orderIds: [aliceOrder, bobOrder], newStatus: 'CONFIRMED' },
    })
    expect(r.statusCode).toBe(404)

    // Alice's order must still be PENDING.
    const dbAlice = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: aliceOrder },
    })
    expect(dbAlice.status).toBe('PENDING')
  })
})

describe('POST /orders/bulk/cancel — restock', () => {
  it('cancels 3 PENDING orders and restocks committed_quantity for each', async () => {
    // Snapshot committed_quantity for the variant we'll order from.
    const before = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    const beforeCommitted = before.committedQuantity

    const ids: string[] = []
    for (let i = 0; i < 3; i++) ids.push(await createOrder())

    // After 3 orders of qty 1, committed should be +3.
    const mid = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    expect(mid.committedQuantity).toBe(beforeCommitted + 3)

    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/cancel',
      headers: aliceHeaders(),
      payload: { orderIds: ids },
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().updated).toBe(3)

    // After cancel, committed back to baseline.
    const after = await prismaUnsafe.productVariant.findUniqueOrThrow({
      where: { id: aliceVariantId },
    })
    expect(after.committedQuantity).toBe(beforeCommitted)

    // SALE_CANCELLED movements written.
    for (const id of ids) {
      const movs = await prismaUnsafe.stockMovement.findMany({
        where: {
          referenceType: 'ORDER',
          referenceId: id,
          type: 'SALE_CANCELLED',
        },
      })
      expect(movs.length).toBeGreaterThan(0)
    }
  })

  it("rejects bulk cancel when one order is in a non-cancellable state (DELIVERED)", async () => {
    const ok = await createOrder()
    const delivered = await createOrder()
    await transitionTo(delivered, 'CONFIRMED')
    await transitionTo(delivered, 'SHIPPED')
    await transitionTo(delivered, 'DELIVERED')

    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/orders/bulk/cancel',
      headers: aliceHeaders(),
      payload: { orderIds: [ok, delivered] },
    })
    expect(r.statusCode).toBe(400)

    // The cancellable order must remain PENDING — no partial write.
    const dbOk = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: ok },
    })
    expect(dbOk.status).toBe('PENDING')
  })
})
