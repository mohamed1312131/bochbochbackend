import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { assertOwnership } from '../../../utils/assert-ownership'
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../../utils/errors'
import type { PartialFulfillInput } from './partial-fulfill.schema'

// Allowed source statuses for partial fulfillment. PARTIALLY_SHIPPED is
// allowed so a re-call is idempotent (seller re-enters the screen and
// confirms again — same outcome).
const ALLOWED_FROM_STATUSES = ['CONFIRMED', 'SHIPPED', 'PARTIALLY_SHIPPED']

export interface PartialFulfillItem {
  id: string
  productId: string | null
  variantId: string | null
  productName: string
  variantAttributes: unknown
  quantity: number
  unitPrice: number
  unitCost: number
  isBackorder: boolean
  fulfillmentStatus: 'PENDING' | 'SHIPPED' | 'BACKORDERED'
  estimatedRestockDate: Date | null
}

export interface PartialFulfillResult {
  shippedItems: PartialFulfillItem[]
  backorderedItems: PartialFulfillItem[]
  order: {
    id: string
    status: 'CONFIRMED' | 'SHIPPED' | 'PARTIALLY_SHIPPED'
    orderNumber: string | null
  }
  customer: {
    id: string
    name: string
    phone: string | null
    preferredContactChannel: string
  } | null
}

export class PartialFulfillService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async partialFulfill(
    orderId: string,
    userId: string,
    boutiqueId: string,
    input: PartialFulfillInput,
  ): Promise<PartialFulfillResult> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      include: {
        items: {
          orderBy: { createdAt: 'asc' },
        },
        customer: {
          select: {
            id: true,
            name: true,
            phone: true,
            preferredContactChannel: true,
          },
        },
      },
    })
    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    if (!ALLOWED_FROM_STATUSES.includes(order.status)) {
      throw new BadRequestError(
        'Expédition partielle impossible — la commande doit être confirmée ou expédiée.',
      )
    }

    // Bucket items by isBackorder flag (locked-in v1 simplification —
    // see tracker). No stock changes; this is record-keeping only.
    const shippedItems = order.items.filter((i) => !i.isBackorder)
    const backorderedItems = order.items.filter((i) => i.isBackorder)

    // WAIT branch is a pure read with the bucketed preview — no DB
    // writes, no advisory lock, no status change.
    if (input.action === 'WAIT') {
      return {
        shippedItems: shippedItems.map((i) => this.formatItem(i)),
        backorderedItems: backorderedItems.map((i) => this.formatItem(i)),
        order: {
          id: order.id,
          status: order.status as PartialFulfillResult['order']['status'],
          orderNumber: order.orderNumber,
        },
        customer: order.customer
          ? {
              id: order.customer.id,
              name: order.customer.name,
              phone: order.customer.phone,
              preferredContactChannel: order.customer.preferredContactChannel,
            }
          : null,
      }
    }

    // SHIP_NOW branch.
    const restockDate = input.estimatedRestockDate
      ? new Date(`${input.estimatedRestockDate}T00:00:00.000Z`)
      : null

    const txResult = await this.prisma.$transaction(async (tx) => {
      // Serialize concurrent partial-fulfill calls on the same order.
      // Same pattern as F4 (issues) and F6 (RTO).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`partial-fulfill:${orderId}`}))`

      // Re-check status under the lock to catch races.
      const fresh = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { status: true },
      })
      if (!ALLOWED_FROM_STATUSES.includes(fresh.status)) {
        throw new ConflictError(
          'Le statut de la commande a changé. Rafraîchir et réessayer.',
        )
      }

      // Per-bucket updateMany — far cheaper than per-item update calls.
      if (shippedItems.length > 0) {
        await tx.orderItem.updateMany({
          where: {
            orderId,
            id: { in: shippedItems.map((i) => i.id) },
          },
          data: {
            fulfillmentStatus: 'SHIPPED',
            estimatedRestockDate: null,
          },
        })
      }
      if (backorderedItems.length > 0) {
        await tx.orderItem.updateMany({
          where: {
            orderId,
            id: { in: backorderedItems.map((i) => i.id) },
          },
          data: {
            fulfillmentStatus: 'BACKORDERED',
            estimatedRestockDate: restockDate,
          },
        })
      }

      // Atomic CAS on order status — only flips if still in one of the
      // allowed source states. Idempotent re-call from PARTIALLY_SHIPPED
      // is fine; the row already has the target status and updatedAt
      // bumps anyway.
      const orderUpdate = await tx.order.updateMany({
        where: {
          id: orderId,
          boutiqueId,
          deletedAt: null,
          status: { in: ALLOWED_FROM_STATUSES },
        },
        data: { status: 'PARTIALLY_SHIPPED', updatedAt: new Date() },
      })
      if (orderUpdate.count === 0) {
        throw new ConflictError(
          'Le statut de la commande a changé pendant la mise à jour.',
        )
      }

      // Refetch items so the response reflects the freshly-stamped
      // fulfillmentStatus + estimatedRestockDate.
      const refreshed = await tx.orderItem.findMany({
        where: { orderId },
        orderBy: { createdAt: 'asc' },
      })
      return refreshed
    })

    const refreshedShipped = txResult.filter((i) => !i.isBackorder)
    const refreshedBackorder = txResult.filter((i) => i.isBackorder)

    return {
      shippedItems: refreshedShipped.map((i) => this.formatItem(i)),
      backorderedItems: refreshedBackorder.map((i) => this.formatItem(i)),
      order: {
        id: order.id,
        status: 'PARTIALLY_SHIPPED',
        orderNumber: order.orderNumber,
      },
      customer: order.customer
        ? {
            id: order.customer.id,
            name: order.customer.name,
            phone: order.customer.phone,
            preferredContactChannel: order.customer.preferredContactChannel,
          }
        : null,
    }
  }

  private formatItem(item: {
    id: string
    productId: string | null
    variantId: string | null
    productName: string
    variantAttributes: unknown
    quantity: number
    unitPrice: number
    unitCost: number
    isBackorder: boolean
    fulfillmentStatus: string
    estimatedRestockDate: Date | null
  }): PartialFulfillItem {
    return {
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantAttributes: item.variantAttributes,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      unitCost: item.unitCost,
      isBackorder: item.isBackorder,
      fulfillmentStatus:
        item.fulfillmentStatus as PartialFulfillItem['fulfillmentStatus'],
      estimatedRestockDate: item.estimatedRestockDate,
    }
  }
}
