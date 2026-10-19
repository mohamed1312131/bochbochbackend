import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { prisma, prismaUnsafe } from '../../../plugins/prisma'
import { ConflictError } from '../../../utils/errors'
import {
  cleanupAll,
  createTestBoutique,
  createTestBundle,
  createTestProduct,
  createTestUser,
  resetVariantStock,
} from '../../../test-helpers/db-fixtures'
import { OrderService } from '../orders.service'
import { ReturnService } from '../returns/returns.service'
import type { CreateOrderInput } from '../orders.schema'

const BASELINE_STOCK = 10

let userId: string
let boutiqueId: string
let productId: string
let variantId: string
let orderService: OrderService
let returnService: ReturnService

function buildOrderInput(qty: number): CreateOrderInput {
  return {
    customer: {
      name: 'Buyer',
      phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}`,
    },
    items: [
      { productId, variantId, quantity: qty, unitPrice: 10000 },
    ],
    shippingCost: 0,
    discountAmount: 0,
    adSpend: 0,
  }
}

async function getVariant() {
  return prismaUnsafe.productVariant.findUniqueOrThrow({
    where: { id: variantId },
    select: {
      onHandQuantity: true,
      committedQuantity: true,
      stockQuantity: true,
    },
  })
}

async function getMovementsForOrder(orderId: string) {
  return prisma.stockMovement.findMany({
    where: {
      boutiqueId,
      referenceType: 'ORDER',
      referenceId: orderId,
    },
    orderBy: { createdAt: 'asc' },
  })
}

async function getMovementsForReturn(returnId: string) {
  return prisma.stockMovement.findMany({
    where: {
      boutiqueId,
      referenceType: 'RETURN',
      referenceId: returnId,
    },
  })
}

async function transitionOrder(orderId: string, status: 'CONFIRMED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED') {
  return orderService.updateStatus(orderId, userId, boutiqueId, status)
}

describe('order ↔ stock integration', () => {
  beforeAll(async () => {
    const { user } = await createTestUser()
    userId = user.id
    const { boutique } = await createTestBoutique({ userId })
    boutiqueId = boutique.id
    const { product, variants } = await createTestProduct({
      userId,
      boutiqueId,
      variants: [{ stock: BASELINE_STOCK }],
    })
    productId = product.id
    variantId = variants[0]!.id

    orderService = new OrderService(prisma)
    returnService = new ReturnService(prisma, orderService)
  })

  afterAll(async () => {
    await cleanupAll()
  })

  beforeEach(async () => {
    await resetVariantStock({ variantId, onHand: BASELINE_STOCK, committed: 0 })
  })

  // 1 — Create order in-stock
  it('create order: on_hand decreases, committed increases, 1 SALE movement', async () => {
    const order = await orderService.create(userId, boutiqueId, buildOrderInput(3))

    const v = await getVariant()
    expect(v.onHandQuantity).toBe(BASELINE_STOCK - 3)
    expect(v.committedQuantity).toBe(3)
    expect(v.stockQuantity).toBe(BASELINE_STOCK - 3) // legacy mirror

    const movs = await getMovementsForOrder(order.id)
    expect(movs).toHaveLength(1)
    expect(movs[0]!.type).toBe('SALE')
    expect(movs[0]!.quantityChange).toBe(-3)
    expect(movs[0]!.stockBefore).toBe(BASELINE_STOCK)
    expect(movs[0]!.stockAfter).toBe(BASELINE_STOCK - 3)
  })

  // 2 — Cancel PENDING
  it('cancel PENDING order: stock restored + SALE_CANCELLED', async () => {
    const order = await orderService.create(userId, boutiqueId, buildOrderInput(4))
    await transitionOrder(order.id, 'CANCELLED')

    const v = await getVariant()
    expect(v.onHandQuantity).toBe(BASELINE_STOCK)
    expect(v.committedQuantity).toBe(0)
    expect(v.stockQuantity).toBe(BASELINE_STOCK)

    const movs = await getMovementsForOrder(order.id)
    expect(movs.map((m) => m.type)).toEqual(['SALE', 'SALE_CANCELLED'])
    const cancel = movs[1]!
    expect(cancel.quantityChange).toBe(4)
    expect(cancel.stockAfter).toBe(BASELINE_STOCK)
  })

  // 3 — Cancel SHIPPED (NEW: courier-return path)
  it('cancel SHIPPED order: stock restored + SALE_CANCELLED', async () => {
    const order = await orderService.create(userId, boutiqueId, buildOrderInput(2))
    await transitionOrder(order.id, 'CONFIRMED')
    await transitionOrder(order.id, 'SHIPPED')

    // Pre-cancel state: committed still 2 (holds through SHIPPED).
    let v = await getVariant()
    expect(v.committedQuantity).toBe(2)
    expect(v.onHandQuantity).toBe(BASELINE_STOCK - 2)

    await transitionOrder(order.id, 'CANCELLED')

    v = await getVariant()
    expect(v.onHandQuantity).toBe(BASELINE_STOCK)
    expect(v.committedQuantity).toBe(0)

    const movs = await getMovementsForOrder(order.id)
    expect(movs.map((m) => m.type)).toEqual(['SALE', 'SALE_CANCELLED'])
  })

  // 4 — Deliver SHIPPED
  it('deliver SHIPPED order: committed clears, no new movement', async () => {
    const order = await orderService.create(userId, boutiqueId, buildOrderInput(2))
    await transitionOrder(order.id, 'CONFIRMED')
    await transitionOrder(order.id, 'SHIPPED')

    const movsBefore = await getMovementsForOrder(order.id)
    expect(movsBefore).toHaveLength(1) // only the SALE

    await transitionOrder(order.id, 'DELIVERED')

    const v = await getVariant()
    expect(v.onHandQuantity).toBe(BASELINE_STOCK - 2) // unchanged
    expect(v.committedQuantity).toBe(0) // cleared

    const movsAfter = await getMovementsForOrder(order.id)
    expect(movsAfter).toHaveLength(1) // delivery is status-only
    expect(movsAfter[0]!.type).toBe('SALE')
  })

  // 5 — Approve return on DELIVERED
  it('approve return on DELIVERED: on_hand restored + RETURN movement + returnedQuantity++', async () => {
    const order = await orderService.create(userId, boutiqueId, buildOrderInput(3))
    await transitionOrder(order.id, 'CONFIRMED')
    await transitionOrder(order.id, 'SHIPPED')
    await transitionOrder(order.id, 'DELIVERED')

    const orderItem = await prismaUnsafe.orderItem.findFirstOrThrow({
      where: { orderId: order.id },
    })

    const ret = await returnService.create(order.id, userId, boutiqueId, {
      orderItemId: orderItem.id,
      quantityReturned: 2,
      reason: 'DEFECTIVE',
      refundAmount: 20000,
      returnShippingCost: 0,
    })

    await returnService.updateStatus(order.id, ret.id, userId, boutiqueId, {
      status: 'APPROVED',
    })

    const v = await getVariant()
    // After delivery: onHand = 7. After approved return of 2: onHand = 9.
    expect(v.onHandQuantity).toBe(BASELINE_STOCK - 3 + 2)
    expect(v.committedQuantity).toBe(0)

    const returnMovs = await getMovementsForReturn(ret.id)
    expect(returnMovs).toHaveLength(1)
    expect(returnMovs[0]!.type).toBe('RETURN')
    expect(returnMovs[0]!.quantityChange).toBe(2)

    const refreshedItem = await prismaUnsafe.orderItem.findUniqueOrThrow({
      where: { id: orderItem.id },
    })
    expect(refreshedItem.returnedQuantity).toBe(2)
  })

  // 6 — Create return on SHIPPED (auto-cancel; no duplicate RETURN on approval)
  it('return on SHIPPED: auto-cancels via 7a, SALE+SALE_CANCELLED, no RETURN movement on approval', async () => {
    const order = await orderService.create(userId, boutiqueId, buildOrderInput(2))
    await transitionOrder(order.id, 'CONFIRMED')
    await transitionOrder(order.id, 'SHIPPED')

    const orderItem = await prismaUnsafe.orderItem.findFirstOrThrow({
      where: { orderId: order.id },
    })

    const ret = await returnService.create(order.id, userId, boutiqueId, {
      orderItemId: orderItem.id,
      quantityReturned: 1,
      reason: 'CHANGED_MIND',
      refundAmount: 10000,
      returnShippingCost: 0,
    })

    // After return creation (auto-cancel triggered):
    const v = await getVariant()
    expect(v.onHandQuantity).toBe(BASELINE_STOCK)
    expect(v.committedQuantity).toBe(0)

    const orderMovs = await getMovementsForOrder(order.id)
    expect(orderMovs.map((m) => m.type)).toEqual(['SALE', 'SALE_CANCELLED'])

    const refreshed = await prismaUnsafe.order.findUniqueOrThrow({
      where: { id: order.id },
    })
    expect(refreshed.status).toBe('CANCELLED')

    // Approve the return — should NOT create a RETURN movement.
    await returnService.updateStatus(order.id, ret.id, userId, boutiqueId, {
      status: 'APPROVED',
    })

    const returnMovs = await getMovementsForReturn(ret.id)
    expect(returnMovs).toHaveLength(0)
  })

  // 7 — Insufficient stock at create
  it('insufficient stock: ConflictError + 0 movements + variant unchanged', async () => {
    const movsBeforeCount = await prisma.stockMovement.count({
      where: { boutiqueId, variantId },
    })

    await expect(
      orderService.create(userId, boutiqueId, buildOrderInput(BASELINE_STOCK + 1)),
    ).rejects.toThrow(ConflictError)

    const v = await getVariant()
    expect(v.onHandQuantity).toBe(BASELINE_STOCK)
    expect(v.committedQuantity).toBe(0)

    const movsAfterCount = await prisma.stockMovement.count({
      where: { boutiqueId, variantId },
    })
    expect(movsAfterCount).toBe(movsBeforeCount)
  })

  // 8 — Idempotency: same-status retry doesn't double-decrement
  it('idempotency: re-cancelling already-cancelled order does not duplicate SALE_CANCELLED', async () => {
    const order = await orderService.create(userId, boutiqueId, buildOrderInput(1))
    await transitionOrder(order.id, 'CANCELLED')
    await transitionOrder(order.id, 'CANCELLED') // no-op via same-status guard

    const movs = await getMovementsForOrder(order.id)
    const cancellations = movs.filter((m) => m.type === 'SALE_CANCELLED')
    expect(cancellations).toHaveLength(1)

    const v = await getVariant()
    expect(v.onHandQuantity).toBe(BASELINE_STOCK)
    expect(v.committedQuantity).toBe(0)
  })

  // ─── 10-D-2: backorder + bundle ───────────────────────────────────────────

  describe('backorder + bundle (10-D-2)', () => {
    let backorderProductId: string
    let backorderVariantId: string
    let varAProductId: string
    let varAId: string
    let varBProductId: string
    let varBId: string
    let bundleProductId: string
    let bundleVariantId: string

    async function getVariantById(id: string) {
      return prismaUnsafe.productVariant.findUniqueOrThrow({
        where: { id },
        select: {
          onHandQuantity: true,
          committedQuantity: true,
          backorderedQuantity: true,
        },
      })
    }

    beforeAll(async () => {
      const { product: boProd, variants: boVars } = await createTestProduct({
        userId,
        boutiqueId,
        name: 'Backorder Product',
        variants: [{ stock: 2, backorderEnabled: true }],
      })
      backorderProductId = boProd.id
      backorderVariantId = boVars[0]!.id

      const { product: pA, variants: vA } = await createTestProduct({
        userId,
        boutiqueId,
        name: 'Component A',
        variants: [{ stock: 10 }],
      })
      varAProductId = pA.id
      varAId = vA[0]!.id

      const { product: pB, variants: vB } = await createTestProduct({
        userId,
        boutiqueId,
        name: 'Component B',
        variants: [{ stock: 5, backorderEnabled: true }],
      })
      varBProductId = pB.id
      varBId = vB[0]!.id

      const { bundleProduct, bundleVariant } = await createTestBundle({
        userId,
        boutiqueId,
        name: 'Bundle Pack',
        components: [
          { variantId: varAId, qtyPerBundle: 2 },
          { variantId: varBId, qtyPerBundle: 1 },
        ],
      })
      bundleProductId = bundleProduct.id
      bundleVariantId = bundleVariant.id
    })

    beforeEach(async () => {
      await Promise.all([
        resetVariantStock({ variantId: backorderVariantId, onHand: 2, committed: 0, backordered: 0 }),
        resetVariantStock({ variantId: varAId, onHand: 10, committed: 0, backordered: 0 }),
        resetVariantStock({ variantId: varBId, onHand: 5, committed: 0, backordered: 0 }),
      ])
    })

    // #9 Backorder create
    it('#9 backorder create: backordered_quantity=5, SALE qty=0 notes, onHand/committed unchanged', async () => {
      const order = await orderService.create(userId, boutiqueId, {
        customer: { name: 'Buyer', phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}` },
        items: [{ productId: backorderProductId, variantId: backorderVariantId, quantity: 5, unitPrice: 10000 }],
        shippingCost: 0,
        discountAmount: 0,
        adSpend: 0,
      })

      const v = await getVariantById(backorderVariantId)
      expect(v.onHandQuantity).toBe(2)
      expect(v.committedQuantity).toBe(0)
      expect(v.backorderedQuantity).toBe(5)

      const movs = await getMovementsForOrder(order.id)
      expect(movs).toHaveLength(1)
      expect(movs[0]!.type).toBe('SALE')
      expect(movs[0]!.quantityChange).toBe(0)
      expect(movs[0]!.stockBefore).toBe(2)
      expect(movs[0]!.stockAfter).toBe(2)
      expect(movs[0]!.notes).toBe('Backorder qty=5')

      const orderItem = await prismaUnsafe.orderItem.findFirstOrThrow({ where: { orderId: order.id } })
      expect(orderItem.isBackorder).toBe(true)
    })

    // #10 Backorder rejected
    it('#10 backorder rejected: ConflictError matching message, no order, no movements', async () => {
      // Use a fresh product with backorderEnabled=false and onHand=2
      const { product: rejProd, variants: rejVars } = await createTestProduct({
        userId,
        boutiqueId,
        name: 'Rejected Backorder Product',
        variants: [{ stock: 2, backorderEnabled: false }],
      })
      const rejProductId = rejProd.id
      const rejVariantId = rejVars[0]!.id

      const movsBefore = await prisma.stockMovement.count({
        where: { boutiqueId, variantId: rejVariantId },
      })

      await expect(
        orderService.create(userId, boutiqueId, {
          customer: { name: 'Buyer', phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}` },
          items: [{ productId: rejProductId, variantId: rejVariantId, quantity: 5, unitPrice: 10000 }],
          shippingCost: 0,
          discountAmount: 0,
          adSpend: 0,
        }),
      ).rejects.toThrow(/Stock insuffisant pour .+ \(disponible: 2\)/)

      const v = await getVariantById(rejVariantId)
      expect(v.onHandQuantity).toBe(2)
      expect(v.committedQuantity).toBe(0)
      expect(v.backorderedQuantity).toBe(0)

      const movsAfter = await prisma.stockMovement.count({
        where: { boutiqueId, variantId: rejVariantId },
      })
      expect(movsAfter).toBe(movsBefore)
    })

    // #11 Backorder cancel
    it('#11 backorder cancel: backordered→0, two 0-qty movements, onHand still 2', async () => {
      const order = await orderService.create(userId, boutiqueId, {
        customer: { name: 'Buyer', phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}` },
        items: [{ productId: backorderProductId, variantId: backorderVariantId, quantity: 5, unitPrice: 10000 }],
        shippingCost: 0,
        discountAmount: 0,
        adSpend: 0,
      })

      await transitionOrder(order.id, 'CANCELLED')

      const v = await getVariantById(backorderVariantId)
      expect(v.onHandQuantity).toBe(2)
      expect(v.committedQuantity).toBe(0)
      expect(v.backorderedQuantity).toBe(0)

      const movs = await getMovementsForOrder(order.id)
      expect(movs).toHaveLength(2)

      const sale = movs[0]!
      expect(sale.type).toBe('SALE')
      expect(sale.quantityChange).toBe(0)
      expect(sale.notes).toBe('Backorder qty=5')

      const cancel = movs[1]!
      expect(cancel.type).toBe('SALE_CANCELLED')
      expect(cancel.quantityChange).toBe(0)
      expect(cancel.notes).toBe('Backorder cancel qty=5')
    })

    // #12 Mixed order
    it('#12 mixed order: in-stock item normal, backorder item qty=0 SALE, same order.id', async () => {
      await resetVariantStock({ variantId: varBId, onHand: 2, committed: 0, backordered: 0 })

      const order = await orderService.create(userId, boutiqueId, {
        customer: { name: 'Buyer', phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}` },
        items: [
          { productId: varAProductId, variantId: varAId, quantity: 3, unitPrice: 10000 },
          { productId: varBProductId, variantId: varBId, quantity: 5, unitPrice: 10000 },
        ],
        shippingCost: 0,
        discountAmount: 0,
        adSpend: 0,
      })

      const vA = await getVariantById(varAId)
      expect(vA.onHandQuantity).toBe(7)
      expect(vA.committedQuantity).toBe(3)

      const vB = await getVariantById(varBId)
      expect(vB.onHandQuantity).toBe(2)
      expect(vB.committedQuantity).toBe(0)
      expect(vB.backorderedQuantity).toBe(5)

      const movs = await getMovementsForOrder(order.id)
      expect(movs).toHaveLength(2)

      const movA = movs.find((m) => m.variantId === varAId)!
      expect(movA).toBeDefined()
      expect(movA.type).toBe('SALE')
      expect(movA.quantityChange).toBe(-3)
      expect(movA.stockBefore).toBe(10)
      expect(movA.stockAfter).toBe(7)
      expect(movA.referenceId).toBe(order.id)

      const movB = movs.find((m) => m.variantId === varBId)!
      expect(movB).toBeDefined()
      expect(movB.type).toBe('SALE')
      expect(movB.quantityChange).toBe(0)
      expect(movB.stockBefore).toBe(2)
      expect(movB.stockAfter).toBe(2)
      expect(movB.notes).toBe('Backorder qty=5')
      expect(movB.referenceId).toBe(order.id)
    })

    // #13 Bundle create
    it('#13 bundle create: components decremented, 1 OrderItem on placeholder, no SALE on bundle variant', async () => {
      const order = await orderService.create(userId, boutiqueId, {
        customer: { name: 'Buyer', phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}` },
        items: [{ productId: bundleProductId, variantId: bundleVariantId, quantity: 2, unitPrice: 20000 }],
        shippingCost: 0,
        discountAmount: 0,
        adSpend: 0,
      })

      const vA = await getVariantById(varAId)
      expect(vA.onHandQuantity).toBe(6)   // 10 - 2*2
      expect(vA.committedQuantity).toBe(4)

      const vB = await getVariantById(varBId)
      expect(vB.onHandQuantity).toBe(3)   // 5 - 2*1
      expect(vB.committedQuantity).toBe(2)

      const movs = await getMovementsForOrder(order.id)
      expect(movs).toHaveLength(2)

      const movA = movs.find((m) => m.variantId === varAId)!
      expect(movA).toBeDefined()
      expect(movA.type).toBe('SALE')
      expect(movA.quantityChange).toBe(-4)
      expect(movA.stockBefore).toBe(10)
      expect(movA.stockAfter).toBe(6)
      expect(movA.notes).toBe('Bundle component for Bundle Pack')

      const movB = movs.find((m) => m.variantId === varBId)!
      expect(movB).toBeDefined()
      expect(movB.type).toBe('SALE')
      expect(movB.quantityChange).toBe(-2)
      expect(movB.stockBefore).toBe(5)
      expect(movB.stockAfter).toBe(3)
      expect(movB.notes).toBe('Bundle component for Bundle Pack')

      // No SALE referencing the bundle's placeholder variant
      const bundleMovs = await prisma.stockMovement.findMany({
        where: { boutiqueId, variantId: bundleVariantId },
      })
      expect(bundleMovs).toHaveLength(0)

      // Exactly 1 OrderItem pointing to the bundle placeholder
      const orderItems = await prismaUnsafe.orderItem.findMany({ where: { orderId: order.id } })
      expect(orderItems).toHaveLength(1)
      expect(orderItems[0]!.variantId).toBe(bundleVariantId)
      expect(orderItems[0]!.isBackorder).toBe(false)
    })

    // #14 Bundle insufficient — varB onHand=0, varA rolled back
    it('#14 bundle insufficient: ConflictError, varA rolled back, no order created', async () => {
      await resetVariantStock({ variantId: varBId, onHand: 0, committed: 0, backordered: 0 })

      const movsBeforeA = await prisma.stockMovement.count({
        where: { boutiqueId, variantId: varAId },
      })

      await expect(
        orderService.create(userId, boutiqueId, {
          customer: { name: 'Buyer', phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}` },
          items: [{ productId: bundleProductId, variantId: bundleVariantId, quantity: 2, unitPrice: 20000 }],
          shippingCost: 0,
          discountAmount: 0,
          adSpend: 0,
        }),
      ).rejects.toThrow(/Stock insuffisant pour Component B \(disponible: 0\)/)

      // varA's UPDATE was rolled back with the transaction
      const vA = await getVariantById(varAId)
      expect(vA.onHandQuantity).toBe(10)
      expect(vA.committedQuantity).toBe(0)

      // No movement row for varA from this failed order
      const movsAfterA = await prisma.stockMovement.count({
        where: { boutiqueId, variantId: varAId },
      })
      expect(movsAfterA).toBe(movsBeforeA)
    })

    // #15 Return blocked on backorder line
    it('#15 return blocked on backorder line: ConflictError, no Return row, no extra movements', async () => {
      const order = await orderService.create(userId, boutiqueId, {
        customer: { name: 'Buyer', phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}` },
        items: [{ productId: backorderProductId, variantId: backorderVariantId, quantity: 5, unitPrice: 10000 }],
        shippingCost: 0,
        discountAmount: 0,
        adSpend: 0,
      })
      await transitionOrder(order.id, 'CONFIRMED')
      await transitionOrder(order.id, 'SHIPPED')

      const orderItem = await prismaUnsafe.orderItem.findFirstOrThrow({ where: { orderId: order.id } })
      expect(orderItem.isBackorder).toBe(true)

      await expect(
        returnService.create(order.id, userId, boutiqueId, {
          orderItemId: orderItem.id,
          quantityReturned: 1,
          reason: 'DEFECTIVE',
          refundAmount: 0,
          returnShippingCost: 0,
        }),
      ).rejects.toThrow(
        'Impossible de retourner un article en backorder. Annuler la commande à la place.',
      )

      const returns = await prismaUnsafe.return.findMany({ where: { orderId: order.id } })
      expect(returns).toHaveLength(0)

      // Still only the initial SALE movement — nothing added by the failed return
      const movs = await getMovementsForOrder(order.id)
      expect(movs).toHaveLength(1)
      expect(movs[0]!.type).toBe('SALE')
    })

    // #16 Return blocked on bundle item
    it('#16 return blocked on bundle item: ConflictError, no Return row', async () => {
      const order = await orderService.create(userId, boutiqueId, {
        customer: { name: 'Buyer', phone: `+216${Math.floor(20000000 + Math.random() * 80000000)}` },
        items: [{ productId: bundleProductId, variantId: bundleVariantId, quantity: 2, unitPrice: 20000 }],
        shippingCost: 0,
        discountAmount: 0,
        adSpend: 0,
      })
      await transitionOrder(order.id, 'CONFIRMED')
      await transitionOrder(order.id, 'SHIPPED')
      await transitionOrder(order.id, 'DELIVERED')

      const orderItem = await prismaUnsafe.orderItem.findFirstOrThrow({ where: { orderId: order.id } })
      expect(orderItem.variantId).toBe(bundleVariantId)
      expect(orderItem.isBackorder).toBe(false)

      await expect(
        returnService.create(order.id, userId, boutiqueId, {
          orderItemId: orderItem.id,
          quantityReturned: 1,
          reason: 'DEFECTIVE',
          refundAmount: 0,
          returnShippingCost: 0,
        }),
      ).rejects.toThrow(
        'Impossible de retourner un article de pack. Annuler la commande à la place.',
      )

      const returns = await prismaUnsafe.return.findMany({ where: { orderId: order.id } })
      expect(returns).toHaveLength(0)
    })
  })
})
