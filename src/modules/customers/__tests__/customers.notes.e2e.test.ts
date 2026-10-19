/**
 * E2E tests for Feature 8 — Customer Notes CRUD (NEW_FEATURES_SPEC §2.2,
 * FLUTTER_SPEC §3.6).
 *
 * Covers:
 *   - GET /:id/notes returns [] for fresh customer; ordering pinned-first
 *     then createdAt DESC.
 *   - POST creates a note (default isPinned=false → 201).
 *   - POST with isPinned=true enforces the single-pin invariant
 *     (previously pinned note is unpinned).
 *   - PATCH updates content; PATCH pinning unpins others.
 *   - DELETE soft-deletes (note disappears from list).
 *   - Cross-tenant 404 on every endpoint.
 *   - Bad noteId / bad customerId → 404.
 *   - Zod rejects empty content / over-length / unknown fields / empty body.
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

  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Notes Shop' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob Notes Shop' })

  const a1 = await prismaUnsafe.product.create({
    data: {
      userId: alice.userId,
      boutiqueId: alice.boutiqueId,
      name: 'Notes test item',
      baseCostPrice: 5000,
      baseSellPrice: 12000,
      variants: {
        create: {
          boutiqueId: alice.boutiqueId,
          sku: `NOTES-${Date.now()}`,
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
      customer: { name: 'Notes buyer', phone },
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

describe('GET /customers/:id/notes — auth + tenant', () => {
  let customerId: string

  it('seeds a customer', async () => {
    customerId = await createCustomer()
  })

  it('returns 401 without auth', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/notes`,
    })
    expect(res.statusCode).toBe(401)
  })

  it("Bob cannot list Alice's notes — 404", async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: bobHeaders(),
    })
    expect(res.statusCode).toBe(404)
  })

  it('Alice sees an empty list for a fresh customer', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ notes: [] })
  })

  it('non-existent customer → 404', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/00000000-0000-0000-0000-000000000000/notes`,
      headers: aliceHeaders(),
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('POST /customers/:id/notes — create + Zod', () => {
  let customerId: string

  it('seeds a customer', async () => {
    customerId = await createCustomer()
  })

  it('creates an unpinned note (default isPinned=false)', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: 'Prefers Aramex; calls before delivery.' },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.content).toBe('Prefers Aramex; calls before delivery.')
    expect(body.isPinned).toBe(false)
    expect(body.customerId).toBe(customerId)
  })

  it('Zod rejects empty content', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: '' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('Zod rejects over-length content', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: 'x'.repeat(2001) },
    })
    expect(res.statusCode).toBe(400)
  })

  it('Zod rejects unknown fields (strict)', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: 'hello', unknown: true },
    })
    expect(res.statusCode).toBe(400)
  })

  it('Bob cannot create note for Alice\'s customer — 404', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: bobHeaders(),
      payload: { content: 'cross-tenant' },
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('Single-pin invariant', () => {
  let customerId: string
  let firstPinnedId: string

  it('seeds a customer + creates first pinned note', async () => {
    customerId = await createCustomer()
    const r1 = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: 'note A', isPinned: true },
    })
    expect(r1.statusCode).toBe(201)
    firstPinnedId = r1.json().id
  })

  it('creating a second pinned note unpins the first', async () => {
    const r2 = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: 'note B', isPinned: true },
    })
    expect(r2.statusCode).toBe(201)
    expect(r2.json().isPinned).toBe(true)

    // Note A should now be unpinned.
    const dbA = await prismaUnsafe.customerNote.findUniqueOrThrow({
      where: { id: firstPinnedId },
    })
    expect(dbA.isPinned).toBe(false)

    // List ordering: pinned (B) first, then A.
    const list = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
    })
    expect(list.statusCode).toBe(200)
    const notes = list.json().notes
    expect(notes).toHaveLength(2)
    expect(notes[0].content).toBe('note B')
    expect(notes[0].isPinned).toBe(true)
    expect(notes[1].content).toBe('note A')
    expect(notes[1].isPinned).toBe(false)
  })

  it('PATCH pinning an unpinned note unpins the previously pinned one', async () => {
    // After previous test, note B is pinned. Re-pin note A → B unpins.
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/notes/${firstPinnedId}`,
      headers: aliceHeaders(),
      payload: { isPinned: true },
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().isPinned).toBe(true)

    const list = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
    })
    const notes = list.json().notes
    // Exactly one pinned.
    const pinned = notes.filter((n: any) => n.isPinned)
    expect(pinned).toHaveLength(1)
    expect(pinned[0].id).toBe(firstPinnedId)
  })
})

describe('PATCH /customers/:id/notes/:noteId — update', () => {
  let customerId: string
  let noteId: string

  it('seeds a customer + a note', async () => {
    customerId = await createCustomer()
    const r = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: 'first draft' },
    })
    noteId = r.json().id
  })

  it('updates content', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/notes/${noteId}`,
      headers: aliceHeaders(),
      payload: { content: 'revised draft' },
    })
    expect(r.statusCode).toBe(200)
    expect(r.json().content).toBe('revised draft')
  })

  it('Zod rejects empty body', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/notes/${noteId}`,
      headers: aliceHeaders(),
      payload: {},
    })
    expect(r.statusCode).toBe(400)
  })

  it('Bob cannot update Alice\'s note — 404', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/notes/${noteId}`,
      headers: bobHeaders(),
      payload: { content: 'hijack' },
    })
    expect(r.statusCode).toBe(404)
  })

  it('non-existent noteId → 404', async () => {
    const r = await call(app, {
      method: 'PATCH',
      url: `/api/v1/customers/${customerId}/notes/00000000-0000-0000-0000-000000000000`,
      headers: aliceHeaders(),
      payload: { content: 'ghost' },
    })
    expect(r.statusCode).toBe(404)
  })
})

describe('DELETE /customers/:id/notes/:noteId — soft delete', () => {
  let customerId: string
  let noteId: string

  it('seeds a customer + a note', async () => {
    customerId = await createCustomer()
    const r = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: 'temporary note' },
    })
    noteId = r.json().id
  })

  it('soft deletes the note (204) and removes it from list', async () => {
    const r = await call(app, {
      method: 'DELETE',
      url: `/api/v1/customers/${customerId}/notes/${noteId}`,
      headers: aliceHeaders(),
    })
    expect(r.statusCode).toBe(204)

    const list = await call(app, {
      method: 'GET',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
    })
    expect(list.json().notes).toHaveLength(0)

    const db = await prismaUnsafe.customerNote.findUniqueOrThrow({
      where: { id: noteId },
    })
    expect(db.deletedAt).not.toBeNull()
  })

  it('second delete → 404 (already deleted)', async () => {
    const r = await call(app, {
      method: 'DELETE',
      url: `/api/v1/customers/${customerId}/notes/${noteId}`,
      headers: aliceHeaders(),
    })
    expect(r.statusCode).toBe(404)
  })

  it('Bob cannot delete Alice\'s note — 404', async () => {
    // Seed a new note and try cross-tenant delete.
    const r1 = await call(app, {
      method: 'POST',
      url: `/api/v1/customers/${customerId}/notes`,
      headers: aliceHeaders(),
      payload: { content: 'fresh' },
    })
    const freshId = r1.json().id
    const r2 = await call(app, {
      method: 'DELETE',
      url: `/api/v1/customers/${customerId}/notes/${freshId}`,
      headers: bobHeaders(),
    })
    expect(r2.statusCode).toBe(404)
  })
})
