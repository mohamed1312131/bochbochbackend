import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { assertOwnership } from '../../utils/assert-ownership'
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors'
import { normalizeTunisianPhone } from '../../utils/phone'
import {
  ALLOWED_TRANSITIONS,
  type OrderStatus,
} from './orders.types'
import type { CreateOrderInput, ListOrdersQuery } from './orders.schema'

export class OrderService {
  constructor(private prisma: ExtendedPrismaClient) {}

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private decodeCursor(cursor: string): Date {
    return new Date(Buffer.from(cursor, 'base64').toString('utf-8'))
  }

  private encodeCursor(date: Date): string {
    return Buffer.from(date.toISOString()).toString('base64')
  }

  private computeOrderProfit(order: {
    totalRevenue: number
    discountAmount: number
    totalCost: number
    shippingCost: number
    adSpend: number
  }): number {
    const netRevenue = order.totalRevenue - order.discountAmount
    return netRevenue - order.totalCost - order.shippingCost - order.adSpend
  }

  private computeRealProfit(
    orderProfit: number,
    returns: Array<{ status: string; refundAmount: number; returnShippingCost: number }>
  ): number {
    const approvedReturns = returns.filter(r => r.status === 'APPROVED')
    const totalRefund = approvedReturns.reduce((sum, r) => sum + r.refundAmount, 0)
    const totalReturnShipping = approvedReturns.reduce(
      (sum, r) => sum + r.returnShippingCost, 0
    )
    return orderProfit - totalRefund - totalReturnShipping
  }

  private formatOrderItem(item: any) {
    return {
      id: item.id,
      productName: item.productName,
      variantAttributes: item.variantAttributes,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      unitCost: item.unitCost,
      subtotal: item.unitPrice * item.quantity,
      returnedQuantity: item.returnedQuantity,
      primaryImageUrl: item.product?.images?.[0]?.url ?? null,
    }
  }

  private formatFullOrder(order: any) {
    const grossRevenue = order.totalRevenue
    const netRevenue = grossRevenue - order.discountAmount
    const orderProfit = this.computeOrderProfit(order)
    const realProfit = this.computeRealProfit(orderProfit, order.returns ?? [])

    return {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      source: order.source,
      customer: order.customer
        ? {
            id: order.customer.id,
            name: order.customer.name,
            phone: order.customer.phone,
            address: order.customer.address,
            city: order.customer.city,
            governorate: order.customer.governorate,
          }
        : null,
      items: (order.items ?? []).map((item: any) => this.formatOrderItem(item)),
      grossRevenue,
      discountAmount: order.discountAmount,
      netRevenue,
      totalCost: order.totalCost,
      shippingCost: order.shippingCost,
      adSpend: order.adSpend,
      orderProfit,
      realProfit,
      adCampaignId: order.adCampaignId,
      adCampaign: order.adCampaign
        ? {
            id: order.adCampaign.id,
            name: order.adCampaign.name,
            platform: order.adCampaign.platform,
          }
        : null,
      returns: order.returns ?? [],
      notes: order.notes,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    }
  }

  // ─── List ──────────────────────────────────────────────────────────────────

