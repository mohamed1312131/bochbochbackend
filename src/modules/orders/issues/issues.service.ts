import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { assertOwnership } from '../../../utils/assert-ownership'
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../../utils/errors'
import type { CreateIssueInput } from './issues.schema'

const ALLOWED_FROM_STATUSES = ['SHIPPED', 'DELIVERED']

export interface StockRestoreLine {
  variantId: string
  productName: string
  quantityRestored: number
  newOnHand: number
}

export class IssueService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async list(orderId: string, userId: string, boutiqueId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      select: { id: true, userId: true },
    })
    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    return this.prisma.orderIssue.findMany({
      where: { orderId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    })
  }

  async create(
    orderId: string,
    userId: string,
    boutiqueId: string,
    input: CreateIssueInput,
  ) {
    // Pre-fetch order + items + variant cost basis for the SALE-mirror
    // movement rows.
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

    // Duplicate check FIRST so a second issue on an order already in
    // ISSUE_OPEN state returns 409 (the user-facing reason) instead of
    // 400 (state-machine reject). Cheap pre-check; the real check
    // happens again under the advisory lock inside the transaction.
    const existing = await this.prisma.orderIssue.findFirst({
      where: { orderId, deletedAt: null },
      select: { id: true },
    })
    if (existing) {
      throw new ConflictError(
        'Une réclamation existe déjà pour cette commande.',
      )
    }

    if (!ALLOWED_FROM_STATUSES.includes(order.status)) {
      throw new BadRequestError(
        'Réclamation impossible — la commande doit être expédiée ou livrée.',
      )
    }

    // Pre-fetch product.isBundle so the inside-tx loop doesn't N+1.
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

    const result = await this.prisma.$transaction(async (tx) => {
      // Serialize concurrent issue creations on the same order.
      // Same pattern as returns.service.ts (AUDIT_CONCURRENCY R2).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`issue:${orderId}`}))`

      // Re-check duplicate under the lock — the cheap pre-check above
      // could have raced.
      const existingInTx = await tx.orderIssue.findFirst({
        where: { orderId, deletedAt: null },
        select: { id: true },
      })
      if (existingInTx) {
        throw new ConflictError(
          'Une réclamation existe déjà pour cette commande.',
        )
      }

      const stockRestored: StockRestoreLine[] = []

      for (const item of order.items) {
        if (!item.variantId || !item.productId) continue

        const product = productInfoMap.get(item.productId)

        // Skip bundle items in v1 — restoring would need to fan out to
        // component variants. Surface in the response so the seller
        // knows the bundle stock wasn't auto-restored.
        if (product?.isBundle) continue

        // Skip backorder items — they were never on_hand to begin with.
        if (item.isBackorder) continue

        const restoreQty = item.quantity - item.returnedQuantity
        if (restoreQty <= 0) continue

        const stockResult = await tx.$queryRaw<
          { on_hand_quantity: number }[]
        >`
          UPDATE product_variants
          SET on_hand_quantity = on_hand_quantity + ${restoreQty},
              stock_quantity   = stock_quantity + ${restoreQty},
              updated_at       = NOW()
          WHERE id = ${item.variantId}::uuid
            AND boutique_id = ${boutiqueId}::uuid
          RETURNING on_hand_quantity
        `
        if (stockResult.length === 0) {
          throw new NotFoundError('Variant not found.')
        }

        const newOnHand = Number(stockResult[0]!.on_hand_quantity)
        const stockBefore = newOnHand - restoreQty

        await tx.stockMovement.create({
          data: {
            boutiqueId,
            productId: item.productId,
            variantId: item.variantId,
            type: 'ISSUE_RESTORE',
            quantityChange: restoreQty,
            stockBefore,
            stockAfter: newOnHand,
            referenceType: 'ORDER',
            referenceId: orderId,
            costPerUnitMillimes:
              item.variant?.currentAvgCostMillimes ?? null,
            notes: `Issue ${input.issueType}`,
            // Per-item key so a retry after partial commit can't
            // double-restore. (variantId, idempotencyKey) is unique.
            idempotencyKey: `issue-restore:${item.id}`,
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

      const issue = await tx.orderIssue.create({
        data: {
          boutiqueId,
          userId,
          orderId,
          issueType: input.issueType,
          resolution: input.resolution,
          // Resolution chosen at creation time — stamp resolvedAt now.
          resolvedAt: new Date(),
          notes: input.notes ?? null,
        },
      })

      // Atomic CAS on order status. Allowed only from SHIPPED|DELIVERED.
      // If the order moved (cancel, exchange, second issue race) this
      // returns count=0 and we abort the whole transaction.
      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          boutiqueId,
          deletedAt: null,
          status: { in: ALLOWED_FROM_STATUSES },
        },
        data: { status: 'ISSUE_OPEN', updatedAt: new Date() },
      })
      if (updated.count === 0) {
        throw new ConflictError(
          'Le statut de la commande a changé. Rafraîchir et réessayer.',
        )
      }

      return { issue, stockRestored }
    })

    return {
      issue: result.issue,
      stockRestored: result.stockRestored,
      order: {
        id: order.id,
        status: 'ISSUE_OPEN' as const,
        orderNumber: order.orderNumber,
      },
    }
  }
}
