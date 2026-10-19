import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { assertOwnership } from '../../../utils/assert-ownership'
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../../utils/errors'
import { COD_AUTO_DISABLE_THRESHOLD } from '../../customers/customers.types'
import type { MarkRtoInput } from './rto.schema'

// IN_TRANSIT can be re-marked (idempotent reason update). The
// in-flight target status determines what's allowed BEFORE.
const ALLOWED_FROM_FOR_IN_TRANSIT = ['SHIPPED', 'RTO_IN_TRANSIT']
const ALLOWED_FROM_FOR_RECEIVED = ['RTO_IN_TRANSIT']

export interface RtoStockRestoreLine {
  variantId: string
  productName: string
  quantityRestored: number
  newOnHand: number
}

export interface MarkRtoResult {
  order: {
    id: string
    status: 'RTO_IN_TRANSIT' | 'RTO_RECEIVED'
    orderNumber: string | null
    rtoReason: string
    rtoReceivedAt: Date | null
  }
  // Empty array unless this was the RECEIVED branch.
  stockRestored: RtoStockRestoreLine[]
  // Null if the order has no customer (rare — manual orders without
  // a phone won't have a Customer row). Otherwise reflects post-RTO
  // counts so the client can render the badge without re-fetching.
  customer: {
    id: string
    codRefusalCount: number
    codEnabled: boolean
    autoDisabledNow: boolean
  } | null
}

