/**
 * E2E tests for Feature 9 — Customer Addresses CRUD + default
 * (NEW_FEATURES_SPEC §2.1/§2.2, FLUTTER_SPEC §3.7).
 *
 * Covers:
 *   - GET returns [] for fresh customer
 *   - POST creates an address; default-first ordering in list
 *   - Single-default invariant on POST (create-as-default unsets old)
 *   - Single-default invariant on PATCH /default (set as default unsets old)
 *   - General PATCH updates fields; rejects `isDefault` in body (use the
 *     dedicated endpoint)
 *   - General PATCH on non-default doesn't touch the default flag
 *   - DELETE soft-deletes; deleting the default leaves the slot empty
 *     (no auto-promote)
 *   - Already-deleted → 404
 *   - Cross-tenant 404 on every endpoint
 *   - Zod rejects bad governorate / empty addressLine / unknown fields /
 *     empty PATCH body
 *   - Customer-not-found → 404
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

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Addr Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob Addr Shop' })

  const a1 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Addr test item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `ADDR-${Date.now()}`,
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

async function createCustomer(): Promise<string> {
  const phone = `+216${Math.floor(20000000 + Math.random() * 80000000)}`
  const res = await call(app, {
    method: 'POST',
    url: '/api/v1/orders',
    headers: aliceHeaders(),
    payload: {
      customer: { name: 'Addr buyer', phone },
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
  if (res.statusCode !== 201) {
    throw new Error(`order create failed: ${res.statusCode} ${res.body}`)
  }
  return res.json().customer.id as string
}

function validAddress(overrides: Record<string, any> = {}) {
  return {
    label: 'Maison',
    addressLine: '12 rue de la Liberté, après la pharmacie',
    city: 'Tunis',
    governorate: 'Tunis',
    deliveryNotes: 'Porte bleue, 3e étage',
    ...overrides,
  }
}

describe('GET /:id/addresses — auth + tenant', () => {
  let customerId: string

  it('seeds a customer', async () => {
    customerId = await createCustomer()
  })

  it('401 without auth', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/addresses`,
    })
    expect(res.statusCode).toBe(401)
  })

  it("Bob cannot list Alice's addresses — 404", async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: bobHeaders(),
    })
    expect(res.statusCode).toBe(404)
  })

  it('Alice sees an empty list for a fresh customer', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ addresses: [] })
  })

  it('non-existent customer → 404', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/00000000-0000-0000-0000-000000000000/addresses`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('POST /:id/addresses — create + Zod', () => {
  let customerId: string

  it('seeds a customer', async () => {
    customerId = await createCustomer()
  })

  it('creates a non-default address', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress(),
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.isDefault).toBe(false)
    expect(body.label).toBe('Maison')
    expect(body.addressLine).toBe('12 rue de la Liberté, après la pharmacie')
    expect(body.city).toBe('Tunis')
    expect(body.governorate).toBe('Tunis')
    expect(body.deliveryNotes).toBe('Porte bleue, 3e étage')
    expect(body.customerId).toBe(customerId)
  })

  it('Zod rejects bad governorate', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress({ governorate: 'NotAGovernorate' }),
    })
    expect(res.statusCode).toBe(400)
  })

  it('Zod rejects empty addressLine', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress({ addressLine: '   ' }),
    })
    expect(res.statusCode).toBe(400)
  })

  it('Zod rejects unknown fields (strict)', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress({ rogueField: true }),
    })
    expect(res.statusCode).toBe(400)
  })

  it("Bob cannot POST under Alice's customer — 404", async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: bobHeaders(),
      payload: validAddress(),
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('Single-default invariant', () => {
  let customerId: string
  let firstDefaultId: string

  it('seeds + creates first default address', async () => {
    customerId = await createCustomer()
    const r1 = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress({ label: 'Maison', isDefault: true }),
    })
    expect(r1.statusCode).toBe(201)
    expect(r1.json().isDefault).toBe(true)
    firstDefaultId = r1.json().id
  })

  it('POSTing a second default unsets the first', async () => {
    const r2 = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress({ label: 'Bureau', isDefault: true }),
    })
    expect(r2.statusCode).toBe(201)
    expect(r2.json().isDefault).toBe(true)

    const dbFirst = await prismaUnsafe.customerAddress.findUniqueOrThrow({
      where: { id: firstDefaultId },
    })
    expect(dbFirst.isDefault).toBe(false)

    const list = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
    })
    const addresses = list.json().addresses as Array<{
      label: string
      isDefault: boolean
    }>
    expect(addresses).toHaveLength(2)
    // Default first, then createdAt DESC
    expect(addresses[0].label).toBe('Bureau')
    expect(addresses[0].isDefault).toBe(true)
    expect(addresses[1].label).toBe('Maison')
    expect(addresses[1].isDefault).toBe(false)
  })

  it('PATCH /default flips default to the older address', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/addresses/${firstDefaultId}/default`,
      headers: aliceHeaders(),
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().isDefault).toBe(true)

    const list = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
    })
    const addrs = list.json().addresses as Array<{
      id: string
      isDefault: boolean
    }>
    const defaults = addrs.filter((a) => a.isDefault)
    expect(defaults).toHaveLength(1)
    expect(defaults[0].id).toBe(firstDefaultId)
  })

  it('PATCH /default is idempotent (re-call same row)', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/addresses/${firstDefaultId}/default`,
      headers: aliceHeaders(),
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().isDefault).toBe(true)
  })

  it("Bob cannot setDefault on Alice's address — 404", async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/addresses/${firstDefaultId}/default`,
      headers: bobHeaders(),
    })
    expect(r.statusCode).toBe(404)
  })
})

describe('PATCH /:id/addresses/:addrId — content update', () => {
  let customerId: string
  let addrId: string

  it('seeds a customer + a default address', async () => {
    customerId = await createCustomer()
    const r = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress({ isDefault: true }),
    })
    addrId = r.json().id
  })

  it('updates label + deliveryNotes', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/addresses/${addrId}`,
      headers: aliceHeaders(),
      payload: {
        label: 'Maison principale',
        deliveryNotes: 'Sonner deux fois',
      },
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().label).toBe('Maison principale')
    expect(r.json().deliveryNotes).toBe('Sonner deux fois')
    // isDefault not touched
    expect(r.json().isDefault).toBe(true)
  })

  it('rejects isDefault in body (use dedicated endpoint)', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/addresses/${addrId}`,
      headers: aliceHeaders(),
      payload: { isDefault: false },
    })
    expect(r.statusCode).toBe(400)
  })

  it('rejects empty PATCH body', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/addresses/${addrId}`,
      headers: aliceHeaders(),
      payload: {},
    })
    expect(r.statusCode).toBe(400)
  })

  it("Bob cannot update Alice's address — 404", async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/addresses/${addrId}`,
      headers: bobHeaders(),
      payload: { label: 'hijack' },
    })
    expect(r.statusCode).toBe(404)
  })

  it('non-existent addrId → 404', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/addresses/00000000-0000-0000-0000-000000000000`,
      headers: aliceHeaders(),
      payload: { label: 'ghost' },
    })
    expect(r.statusCode).toBe(404)
  })
})

describe('DELETE /:id/addresses/:addrId — soft delete', () => {
  let customerId: string
  let defaultAddrId: string
  let secondAddrId: string

  it('seeds a customer with two addresses (one default)', async () => {
    customerId = await createCustomer()
    const r1 = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress({ label: 'Maison', isDefault: true }),
    })
    defaultAddrId = r1.json().id
    const r2 = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
      payload: validAddress({ label: 'Bureau' }),
    })
    secondAddrId = r2.json().id
  })

  it('deleting the default leaves the slot empty (no auto-promote)', async () => {
    const r = await call(app, {
      method: 'DELETE',
      url: `/api/v1/customers/${customerId}/addresses/${defaultAddrId}`,
      headers: aliceHeaders(),
    })
    expect(r.statusCode).toBe(204)

    const list = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/addresses`,
      headers: aliceHeaders(),
    })
    const addrs = list.json().addresses as Array<{
      id: string
      isDefault: boolean
    }>
    expect(addrs).toHaveLength(1)
    expect(addrs[0].id).toBe(secondAddrId)
    expect(addrs[0].isDefault).toBe(false)
  })

  it('second delete on same row → 404', async () => {
    const r = await call(app, {
      method: 'DELETE',
      url: `/api/v1/customers/${customerId}/addresses/${defaultAddrId}`,
      headers: aliceHeaders(),
    })
    expect(r.statusCode).toBe(404)
  })

  it("Bob cannot delete Alice's address — 404", async () => {
    const r = await call(app, {
      method: 'DELETE',
      url: `/api/v1/customers/${customerId}/addresses/${secondAddrId}`,
      headers: bobHeaders(),
    })
    expect(r.statusCode).toBe(404)
  })
})
