import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { assertOwnership } from '../../../utils/assert-ownership'
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../../utils/errors'
import type { CreateExchangeInput } from './exchanges.schema'

// Statuses an order can be in when an exchange is created. Includes
// EXCHANGE_IN_PROGRESS so a second/third exchange can be added to an
// order already in this state (multi-item or staged swaps).
const ALLOWED_FROM_STATUSES = ['SHIPPED', 'DELIVERED', 'EXCHANGE_IN_PROGRESS']

export class ExchangeService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async list(orderId: string, userId: string, boutiqueId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      select: { id: true, userId: true },
    })
    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    return this.prisma.orderExchange.findMany({
      where: { orderId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    })
  }

  async create(
    orderId: string,
    userId: string,
    boutiqueId: string,
    input: CreateExchangeInput,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      include: {
        items: {
          select: {
            id: true,
            variantId: true,
            productId: true,
            quantity: true,
          },
        },
      },
    })
    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    if (!ALLOWED_FROM_STATUSES.includes(order.status)) {
      throw new BadRequestError(
        'Échange impossible — la commande doit être expédiée ou livrée.',
      )
    }

    // IDOR check: originalVariantId must be a variant on this order.
    if (input.originalVariantId) {
      const inOrder = order.items.some(
        (i) => i.variantId === input.originalVariantId,
      )
      if (!inOrder) {
        throw new BadRequestError(
          "L'article original ne fait pas partie de cette commande.",
        )
      }
    }

    // IDOR check: new variant must belong to this boutique AND to the
    // specified product. The compound where-clause is the tenant guard;
    // findFirst returning null catches any cross-tenant or mismatched
    // variant/product attempt.
    const newVariant = await this.prisma.productVariant.findFirst({
      where: {
        id: input.newVariantId,
        boutiqueId,
        deletedAt: null,
        productId: input.newProductId,
        product: { deletedAt: null, boutiqueId },
      },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            isBundle: true,
            baseSellPrice: true,
          },
        },
        variantAttributeValues: {
          include: { attributeDefinition: { select: { name: true } } },
        },
      },
    })
    if (!newVariant) {
      throw new NotFoundError('Produit ou variante introuvable.')
    }

    // Same v1 constraint as returns: bundle products are not exchangeable.
    if (newVariant.product.isBundle) {
      throw new BadRequestError(
        "L'échange vers un pack n'est pas supporté.",
      )
    }

    // Snapshot fields — captured at exchange time so historical reporting
    // stays correct even if the product is renamed or repriced later.
    const newProductName = newVariant.product.name
    const newUnitPrice =
      newVariant.sellPrice ?? newVariant.product.baseSellPrice
    const newVariantAttributes: Record<string, string> = {}
    for (const av of newVariant.variantAttributeValues) {
      newVariantAttributes[av.attributeDefinition.name] = av.value
    }

    // Informational only — sellers can still create the exchange for a
    // zero-stock variant (e.g. they may be ordering it specifically for
    // this customer or already have it physically set aside).
    const stockWarning = newVariant.onHandQuantity <= 0

    const exchange = await this.prisma.$transaction(async (tx) => {
      // Atomic CAS on order status. Allows from any state in
      // ALLOWED_FROM_STATUSES (including EXCHANGE_IN_PROGRESS itself for
      // additional exchanges). The compound key (id + boutiqueId +
      // status IN list + deletedAt null) protects against:
      //   - cross-tenant attempts (boutiqueId)
      //   - racing soft-deletes (deletedAt)
      //   - racing transitions to CANCELLED or other states
      //     (status IN list)
      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          boutiqueId,
          deletedAt: null,
          status: { in: ALLOWED_FROM_STATUSES },
        },
        data: {
          status: 'EXCHANGE_IN_PROGRESS',
          updatedAt: new Date(),
        },
      })
      if (updated.count === 0) {
        throw new ConflictError(
          'Le statut de la commande a changé. Rafraîchir et réessayer.',
        )
      }

      return tx.orderExchange.create({
        data: {
          boutiqueId,
          userId,
          orderId,
          originalVariantId: input.originalVariantId ?? null,
          newProductId: input.newProductId,
          newVariantId: input.newVariantId,
          newProductName,
          newVariantAttributes,
          newUnitPrice,
          returnShippingCost: input.returnShippingCost ?? null,
          redeliveryCost: input.redeliveryCost ?? null,
          priceDifference: input.priceDifference ?? null,
          notes: input.notes ?? null,
        },
      })
    })

    return {
      exchange,
      stockWarning,
      order: {
        id: order.id,
        status: 'EXCHANGE_IN_PROGRESS' as const,
        orderNumber: order.orderNumber,
      },
    }
  }
}
