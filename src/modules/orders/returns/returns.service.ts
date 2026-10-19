import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { assertOwnership } from '../../../utils/assert-ownership'
import { BadRequestError, ConflictError, NotFoundError } from '../../../utils/errors'
import { OrderService } from '../orders.service'
import type { CreateReturnInput, UpdateReturnStatusInput } from './returns.schema'

export class ReturnService {
  constructor(
    private prisma: ExtendedPrismaClient,
    private orders: OrderService,
  ) {}

  async list(orderId: string, userId: string, boutiqueId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
    })

    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    return this.prisma.return.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
    })
  }

  async create(orderId: string, userId: string, boutiqueId: string, input: CreateReturnInput) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      include: { items: true },
    })

    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    // Returns only allowed on SHIPPED or DELIVERED
    if (!['SHIPPED', 'DELIVERED'].includes(order.status)) {
      throw new BadRequestError(
        'Returns only allowed on shipped or delivered orders.'
      )
    }

    // Validate orderItem belongs to this order (ownership chain)
    const orderItem = order.items.find(item => item.id === input.orderItemId)
    if (!orderItem) throw new NotFoundError('Order item not found.')

    // Validate return quantity
    const availableToReturn = orderItem.quantity - orderItem.returnedQuantity
    if (input.quantityReturned > availableToReturn) {
      throw new BadRequestError(
        `Cannot return more than ${availableToReturn} items for this order item.`
      )
    }

    // Validate refund amount
    const maxRefund = orderItem.unitPrice * input.quantityReturned
    if (input.refundAmount > maxRefund) {
      throw new BadRequestError(
        `Refund amount cannot exceed ${maxRefund} millimes.`
      )
    }

    // Block returns on backorder lines (chunk 10-D-2 Decision 10).
    // Backorder lines never moved on_hand — there is no physical
    // unit to restore. The seller's correct path is to cancel the
    // order, which decrements backordered_quantity via the
    // SALE_CANCELLED branch.
    if (orderItem.isBackorder) {
      throw new ConflictError(
        "Impossible de retourner un article en backorder. Annuler la commande à la place.",
      )
    }

    // Block returns on bundle items (chunk 10-D-2 Decision 6
    // extension). A return on a bundle would need to fan out
    // restoration across component variants — non-trivial and
    // deferred to v1.x. The SHIPPED-source auto-cancel path below
    // already handles bundle cancellation correctly via
    // OrderService.updateStatus, so there is no functionality gap
    // for that flow; this guard only blocks the standalone
    // return-on-bundle case (DELIVERED bundles, or partial returns
    // on SHIPPED bundles).
    if (orderItem.productId) {
      const product = await this.prisma.product.findFirst({
        where: { id: orderItem.productId, boutiqueId },
        select: { isBundle: true },
      })
      if (product?.isBundle) {
        throw new ConflictError(
          "Impossible de retourner un article de pack. Annuler la commande à la place.",
        )
      }
    }

    // Serialize concurrent return creates against the same order item.
    // The advisory lock + re-check inside the tx prevents two double-tap
    // requests from both passing the availableToReturn validation and
    // creating duplicate rows that together exceed the item quantity.
    // See AUDIT_CONCURRENCY.md R2.
    const returnRecord = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`return:${input.orderItemId}`}))`

      const fresh = await tx.orderItem.findFirst({
        where: { id: input.orderItemId },
        select: { quantity: true, returnedQuantity: true },
      })
      if (!fresh) throw new NotFoundError('Order item not found.')

      const pendingAggregate = await tx.return.aggregate({
        where: { orderItemId: input.orderItemId, status: 'PENDING' },
        _sum: { quantityReturned: true },
      })
      const pending = pendingAggregate._sum.quantityReturned ?? 0

      const trulyAvailable = fresh.quantity - fresh.returnedQuantity - pending
      if (input.quantityReturned > trulyAvailable) {
        throw new BadRequestError(
          `Cannot return more than ${trulyAvailable} items for this order item.`,
        )
      }

      return tx.return.create({
        data: {
          orderId,
          orderItemId: input.orderItemId,
          quantityReturned: input.quantityReturned,
          reason: input.reason,
          refundAmount: input.refundAmount,
          returnShippingCost: input.returnShippingCost,
          notes: input.notes ?? null,
          status: 'PENDING',
        },
      })
    })

    // SHIPPED → auto-cancel via canonical path. Outside the tx so the
    // return row is visible if updateStatus throws.
    if (order.status === 'SHIPPED') {
      await this.orders.updateStatus(orderId, userId, boutiqueId, 'CANCELLED')
    }

    return returnRecord
  }

  async updateStatus(
    orderId: string,
    returnId: string,
    userId: string,
    boutiqueId: string,
    input: UpdateReturnStatusInput
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
    })

    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    const returnRecord = await this.prisma.return.findFirst({
      where: { id: returnId, orderId },
    })

    if (!returnRecord) throw new NotFoundError('Return not found.')

    if (returnRecord.status !== 'PENDING') {
      throw new BadRequestError(
        `Return is already ${returnRecord.status.toLowerCase()}.`
      )
    }

    if (input.status === 'APPROVED') {
      await this.prisma.$transaction(async tx => {
        // Atomic PENDING→APPROVED guard. Only one concurrent caller wins.
        // Losers get count=0 → ConflictError, no double-increment.
        const claimed = await tx.return.updateMany({
          where: { id: returnId, status: 'PENDING' },
          data: { status: 'APPROVED', approvedAt: new Date() },
        })
        if (claimed.count === 0) {
          throw new ConflictError('Retour déjà traité.')
        }

        // If the order is already CANCELLED, the SHIPPED-return auto-cancel
        // restored stock and wrote SALE_CANCELLED. Skip stock work here —
        // returnedQuantity bump is the only side effect needed.
        if (order.status !== 'CANCELLED') {
          const orderItem = await tx.orderItem.findFirst({
            where: { id: returnRecord.orderItemId },
            select: {
              productId: true,
              variantId: true,
              variant: { select: { currentAvgCostMillimes: true } },
            },
          })

          if (orderItem?.variantId && orderItem.productId) {
            const stockResult = await tx.$queryRaw<
              { on_hand_quantity: number }[]
            >`
              UPDATE product_variants
              SET on_hand_quantity = on_hand_quantity + ${returnRecord.quantityReturned},
                  stock_quantity   = stock_quantity + ${returnRecord.quantityReturned},
                  updated_at       = NOW()
              WHERE id = ${orderItem.variantId}::uuid
                AND boutique_id = ${boutiqueId}::uuid
              RETURNING on_hand_quantity
            `

            if (stockResult.length === 0) {
              throw new NotFoundError('Variant not found.')
            }

            const stockAfter = Number(stockResult[0]!.on_hand_quantity)
            const stockBefore = stockAfter - returnRecord.quantityReturned

            await tx.stockMovement.create({
              data: {
                boutiqueId,
                productId: orderItem.productId,
                variantId: orderItem.variantId,
                type: 'RETURN',
                quantityChange: returnRecord.quantityReturned,
                stockBefore,
                stockAfter,
                referenceType: 'RETURN',
                referenceId: returnId,
                costPerUnitMillimes:
                  orderItem.variant?.currentAvgCostMillimes ?? null,
                notes: returnRecord.reason,
                idempotencyKey: null,
                createdByUserId: userId,
              },
            })
          }
        }

        await tx.orderItem.update({
          where: { id: returnRecord.orderItemId },
          data: { returnedQuantity: { increment: returnRecord.quantityReturned } },
        })
      })
    } else {
      // REJECTED — atomic PENDING→REJECTED guard. No stock change.
      const claimed = await this.prisma.return.updateMany({
        where: { id: returnId, status: 'PENDING' },
        data: { status: 'REJECTED' },
      })
      if (claimed.count === 0) {
        throw new ConflictError('Retour déjà traité.')
      }
    }

    return this.prisma.return.findFirst({ where: { id: returnId } })
  }
}