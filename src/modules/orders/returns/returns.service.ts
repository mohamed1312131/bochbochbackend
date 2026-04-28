import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { assertOwnership } from '../../../utils/assert-ownership'
import { BadRequestError, NotFoundError } from '../../../utils/errors'
import type { CreateReturnInput, UpdateReturnStatusInput } from './returns.schema'

export class ReturnService {
  constructor(private prisma: ExtendedPrismaClient) {}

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

    const returnRecord = await this.prisma.return.create({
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

    // If order was SHIPPED → auto-cancel + restore stock
    if (order.status === 'SHIPPED') {
      await this.prisma.$transaction(async tx => {
        // Restore stock for all items (minus already returned)
        for (const item of order.items) {
          const restoreQty = item.quantity - item.returnedQuantity
          if (restoreQty > 0 && item.variantId) {
            await tx.productVariant.update({
              where: { id: item.variantId },
              data: { stockQuantity: { increment: restoreQty } },
            })
          }
        }

        // Cancel order
        await tx.order.update({
          where: { id: orderId },
          data: { status: 'CANCELLED' },
        })
      })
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
        // Only restore stock if order is NOT cancelled
        // SHIPPED orders auto-cancel + restore all stock on return creation
        // so approving the return should NOT restore stock again
        if (order.status !== 'CANCELLED') {
          const orderItem = await tx.orderItem.findFirst({
            where: { id: returnRecord.orderItemId },
          })

          if (orderItem?.variantId) {
            await tx.productVariant.update({
              where: { id: orderItem.variantId },
              data: { stockQuantity: { increment: returnRecord.quantityReturned } },
            })
          }
        }

        // Always update returned quantity and approve
        await tx.orderItem.update({
          where: { id: returnRecord.orderItemId },
          data: { returnedQuantity: { increment: returnRecord.quantityReturned } },
        })

        await tx.return.update({
          where: { id: returnId },
          data: { status: 'APPROVED', approvedAt: new Date() },
        })
      })
    } else {
      // REJECTED — no stock change
      await this.prisma.return.update({
        where: { id: returnId },
        data: { status: 'REJECTED' },
      })
    }

    return this.prisma.return.findFirst({ where: { id: returnId } })
  }
}