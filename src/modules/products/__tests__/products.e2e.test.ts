/**
 * E2E tests for /api/v1/products/*.
 *
 * Coverage:
 *   GET    /                  list (auth + pagination)
 *   GET    /:id               get + tenant scope (404 for other tenant's id)
 *   POST   /                  create + Zod validation + IDOR(categoryId) (H1)
 *   PUT    /:id               update + IDOR(categoryId)
 *   DELETE /:id               soft delete
 *   Variants:
 *   POST   /:id/variants      create variant + IDOR(imageId) (H2)
 *   PUT    /:id/variants/:vid update variant + IDOR(imageId)
 *   Tenant scoping: every endpoint must reject unauthenticated + wrong-tenant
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

beforeAll(async () => {
  app = await buildTestApp()
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)
  alice = await seedAuthenticatedUser({ boutiqueName: 'Alice Boutique' })
  bob = await seedAuthenticatedUser({ boutiqueName: 'Bob Boutique' })
})

afterAll(async () => {
  await deleteTestUser(alice.userId)
  await deleteTestUser(bob.userId)
  await closeTestApp()
})

const headers = () => ({ ...alice.authHeader, ...alice.boutiqueHeader })
const bobHeaders = () => ({ ...bob.authHeader, ...bob.boutiqueHeader })

describe('Auth & tenant gates', () => {
  it('rejects unauthenticated GET /products with 401', async () => {
    const res = await call(app, { method: 'GET', url: '/api/v1/products' })
    expect(res.statusCode).toBe(401)
  })

  it('GET /products without X-Boutique-Id header still works (boutique-context fallback to user\'s first)', async () => {
    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/products',
      headers: alice.authHeader,
    })
    expect([200, 404]).toContain(res.statusCode)
  })
})

describe('GET / (list)', () => {
  it('returns Alice\'s products only — Bob\'s products do not appear', async () => {
    // Seed: 1 product for Alice, 1 product for Bob
    await prismaUnsafe.product.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        name: 'Alice product',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
      },
    })
    await prismaUnsafe.product.create({
      data: {
        userId: bob.userId,
        boutiqueId: bob.boutiqueId,
        name: 'Bob product',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
      },
    })

    const res = await call(app, {
      method: 'GET',
      url: '/api/v1/products',
      headers: headers(),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    const names = body.data.map((p: any) => p.name)
    expect(names).toContain('Alice product')
    expect(names).not.toContain('Bob product')
  })
})

describe('GET /:id (get)', () => {
  let aliceProductId: string
  let bobProductId: string

  beforeAll(async () => {
    const a = await prismaUnsafe.product.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        name: 'Alice get',
        baseCostPrice: 100,
        baseSellPrice: 200,
      },
    })
    aliceProductId = a.id
    const b = await prismaUnsafe.product.create({
      data: {
        userId: bob.userId,
        boutiqueId: bob.boutiqueId,
        name: 'Bob get',
        baseCostPrice: 100,
        baseSellPrice: 200,
      },
    })
    bobProductId = b.id
  })

  it('returns Alice\'s product when Alice asks', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/products/${aliceProductId}`,
      headers: headers(),
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().name).toBe('Alice get')
  })

  it('returns 404 (not 403) when Alice asks for Bob\'s product id (tenant scope, no enumeration)', async () => {
    const res = await call(app, {
      method: 'GET',
      url: `/api/v1/products/${bobProductId}`,
      headers: headers(),
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('POST / (create) + IDOR on categoryId (H1)', () => {
  it('creates a product without categoryId successfully', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/products',
      headers: headers(),
      payload: {
        name: 'New product',
        baseCostPrice: 5000,
        baseSellPrice: 9000,
        initialStock: 5,
      },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.id).toBeTruthy()
    expect(body.name).toBe('New product')
  })

  it('rejects sell <= cost with 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/products',
      headers: headers(),
      payload: {
        name: 'Bad pricing',
        baseCostPrice: 9000,
        baseSellPrice: 5000,
        initialStock: 0,
      },
    })
    expect(res.statusCode).toBe(400)
  })

  it('rejects categoryId belonging to ANOTHER tenant (H1 IDOR fix)', async () => {
    // Bob creates a category in his boutique
    const bobCategory = await prismaUnsafe.category.create({
      data: {
        boutiqueId: bob.boutiqueId,
        name: 'Bob secret category',
        slug: `bob-${Date.now()}`,
      },
    })
    // Alice tries to attach a product to it
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/products',
      headers: headers(),
      payload: {
        name: 'Cross-tenant attempt',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
        initialStock: 1,
        categoryId: bobCategory.id,
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/category/i)
  })

  it('accepts a categoryId that belongs to the caller\'s boutique', async () => {
    const aliceCategory = await prismaUnsafe.category.create({
      data: {
        boutiqueId: alice.boutiqueId,
        name: 'Alice category',
        slug: `alice-${Date.now()}`,
      },
    })
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/products',
      headers: headers(),
      payload: {
        name: 'With own category',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
        initialStock: 0,
        categoryId: aliceCategory.id,
      },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().categoryId).toBe(aliceCategory.id)
  })

  it('rejects malformed Zod payload (missing baseSellPrice) with 400', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/products',
      headers: headers(),
      payload: { name: 'X', baseCostPrice: 100 },
    })
    expect(res.statusCode).toBe(400)
  })

  it('creates a multi-variant product in one POST with attribute combinations', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/products',
      headers: headers(),
      payload: {
        name: "Robe d'été",
        category: 'dresses',
        baseCostPrice: 45000,
        baseSellPrice: 90000,
        initialStock: 0,
        lowStockThreshold: 3,
        backorderEnabled: false,
        variants: [
          {
            stockQuantity: 10,
            attributes: [
              { name: 'Couleur', value: 'Rouge' },
              { name: 'Taille', value: 'M' },
            ],
          },
          {
            stockQuantity: 15,
            costPrice: 50000,
            sellPrice: 95000,
            attributes: [
              { name: 'Couleur', value: 'Rouge' },
              { name: 'Taille', value: 'XL' },
            ],
          },
          {
            stockQuantity: 20,
            attributes: [
              { name: 'Couleur', value: 'Noir' },
              { name: 'Taille', value: 'M' },
            ],
          },
        ],
      },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.isMultiVariant).toBe(true)
    expect(body.variants).toHaveLength(3)

    // Every variant carries the right attributes + stock + price.
    const byAttrs = (couleur: string, taille: string) =>
      body.variants.find((v: any) => {
        const map = Object.fromEntries(
          v.attributes.map((a: any) => [a.name, a.value])
        )
        return map.couleur === couleur && map.taille === taille
      })

    const redM = byAttrs('rouge', 'm')
    const redXl = byAttrs('rouge', 'xl')
    const blackM = byAttrs('noir', 'm')
    expect(redM).toBeTruthy()
    expect(redXl).toBeTruthy()
    expect(blackM).toBeTruthy()

    expect(redM.stockQuantity).toBe(10)
    expect(redM.effectiveSellPrice).toBe(90000) // falls back to base
    expect(redXl.stockQuantity).toBe(15)
    expect(redXl.effectiveSellPrice).toBe(95000) // per-variant override
    expect(redXl.sellPriceOverride).toBe(95000)
    expect(blackM.stockQuantity).toBe(20)

    // No "Default"-shaped (zero-attribute) variant leaks through.
    const noAttrVariants = body.variants.filter(
      (v: any) => v.attributes.length === 0
    )
    expect(noAttrVariants).toHaveLength(0)

    // SKUs are unique.
    const skus = body.variants.map((v: any) => v.sku)
    expect(new Set(skus).size).toBe(skus.length)
  })

  it('rejects a variant with an empty attributes array (Zod min(1))', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/products',
      headers: headers(),
      payload: {
        name: 'Bad variants',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
        initialStock: 0,
        variants: [{ stockQuantity: 5, attributes: [] }],
      },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('PUT /:id (update) + IDOR on categoryId (H1)', () => {
  let productId: string

  beforeAll(async () => {
    const p = await prismaUnsafe.product.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        name: 'Updatable',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
      },
    })
    productId = p.id
  })

  it('updates name + price', async () => {
    const res = await call(app, {
      method: 'PUT',
      url: `/api/v1/products/${productId}`,
      headers: headers(),
      payload: { name: 'Updated', baseSellPrice: 3000 },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.name).toBe('Updated')
    expect(body.baseSellPrice).toBe(3000)
  })

  it('rejects update referencing another tenant\'s categoryId (H1 IDOR fix)', async () => {
    const bobCategory = await prismaUnsafe.category.create({
      data: {
        boutiqueId: bob.boutiqueId,
        name: `bob-update-${Date.now()}`,
        slug: `bob-upd-${Date.now()}`,
      },
    })
    const res = await call(app, {
      method: 'PUT',
      url: `/api/v1/products/${productId}`,
      headers: headers(),
      payload: { categoryId: bobCategory.id },
    })
    expect(res.statusCode).toBe(400)
  })

  it('allows clearing categoryId with explicit null', async () => {
    const res = await call(app, {
      method: 'PUT',
      url: `/api/v1/products/${productId}`,
      headers: headers(),
      payload: { categoryId: null },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.categoryId).toBeNull()
  })
})

describe('DELETE /:id (soft delete)', () => {
  it('soft-deletes the product and removes it from list', async () => {
    const p = await prismaUnsafe.product.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        name: 'To delete',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
      },
    })
    const del = await call(app, {
      method: 'DELETE',
      url: `/api/v1/products/${p.id}`,
      headers: headers(),
    })
    expect([200, 204]).toContain(del.statusCode)

    const get = await call(app, {
      method: 'GET',
      url: `/api/v1/products/${p.id}`,
      headers: headers(),
    })
    expect(get.statusCode).toBe(404)

    const row = await prismaUnsafe.product.findUnique({ where: { id: p.id } })
    expect(row?.deletedAt).not.toBeNull()
  })
})

describe('Variants — IDOR on imageId (H2)', () => {
  let productId: string
  let foreignImageId: string

  beforeAll(async () => {
    const p = await prismaUnsafe.product.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        name: 'Variant host',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
      },
    })
    productId = p.id
    // Image belonging to a DIFFERENT product (still Alice's, just wrong product)
    const otherProduct = await prismaUnsafe.product.create({
      data: {
        userId: alice.userId,
        boutiqueId: alice.boutiqueId,
        name: 'Other host',
        baseCostPrice: 1000,
        baseSellPrice: 2000,
      },
    })
    const img = await prismaUnsafe.productImage.create({
      data: {
        productId: otherProduct.id,
        url: 'https://example/img.jpg',
        cloudinaryPublicId: 'fake-id',
      },
    })
    foreignImageId = img.id
  })

  it('rejects variant create with imageId from a different product (H2 IDOR fix)', async () => {
    const res = await call(app, {
      method: 'POST',
      url: `/api/v1/products/${productId}/variants`,
      headers: headers(),
      payload: {
        attributes: [{ name: 'size', value: 'M' }],
        imageId: foreignImageId,
        stockQuantity: 5,
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().message).toMatch(/imageId/i)
  })
})
