/**
 * DB fixtures for integration tests.
 *
 * Strategy: each `createTestX` writes via prismaUnsafe (bypassing
 * the tenant guard — fixtures legitimately operate cross-boutique
 * during seeding) and registers a cleanup callback. `cleanupAll()`
 * flushes the registry in LIFO order at end-of-suite.
 *
 * Cascade chain on User delete:
 *   User → Boutique (CASCADE) → ProductVariant, Product, Order,
 *   Customer, StockMovement (all CASCADE via boutique FK).
 *
 * StockMovement.createdByUserId has NO CASCADE, so we explicitly
 * deleteMany({createdByUserId: userId}) before deleting the User.
 */

import { prismaUnsafe } from '../plugins/prisma'

const cleanupFns: Array<() => Promise<void>> = []

export async function createTestUser(opts: { email?: string } = {}) {
  const email =
    opts.email ??
    `test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.dido`

  const user = await prismaUnsafe.user.create({
    data: {
      email,
      fullName: 'Integration Test User',
      passwordHash: 'fixture-no-login',
    },
  })

  cleanupFns.push(async () => {
    // StockMovement.createdByUserId has no cascade — clear those first.
    await prismaUnsafe.stockMovement
      .deleteMany({ where: { createdByUserId: user.id } })
      .catch(() => {})
    await prismaUnsafe.user.delete({ where: { id: user.id } }).catch(() => {})
  })

  return { user }
}

export async function createTestBoutique(opts: {
  userId: string
  name?: string
}) {
  const boutique = await prismaUnsafe.boutique.create({
    data: { userId: opts.userId, name: opts.name ?? 'Test Boutique' },
  })
  // No cleanup — cascades from user delete.
  return { boutique }
}

export interface VariantSeed {
  stock?: number
  committed?: number
  backordered?: number
  backorderEnabled?: boolean
  costPriceOverride?: number
  sellPriceOverride?: number
}

export async function createTestProduct(opts: {
  userId: string
  boutiqueId: string
  name?: string
  baseCostPrice?: number
  baseSellPrice?: number
  variants?: VariantSeed[]
}) {
  const product = await prismaUnsafe.product.create({
    data: {
      userId: opts.userId,
      boutiqueId: opts.boutiqueId,
      name: opts.name ?? 'Test Product',
      baseCostPrice: opts.baseCostPrice ?? 5000,
      baseSellPrice: opts.baseSellPrice ?? 10000,
    },
  })

  const variantSeeds: VariantSeed[] = opts.variants ?? [{ stock: 10 }]
  const variants = await Promise.all(
    variantSeeds.map((v, i) =>
      prismaUnsafe.productVariant.create({
        data: {
          productId: product.id,
          boutiqueId: opts.boutiqueId,
          sku: `SKU-${product.id.slice(0, 8)}-${i}`,
          stockQuantity: v.stock ?? 10,
          onHandQuantity: v.stock ?? 10,
          committedQuantity: v.committed ?? 0,
          backorderedQuantity: v.backordered ?? 0,
          backorderEnabled: v.backorderEnabled ?? false,
          costPrice: v.costPriceOverride ?? null,
          sellPrice: v.sellPriceOverride ?? null,
        },
      }),
    ),
  )

  return { product, variants }
}

export async function createTestBundle(opts: {
  userId: string
  boutiqueId: string
  name: string
  components: Array<{ variantId: string; qtyPerBundle: number }>
}) {
  const bundleProduct = await prismaUnsafe.product.create({
    data: {
      userId: opts.userId,
      boutiqueId: opts.boutiqueId,
      name: opts.name,
      baseCostPrice: 0,
      baseSellPrice: 0,
      isBundle: true,
    },
  })

  const bundleVariant = await prismaUnsafe.productVariant.create({
    data: {
      productId: bundleProduct.id,
      boutiqueId: opts.boutiqueId,
      sku: `BUNDLE-${bundleProduct.id.slice(0, 8)}`,
      stockQuantity: 0,
      onHandQuantity: 0,
    },
  })

  for (const c of opts.components) {
    await prismaUnsafe.bundleComponent.create({
      data: {
        bundleId: bundleProduct.id,
        componentId: c.variantId,
        quantity: c.qtyPerBundle,
      },
    })
  }

  return { bundleProduct, bundleVariant }
}

export async function createTestCustomer(opts: {
  userId: string
  boutiqueId: string
  name?: string
  phone?: string
}) {
  const customer = await prismaUnsafe.customer.create({
    data: {
      userId: opts.userId,
      boutiqueId: opts.boutiqueId,
      name: opts.name ?? 'Test Customer',
      phone:
        opts.phone ??
        `+216${Math.floor(20000000 + Math.random() * 80000000)}`,
    },
  })
  return { customer }
}

export async function resetVariantStock(opts: {
  variantId: string
  onHand: number
  committed?: number
  backordered?: number
}) {
  return prismaUnsafe.productVariant.update({
    where: { id: opts.variantId },
    data: {
      onHandQuantity: opts.onHand,
      stockQuantity: opts.onHand,
      committedQuantity: opts.committed ?? 0,
      backorderedQuantity: opts.backordered ?? 0,
    },
  })
}

export async function cleanupAll() {
  while (cleanupFns.length) {
    const fn = cleanupFns.pop()!
    await fn()
  }
}