export class RtoService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async markRto(
    orderId: string,
    userId: string,
    boutiqueId: string,
    input: MarkRtoInput,
  ): Promise<MarkRtoResult> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      include: {
        items: {
          select: {
            id: true,
            productId: true,
            productName: true,
            variantId: true,
            quantity: true,
            returnedQuantity: true,
            isBackorder: true,
            variant: {
              select: { currentAvgCostMillimes: true },
            },
          },
        },
      },
    })
    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    if (input.status === 'RTO_IN_TRANSIT') {
      return this.markInTransit(order, userId, boutiqueId, input)
    }
    return this.markReceived(order, userId, boutiqueId, input)
  }

  // SHIPPED → RTO_IN_TRANSIT (or idempotent re-mark from
  // RTO_IN_TRANSIT to update the reason). Status-only update + new
  // reason. No stock movement. No COD effect.
  private async markInTransit(
    order: { id: string; status: string; orderNumber: string | null },
    _userId: string,
    boutiqueId: string,
    input: MarkRtoInput,
  ): Promise<MarkRtoResult> {
    if (!ALLOWED_FROM_FOR_IN_TRANSIT.includes(order.status)) {
      throw new BadRequestError(
        'RTO impossible — la commande doit être expédiée.',
      )
    }

    const updated = await this.prisma.order.updateMany({
      where: {
        id: order.id,
        boutiqueId,
        deletedAt: null,
        status: { in: ALLOWED_FROM_FOR_IN_TRANSIT },
      },
      data: {
        status: 'RTO_IN_TRANSIT',
        rtoReason: input.reason,
        updatedAt: new Date(),
      },
    })
    if (updated.count === 0) {
      throw new ConflictError(
        'Le statut de la commande a changé. Rafraîchir et réessayer.',
      )
    }

    return {
      order: {
        id: order.id,
        status: 'RTO_IN_TRANSIT',
        orderNumber: order.orderNumber,
        rtoReason: input.reason,
        rtoReceivedAt: null,
      },
      stockRestored: [],
      customer: null,
    }
  }

  // RTO_IN_TRANSIT → RTO_RECEIVED. Atomic block:
  //   1) Lock the order against concurrent RTO_RECEIVED requests.
  //   2) Restore stock for standard items (skip backorder + bundle).
  //   3) Increment customer.codRefusalCount + auto-disable at threshold.
  //   4) CAS-update order status + rtoReceivedAt.
  // Bundle/backorder skip rationale matches Feature 4 (issues).
  private async markReceived(
    order: {
      id: string
      status: string
      orderNumber: string | null
      customerId: string | null
      items: Array<{
        id: string
        productId: string | null
        productName: string
        variantId: string | null
        quantity: number
        returnedQuantity: number
        isBackorder: boolean
        variant: { currentAvgCostMillimes: number | null } | null
      }>
    },
    userId: string,
    boutiqueId: string,
    input: MarkRtoInput,
  ): Promise<MarkRtoResult> {
    if (!ALLOWED_FROM_FOR_RECEIVED.includes(order.status)) {
      throw new BadRequestError(
        'Impossible de confirmer la réception RTO — la commande n\'est pas en transit RTO.',
      )
    }

    // Pre-fetch product.isBundle so the loop inside the tx doesn't N+1.
    const productIds = [
      ...new Set(
        order.items
          .map((i) => i.productId)
          .filter((id): id is string => id !== null),
      ),
    ]
    const productInfo = productIds.length
      ? await this.prisma.product.findMany({
          where: { id: { in: productIds }, boutiqueId },
          select: { id: true, isBundle: true, name: true },
        })
      : []
    const productInfoMap = new Map(productInfo.map((p) => [p.id, p]))

    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent RTO_RECEIVED on the same order.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rto:${order.id}`}))`

      // Re-check status under the lock — another POST could have
      // raced us to RECEIVED.
      const fresh = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true },
      })
      if (fresh.status !== 'RTO_IN_TRANSIT') {
        throw new ConflictError(
          'La commande est déjà en RTO_RECEIVED ou a changé d\'état.',
        )
      }

      const stockRestored: RtoStockRestoreLine[] = []

      for (const item of order.items) {
        if (!item.variantId || !item.productId) continue
        const product = productInfoMap.get(item.productId)
        if (product?.isBundle) continue
        if (item.isBackorder) continue

        const restoreQty = item.quantity - item.returnedQuantity
        if (restoreQty <= 0) continue

        // Mirror CANCELLED handler: bump on_hand + clear committed.
        // committed_quantity should be > 0 because the order's path
        // here is SHIPPED → RTO_IN_TRANSIT → RTO_RECEIVED (commit
        // never cleared). The CAS guards against an unexpected
        // committed = 0 state.
        const stockResult = await tx.$queryRaw<
          { on_hand_quantity: number; committed_quantity: number }[]
        >`
          UPDATE product_variants
          SET on_hand_quantity   = on_hand_quantity + ${restoreQty},
              committed_quantity = committed_quantity - ${restoreQty},
              stock_quantity     = stock_quantity + ${restoreQty},
              updated_at         = NOW()
          WHERE id = ${item.variantId}::uuid
            AND boutique_id = ${boutiqueId}::uuid
            AND committed_quantity >= ${restoreQty}
          RETURNING on_hand_quantity, committed_quantity
        `
        if (stockResult.length === 0) {
          throw new ConflictError(
            `État du stock incohérent pour ${item.productName}.`,
          )
        }

        const newOnHand = Number(stockResult[0]!.on_hand_quantity)
        const stockBefore = newOnHand - restoreQty

        await tx.stockMovement.create({
          data: {
            boutiqueId,
            productId: item.productId,
            variantId: item.variantId,
            type: 'RTO_RESTORE',
            quantityChange: restoreQty,
            stockBefore,
            stockAfter: newOnHand,
            referenceType: 'ORDER',
            referenceId: order.id,
            costPerUnitMillimes:
              item.variant?.currentAvgCostMillimes ?? null,
            notes: `RTO ${input.reason}`,
            // Per-item idempotency key. (variantId, key) is unique;
            // a retry after partial commit cannot double-restore.
            idempotencyKey: `rto-restore:${item.id}`,
            createdByUserId: userId,
          },
        })

        stockRestored.push({
          variantId: item.variantId,
          productName: item.productName,
          quantityRestored: restoreQty,
          newOnHand,
        })
      }

      // COD refusal increment + auto-disable.
      let customerResult: MarkRtoResult['customer'] = null
      if (order.customerId) {
        const updatedCustomer = await tx.customer.update({
          where: { id: order.customerId },
          data: { codRefusalCount: { increment: 1 } },
          select: {
            id: true,
            codRefusalCount: true,
            codEnabled: true,
          },
        })

        const shouldAutoDisable =
          updatedCustomer.codRefusalCount >= COD_AUTO_DISABLE_THRESHOLD &&
          updatedCustomer.codEnabled
        if (shouldAutoDisable) {
          await tx.customer.update({
            where: { id: order.customerId },
            data: { codEnabled: false },
          })
        }

        customerResult = {
          id: updatedCustomer.id,
          codRefusalCount: updatedCustomer.codRefusalCount,
          codEnabled: shouldAutoDisable ? false : updatedCustomer.codEnabled,
          autoDisabledNow: shouldAutoDisable,
        }
      }

      // Atomic CAS on order status.
      const now = new Date()
      const orderUpdate = await tx.order.updateMany({
        where: {
          id: order.id,
          boutiqueId,
          deletedAt: null,
          status: 'RTO_IN_TRANSIT',
        },
        data: {
          status: 'RTO_RECEIVED',
          rtoReason: input.reason,
          rtoReceivedAt: now,
          updatedAt: now,
        },
      })
      if (orderUpdate.count === 0) {
        throw new ConflictError(
          'Le statut de la commande a changé pendant la confirmation.',
        )
      }

      return {
        order: {
          id: order.id,
          status: 'RTO_RECEIVED' as const,
          orderNumber: order.orderNumber,
          rtoReason: input.reason,
          rtoReceivedAt: now,
        },
        stockRestored,
        customer: customerResult,
      }
    })
  }
}