  async list(userId: string, boutiqueId: string, query: ListOrdersQuery) {
    const { cursor, limit, status, from, to } = query

    const where: any = { userId, boutiqueId, deletedAt: null }

    if (status) where.status = status
    if (from || to) {
      where.createdAt = {}
      if (from) where.createdAt.gte = new Date(from)
      if (to) where.createdAt.lte = new Date(to)
    }
    if (cursor) {
      where.createdAt = { ...where.createdAt, lt: this.decodeCursor(cursor) }
    }

    const orders = await this.prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      select: {
        id: true,
        orderNumber: true,
        status: true,
        totalRevenue: true,
        totalCost: true,
        shippingCost: true,
        discountAmount: true,
        adSpend: true,
        createdAt: true,
        customer: {
          select: { name: true, phone: true },
        },
        _count: { select: { items: true } },
      },
    })

    const hasMore = orders.length > limit
    const page = hasMore ? orders.slice(0, limit) : orders

    const data = page.map(o => ({
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      customerName: o.customer?.name ?? null,
      customerPhone: o.customer?.phone ?? null,
      itemCount: o._count.items,
      grossRevenue: o.totalRevenue,
      discountAmount: o.discountAmount,
      netRevenue: o.totalRevenue - o.discountAmount,
      shippingCost: o.shippingCost,
      adSpend: o.adSpend,
      orderProfit: this.computeOrderProfit({
        totalRevenue: o.totalRevenue,
        discountAmount: o.discountAmount,
        totalCost: o.totalCost,
        shippingCost: o.shippingCost,
        adSpend: o.adSpend,
      }),
      createdAt: o.createdAt,
    }))

    const nextCursor = hasMore
      ? this.encodeCursor(page[page.length - 1].createdAt)
      : null

    return { data, nextCursor, hasMore }
  }

  // ─── Get by ID ─────────────────────────────────────────────────────────────

  async getById(orderId: string, userId: string, boutiqueId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      include: {
        customer: true,
        items: {
        orderBy: { createdAt: 'asc' },
        include: {
          product: {
            include: {
              images: {
                where: { isPrimary: true },
                take: 1,
                select: { url: true },
              },
            },
          },
        },
      },
        returns: { orderBy: { createdAt: 'desc' } },
        adCampaign: {
          select: { id: true, name: true, platform: true },
        },
      },
    })

    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    return this.formatFullOrder(order)
  }

  // ─── Create ────────────────────────────────────────────────────────────────

  async create(userId: string, boutiqueId: string, input: CreateOrderInput) {
    // 1. Normalize phone
    const normalizedPhone = normalizeTunisianPhone(input.customer.phone)

    // 2. Validate governorate if provided
    // Already validated by Zod schema — no extra check needed

    // 3. Validate ALL product + variant ownership in one query
    const productIds = [...new Set(input.items.map(i => i.productId))]
    const validProducts = await this.prisma.product.findMany({
      where: { id: { in: productIds }, userId, boutiqueId, deletedAt: null },
      select: { id: true },
    })

    if (validProducts.length !== productIds.length) {
      throw new NotFoundError('Product not found.')
    }

    // 4. Fetch unit costs server-side for each variant
    const variantIds = input.items.map(i => i.variantId)
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds }, deletedAt: null },
      include: {
        product: { select: { baseCostPrice: true, name: true } },
        variantAttributeValues: {
          include: {
            attributeDefinition: { select: { name: true } },
          },
        },
      },
    })

    // Map variantId → variant data
    const variantMap = new Map(variants.map(v => [v.id, v]))

    // Validate all variants found
    for (const item of input.items) {
      if (!variantMap.has(item.variantId)) {
        throw new NotFoundError('Product not found.')
      }
    }

    // 5. Calculate totals
    let totalRevenue = 0
    let totalCost = 0

    for (const item of input.items) {
      const variant = variantMap.get(item.variantId)!
      const unitCost = variant.costPrice ?? variant.product.baseCostPrice
      totalRevenue += item.unitPrice * item.quantity
      totalCost += unitCost * item.quantity
    }

    // 6. Execute in transaction
    const order = await this.prisma.$transaction(async tx => {
      // Find or create customer by normalized phone within this boutique
      let customer = await tx.customer.findFirst({
        where: { userId, boutiqueId, phone: normalizedPhone, deletedAt: null },
      })

      if (customer) {
        // Update customer info with latest data
        customer = await tx.customer.update({
          where: { id: customer.id },
          data: {
            name: input.customer.name,
            address: input.customer.address ?? null,
            city: input.customer.city ?? null,
            governorate: input.customer.governorate ?? null,
          },
        })
      } else {
        customer = await tx.customer.create({
          data: {
            userId,
            boutiqueId,
            name: input.customer.name,
            phone: normalizedPhone,
            address: input.customer.address ?? null,
            city: input.customer.city ?? null,
            governorate: input.customer.governorate ?? null,
          },
        })
      }

      // Generate order number
      const seqResult = await tx.$queryRaw<[{ nextval: bigint }]>`
        SELECT nextval('order_sequence')
      `
      const seq = Number(seqResult[0].nextval)
      const year = new Date().getFullYear()
      const orderNumber = `CMD-${year}-${seq.toString().padStart(4, '0')}`

      // Create order
      const newOrder = await tx.order.create({
        data: {
          userId,
          boutiqueId,
          customerId: customer.id,
          orderNumber,
          status: 'PENDING',
          totalRevenue,
          totalCost,
          shippingCost: input.shippingCost,
          discountAmount: input.discountAmount,
          adSpend: input.adSpend,
          adCampaignId: input.adCampaignId ?? null,
          notes: input.notes ?? null,
        },
      })

      // Create items + atomic stock decrement
      for (const item of input.items) {
        const variant = variantMap.get(item.variantId)!
        const unitCost = variant.costPrice ?? variant.product.baseCostPrice

        // Build variant attributes snapshot
        const variantAttributes: Record<string, string> = {}
        for (const av of variant.variantAttributeValues) {
          variantAttributes[av.attributeDefinition.name] = av.value
        }

        // Atomic stock decrement — rollback entire tx if insufficient
        const stockResult = await tx.$queryRaw<{ id: string }[]>`
          UPDATE product_variants
          SET stock_quantity = stock_quantity - ${item.quantity}
          WHERE id = ${item.variantId}::uuid
            AND stock_quantity >= ${item.quantity}
            AND deleted_at IS NULL
          RETURNING id
        `

        if (stockResult.length === 0) {
          throw new BadRequestError(
            `Insufficient stock for ${variant.product.name}. Please check available stock.`
          )
        }

        // Create order item (snapshot)
        await tx.orderItem.create({
          data: {
            orderId: newOrder.id,
            productId: item.productId,
            variantId: item.variantId,
            productName: variant.product.name,
            variantAttributes,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            unitCost,
          },
        })
      }

      return newOrder.id
    })

    // Return full formatted order
    return this.getById(order, userId, boutiqueId)
  }

  // ─── Update status ─────────────────────────────────────────────────────────

  async updateStatus(orderId: string, userId: string, boutiqueId: string, newStatus: OrderStatus) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      include: {
        items: {
          select: { id: true, variantId: true, quantity: true, returnedQuantity: true },
        },
      },
    })

    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    const currentStatus = order.status as OrderStatus

    // Idempotent — same status returns current order
    if (currentStatus === newStatus) {
      return this.getById(orderId, userId, boutiqueId)
    }

    // Validate transition
    const allowed = ALLOWED_TRANSITIONS[currentStatus]
    if (!allowed.includes(newStatus)) {
      throw new BadRequestError(
        `Cannot transition order from ${currentStatus} to ${newStatus}.`
      )
    }

    if (newStatus === 'CANCELLED') {
      // Restore stock + update status in one transaction
      await this.prisma.$transaction(async tx => {
        for (const item of order.items) {
          const restoreQty = item.quantity - item.returnedQuantity
          if (restoreQty > 0 && item.variantId) {
            await tx.productVariant.update({
              where: { id: item.variantId },
              data: { stockQuantity: { increment: restoreQty } },
            })
          }
        }

        // Concurrent update protection — WHERE status = currentStatus
        const result = await tx.$queryRaw<{ id: string }[]>`
          UPDATE orders
          SET status = ${newStatus}, updated_at = NOW()
          WHERE id = ${orderId}::uuid
            AND user_id = ${userId}::uuid
            AND boutique_id = ${boutiqueId}::uuid
            AND status = ${currentStatus}
          RETURNING id
        `

        if (result.length === 0) {
          throw new ConflictError(
            'Order status was updated by another request.'
          )
        }
      })
    } else {
      // Non-cancel transitions — just update with concurrent protection
      const result = await this.prisma.$queryRaw<{ id: string }[]>`
        UPDATE orders
        SET status = ${newStatus}, updated_at = NOW()
        WHERE id = ${orderId}::uuid
          AND user_id = ${userId}::uuid
          AND boutique_id = ${boutiqueId}::uuid
          AND status = ${currentStatus}
        RETURNING id
      `

      if (result.length === 0) {
        throw new ConflictError(
          'Order status was updated by another request.'
        )
      }
    }

    return this.getById(orderId, userId, boutiqueId)
  }
}