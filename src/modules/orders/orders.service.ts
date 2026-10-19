import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { assertOwnership } from '../../utils/assert-ownership'
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors'
import { normalizeTunisianPhone } from '../../utils/phone'
import { captureEvent } from '../../lib/posthog-client'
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

  // Per-order profit panel (NEW_FEATURES_SPEC §1.4). All cost fields
  // are returned as positive integers (Flutter prepends '−' for
  // display) EXCEPT exchangeCost, which is signed because a cheaper
  // replacement (negative priceDifference) can net a gain. Flutter
  // shows '−X TND' when exchangeCost > 0 and '+X TND' when < 0.
  //
  // marginPercent is 1-decimal rounded; salePrice = 0 yields 0 to
  // avoid div-by-zero on edge-case orders (e.g. fully-discounted
  // freebies).
  private computeProfitBreakdown(
    order: {
      totalRevenue: number
      totalCost: number
      shippingCost: number
      discountAmount: number
    },
    exchanges: Array<{
      returnShippingCost: number | null
      redeliveryCost: number | null
      priceDifference: number | null
    }>,
  ) {
    const salePrice = order.totalRevenue
    const productCost = order.totalCost
    const shippingCost = order.shippingCost
    const discountApplied = order.discountAmount

    const exchangeCost = exchanges.reduce(
      (sum, ex) =>
        sum +
        (ex.returnShippingCost ?? 0) +
        (ex.redeliveryCost ?? 0) +
        (ex.priceDifference ?? 0),
      0,
    )

    const netProfit =
      salePrice - productCost - shippingCost - discountApplied - exchangeCost

    const marginPercent =
      salePrice > 0
        ? Math.round((netProfit / salePrice) * 1000) / 10
        : 0

    return {
      salePrice,
      productCost,
      shippingCost,
      discountApplied,
      exchangeCost,
      netProfit,
      marginPercent,
    }
  }

  private formatOrderItem(item: any) {
    return {
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantAttributes: item.variantAttributes,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      unitCost: item.unitCost,
      subtotal: item.unitPrice * item.quantity,
      returnedQuantity: item.returnedQuantity,
      isBackorder: item.isBackorder,
      fulfillmentStatus: item.fulfillmentStatus,
      estimatedRestockDate: item.estimatedRestockDate,
      primaryImageUrl: item.product?.images?.[0]?.url ?? null,
    }
  }

  private formatFullOrder(order: any) {
    const grossRevenue = order.totalRevenue
    const netRevenue = grossRevenue - order.discountAmount
    const orderProfit = this.computeOrderProfit(order)
    const realProfit = this.computeRealProfit(orderProfit, order.returns ?? [])
    const profitBreakdown = this.computeProfitBreakdown(
      order,
      order.exchanges ?? [],
    )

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
      profitBreakdown,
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
        // F12 — flag data: customer status fields + active-return/exchange
        // counts. The _count filters scope to non-deleted rows so a
        // soft-deleted return doesn't keep the "Retour en cours" flag lit.
        customer: {
          select: {
            name: true,
            phone: true,
            tags: true,
            isBlocked: true,
            codEnabled: true,
          },
        },
        _count: {
          select: {
            items: true,
            returns: {
              where: {
                deletedAt: null,
                status: { in: ['PENDING', 'APPROVED'] },
              },
            },
            exchanges: { where: { deletedAt: null } },
          },
        },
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
      // F12 — flag-source fields.
      customerTags: o.customer?.tags ?? [],
      customerIsBlocked: o.customer?.isBlocked ?? false,
      customerCodEnabled: o.customer?.codEnabled ?? true,
      hasActiveReturn: o._count.returns > 0,
      hasActiveExchange: o._count.exchanges > 0,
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
        // Non-deleted exchanges only — the profit-panel sums their
        // cost fields. Selecting just the cost columns keeps the
        // payload tight; the full exchange records have their own
        // GET /orders/:id/exchanges endpoint.
        exchanges: {
          where: { deletedAt: null },
          select: {
            returnShippingCost: true,
            redeliveryCost: true,
            priceDifference: true,
          },
        },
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
      where: { id: { in: variantIds }, boutiqueId, deletedAt: null },
      include: {
        // `id` and `isBundle` added for chunk 10-D-2 dispatch:
        // bundle items fan out to component variants, non-bundle
        // items run the standard backorder/in-stock branch.
        product: {
          select: { id: true, name: true, baseCostPrice: true, isBundle: true },
        },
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

    // 4b. IDOR defense for adCampaignId — if supplied, the campaign must
    // belong to this boutique. Without this check the FE could attach an
    // order to another tenant's campaign and `getById` would echo the
    // foreign campaign's name + platform back to the caller.
    if (input.adCampaignId) {
      const campaign = await this.prisma.adCampaign.findFirst({
        where: { id: input.adCampaignId, boutiqueId },
        select: { id: true },
      })
      if (!campaign) {
        throw new NotFoundError('Campaign not found.')
      }
    }

    // 5. Calculate totals.
    // Cost basis MUST match what the SALE stock_movement records
    // (`currentAvgCostMillimes`) so reports tie out. Falling back to
    // costPrice / baseCostPrice only when WAC is null (variant created
    // before any restock). H20 (backend.md).
    let totalRevenue = 0
    let totalCost = 0

    for (const item of input.items) {
      const variant = variantMap.get(item.variantId)!
      const unitCost =
        variant.currentAvgCostMillimes ??
        variant.costPrice ??
        variant.product.baseCostPrice
      totalRevenue += item.unitPrice * item.quantity
      totalCost += unitCost * item.quantity
    }

    // 6. Execute in transaction
    const order = await this.prisma.$transaction(async tx => {
      // Find or create customer by normalized phone within this boutique
      let customer = await tx.customer.findFirst({
        where: { userId, boutiqueId, phone: normalizedPhone, deletedAt: null },
      })

      // Block check (NEW_FEATURES_SPEC §2.1 / §3.4). A blocked customer
      // can't have new orders created — checked before the data-update
      // branch so a blocked customer's profile isn't mutated by the
      // attempt either.
      if (customer && customer.isBlocked) {
        throw new ConflictError(
          'Ce client est bloqué — débloque-le pour créer une commande.',
        )
      }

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

      // Idempotency: if this order already has SALE movements
      // (HTTP-level retry that reused the same order id), skip the
      // item loop entirely. Order row creation is expected to be
      // idempotent at the HTTP layer; this guards the stock side.
      const existingMovements = await tx.stockMovement.findFirst({
        where: {
          boutiqueId,
          referenceType: 'ORDER',
          referenceId: newOrder.id,
        },
        select: { id: true },
      })
      if (existingMovements) {
        return newOrder.id
      }

      // SAFETY: stock_quantity must continue to be decremented
      // during the dual-write transition (10-A migration → 10-D-3
      // cleanup). The legacy column has reads in older code paths
      // that haven't migrated to on_hand_quantity yet. The 10-A
      // trigger ensures sync, but explicit decrement here keeps the
      // invariant tight even if the trigger is dropped early.
      //
      // 10-D-2 dispatch (per item):
      //   variant.product.isBundle  → bundle fan-out (Task 5)
      //   qty <= available          → standard in-stock path
      //   qty >  available && backorderEnabled → backorder path
      //   else                      → ConflictError "Stock insuffisant"
      for (const item of input.items) {
        const variant = variantMap.get(item.variantId)!
        const unitCost =
          variant.currentAvgCostMillimes ??
          variant.costPrice ??
          variant.product.baseCostPrice

        // Build variant attributes snapshot
        const variantAttributes: Record<string, string> = {}
        for (const av of variant.variantAttributeValues) {
          variantAttributes[av.attributeDefinition.name] = av.value
        }

        if (variant.product.isBundle) {
          // Bundle path (Decisions 5–7). Fan out to component
          // variants: each gets an atomic 4-column UPDATE +
          // SALE movement. Bundle is atomic — any component
          // shortage rolls back the entire transaction
          // (including prior items in the same order).
          //
          // Tenant safety: the bundle Product was already filtered
          // by boutiqueId in the variant pre-fetch (line 234), so
          // bundleId is trusted. The `bundle: { boutiqueId }`
          // predicate below is belt-and-suspenders against future
          // refactors of the pre-fetch.
          const components = await tx.bundleComponent.findMany({
            where: {
              bundleId: variant.product.id,
              bundle: { boutiqueId, deletedAt: null },
            },
            select: {
              quantity: true,
              component: {
                select: {
                  id: true,
                  productId: true,
                  onHandQuantity: true,
                  committedQuantity: true,
                  currentAvgCostMillimes: true,
                  product: { select: { name: true } },
                },
              },
            },
          })

          if (components.length === 0) {
            throw new ConflictError(
              `Le pack ${variant.product.name} n'a pas de composants définis`,
            )
          }

          for (const c of components) {
            const decrementQty = item.quantity * c.quantity
            const compVariantId = c.component.id

            const compResult = await tx.$queryRaw<
              { on_hand_quantity: number; committed_quantity: number }[]
            >`
              UPDATE product_variants
              SET on_hand_quantity   = on_hand_quantity - ${decrementQty},
                  committed_quantity = committed_quantity + ${decrementQty},
                  stock_quantity     = stock_quantity - ${decrementQty},
                  updated_at         = NOW()
              WHERE id = ${compVariantId}::uuid
                AND boutique_id = ${boutiqueId}::uuid
                AND deleted_at IS NULL
                AND on_hand_quantity - committed_quantity >= ${decrementQty}
              RETURNING on_hand_quantity, committed_quantity
            `

            if (compResult.length === 0) {
              // Bundle is atomic — any component short rejects
              // the whole order. Re-read available so the seller
              // sees which component is the bottleneck and by how
              // much.
              const availRows = await tx.$queryRaw<
                { available: number }[]
              >`
                SELECT (on_hand_quantity - committed_quantity)::int AS available
                FROM product_variants
                WHERE id = ${compVariantId}::uuid
                  AND boutique_id = ${boutiqueId}::uuid
              `
              const fresh = availRows[0]?.available ?? 0
              throw new ConflictError(
                `Stock insuffisant pour ${c.component.product.name} (disponible: ${fresh})`,
              )
            }

            const compStockAfter = Number(compResult[0]!.on_hand_quantity)
            const compStockBefore = compStockAfter + decrementQty

            await tx.stockMovement.create({
              data: {
                boutiqueId,
                productId: c.component.productId,
                variantId: compVariantId,
                type: 'SALE',
                quantityChange: -decrementQty,
                stockBefore: compStockBefore,
                stockAfter: compStockAfter,
                referenceType: 'ORDER',
                referenceId: newOrder.id,
                costPerUnitMillimes:
                  c.component.currentAvgCostMillimes ?? null,
                notes: `Bundle component for ${variant.product.name}`,
                idempotencyKey: null,
                createdByUserId: userId,
              },
            })
          }

          // Parent OrderItem snapshot. Bundles can't be
          // backordered (Decision 6); the parent line stores the
          // bundle's placeholder variantId — no stock_movements
          // reference this variant directly, the components do.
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
              isBackorder: false,
            },
          })

          continue
        }

        const available =
          variant.onHandQuantity - variant.committedQuantity
        const isBackorder = item.quantity > available

        if (isBackorder && !variant.backorderEnabled) {
          throw new ConflictError(
            `Stock insuffisant pour ${variant.product.name} (disponible: ${available})`,
          )
        }

        let stockBefore: number
        let stockAfter: number

        if (isBackorder) {
          // Backorder path: bump backordered_quantity only. on_hand
          // and committed stay put — seller has accepted that this
          // line ships when restock arrives. SALE row records the
          // sale event with quantityChange=0 (nothing left the
          // shelf yet) so the audit trail still has one row per
          // line, scoped to (ORDER, order.id).
          await tx.$executeRaw`
            UPDATE product_variants
            SET backordered_quantity = backordered_quantity + ${item.quantity},
                updated_at           = NOW()
            WHERE id = ${item.variantId}::uuid
              AND boutique_id = ${boutiqueId}::uuid
              AND deleted_at IS NULL
          `
          stockBefore = variant.onHandQuantity
          stockAfter = variant.onHandQuantity
        } else {
          // In-stock path: existing 10-D-1 atomic 4-column UPDATE
          // (on_hand−, committed+, stock_quantity− as legacy
          // mirror) gated by `available >= qty`.
          const stockResult = await tx.$queryRaw<
            { on_hand_quantity: number; committed_quantity: number }[]
          >`
            UPDATE product_variants
            SET on_hand_quantity   = on_hand_quantity - ${item.quantity},
                committed_quantity = committed_quantity + ${item.quantity},
                stock_quantity     = stock_quantity - ${item.quantity},
                updated_at         = NOW()
            WHERE id = ${item.variantId}::uuid
              AND boutique_id = ${boutiqueId}::uuid
              AND deleted_at IS NULL
              AND on_hand_quantity - committed_quantity >= ${item.quantity}
            RETURNING on_hand_quantity, committed_quantity
          `

          if (stockResult.length === 0) {
            // Concurrent oversell: pre-fetch said in-stock, but a
            // racing order took the slack. Re-read to surface the
            // actionable number. v1.x may fall through to backorder
            // here when backorderEnabled (see CHUNK_11_POLISH).
            const availRows = await tx.$queryRaw<{ available: number }[]>`
              SELECT (on_hand_quantity - committed_quantity)::int AS available
              FROM product_variants
              WHERE id = ${item.variantId}::uuid
                AND boutique_id = ${boutiqueId}::uuid
            `
            const fresh = availRows[0]?.available ?? 0
            throw new ConflictError(
              `Stock insuffisant pour ${variant.product.name} (disponible: ${fresh})`,
            )
          }

          stockAfter = Number(stockResult[0]!.on_hand_quantity)
          stockBefore = stockAfter + item.quantity
        }

        // Audit: SALE movement scoped to (ORDER, order.id) for
        // idempotency dedup and for cancellation/return reversal.
        // Backorder lines record a 0-qty SALE with notes carrying
        // the requested qty so the audit trail still has one row
        // per line.
        await tx.stockMovement.create({
          data: {
            boutiqueId,
            productId: item.productId,
            variantId: item.variantId,
            type: 'SALE',
            quantityChange: isBackorder ? 0 : -item.quantity,
            stockBefore,
            stockAfter,
            referenceType: 'ORDER',
            referenceId: newOrder.id,
            costPerUnitMillimes: variant.currentAvgCostMillimes ?? null,
            notes: isBackorder ? `Backorder qty=${item.quantity}` : null,
            idempotencyKey: null,
            createdByUserId: userId,
          },
        })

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
            isBackorder,
          },
        })
      }

      return newOrder.id
    })

    const orderCount = await this.prisma.order.count({
      where: { userId, boutiqueId, deletedAt: null },
    })
    if (orderCount === 1) {
      captureEvent(userId, 'first_order_created')
    }

    // Return full formatted order
    return this.getById(order, userId, boutiqueId)
  }

  // ─── Update status ─────────────────────────────────────────────────────────

  async softDelete(orderId: string, userId: string, boutiqueId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, boutiqueId, deletedAt: null },
      select: { id: true, userId: true, status: true },
    })
    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')
    if (order.status !== 'CANCELLED') {
      throw new ConflictError(
        'Seules les commandes annulées peuvent être supprimées.',
      )
    }
    const result = await this.prisma.order.updateMany({
      where: { id: orderId, boutiqueId, deletedAt: null, status: 'CANCELLED' },
      data: { deletedAt: new Date() },
    })
    if (result.count === 0) {
      throw new ConflictError('Commande déjà supprimée ou modifiée.')
    }
  }

  async updateStatus(orderId: string, userId: string, boutiqueId: string, newStatus: OrderStatus) {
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
              select: {
                onHandQuantity: true,
                currentAvgCostMillimes: true,
              },
            },
          },
        },
      },
    })

    if (!order) throw new NotFoundError('Order not found.')
    assertOwnership(order.userId, userId, 'Order')

    // Pre-fetch product.isBundle for every distinct product on this
    // order, in one query, mirroring the variantMap pattern used by
    // create. Used by the cancel + deliver branches to dispatch
    // bundle items to the component fan-out path.
    const productIdsForCancel = [
      ...new Set(
        order.items
          .map((i) => i.productId)
          .filter((id): id is string => id !== null),
      ),
    ]
    const productInfoRows = productIdsForCancel.length
      ? await this.prisma.product.findMany({
          where: { id: { in: productIdsForCancel }, boutiqueId },
          select: { id: true, name: true, isBundle: true },
        })
      : []
    const productInfoMap = new Map(productInfoRows.map((p) => [p.id, p]))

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
      // Cancellation from SHIPPED assumes goods have been (or will
      // be) physically returned to the boutique. The backend trusts
      // the seller's status change — no workflow gate enforced here.
      // Workflow concern, not a data concern.
      await this.prisma.$transaction(async tx => {
        // Idempotency: skip stock restore if this order's
        // cancellation was already processed. The status update
        // below is still attempted (safe — concurrent guard rejects
        // a second pass), preserving the upstream's idempotent
        // contract.
        const existingCancellations = await tx.stockMovement.findFirst({
          where: {
            boutiqueId,
            referenceType: 'ORDER',
            referenceId: orderId,
            type: 'SALE_CANCELLED',
          },
          select: { id: true },
        })

        if (!existingCancellations) {
          // 10-D-2 dispatch (per item):
          //   product.isBundle  → bundle restore fan-out
          //   item.isBackorder  → backorder cancel (decrement
          //                       backordered_quantity only)
          //   else              → standard 10-D-1 in-stock restore
          //
          // Bundle and backorder items can ASSUME returnedQuantity = 0
          // because Task 8 blocks returns on those item types. If
          // that invariant is ever relaxed, the bundle/backorder
          // branches below will need to subtract returnedQuantity
          // like the standard branch does.
          for (const item of order.items) {
            if (!item.variantId || !item.productId) continue

            const productInfo = productInfoMap.get(item.productId)

            if (productInfo?.isBundle) {
              // ── BUNDLE: fan out to component variants ──
              const restoreQty = item.quantity
              if (restoreQty <= 0) continue

              const components = await tx.bundleComponent.findMany({
                where: {
                  bundleId: item.productId,
                  bundle: { boutiqueId, deletedAt: null },
                },
                select: {
                  quantity: true,
                  component: {
                    select: {
                      id: true,
                      productId: true,
                      product: { select: { name: true } },
                    },
                  },
                },
              })

              for (const c of components) {
                const componentRestoreQty = restoreQty * c.quantity

                const compResult = await tx.$queryRaw<
                  { on_hand_quantity: number; committed_quantity: number }[]
                >`
                  UPDATE product_variants
                  SET on_hand_quantity   = on_hand_quantity + ${componentRestoreQty},
                      committed_quantity = committed_quantity - ${componentRestoreQty},
                      stock_quantity     = stock_quantity + ${componentRestoreQty},
                      updated_at         = NOW()
                  WHERE id = ${c.component.id}::uuid
                    AND boutique_id = ${boutiqueId}::uuid
                    AND committed_quantity >= ${componentRestoreQty}
                  RETURNING on_hand_quantity, committed_quantity
                `

                if (compResult.length === 0) {
                  throw new ConflictError(
                    `État du stock incohérent pour ${c.component.product.name}`,
                  )
                }

                const stockAfter = Number(compResult[0]!.on_hand_quantity)
                const stockBefore = stockAfter - componentRestoreQty

                await tx.stockMovement.create({
                  data: {
                    boutiqueId,
                    productId: c.component.productId,
                    variantId: c.component.id,
                    type: 'SALE_CANCELLED',
                    quantityChange: componentRestoreQty,
                    stockBefore,
                    stockAfter,
                    referenceType: 'ORDER',
                    referenceId: orderId,
                    // Cost basis lives on the SALE row (forward
                    // record); cancel rows null it out per spec.
                    costPerUnitMillimes: null,
                    notes: `Bundle component cancel for ${productInfo.name}`,
                    idempotencyKey: null,
                    createdByUserId: userId,
                  },
                })
              }
            } else if (item.isBackorder) {
              // ── BACKORDER: decrement backordered_quantity only ──
              const restoreQty = item.quantity
              if (restoreQty <= 0) continue

              const result = await tx.$executeRaw`
                UPDATE product_variants
                SET backordered_quantity = backordered_quantity - ${restoreQty},
                    updated_at           = NOW()
                WHERE id = ${item.variantId}::uuid
                  AND boutique_id = ${boutiqueId}::uuid
                  AND backordered_quantity >= ${restoreQty}
              `

              if (result === 0) {
                throw new ConflictError(
                  `État du stock backorder incohérent pour ${productInfo?.name ?? 'cet article'}`,
                )
              }

              // No on_hand change; record stockBefore == stockAfter
              // pinned to the read-time onHand snapshot. Acceptable
              // staleness for an audit row that explicitly marks
              // "no on_hand effect."
              const onHandSnapshot = item.variant?.onHandQuantity ?? 0

              await tx.stockMovement.create({
                data: {
                  boutiqueId,
                  productId: item.productId,
                  variantId: item.variantId,
                  type: 'SALE_CANCELLED',
                  quantityChange: 0,
                  stockBefore: onHandSnapshot,
                  stockAfter: onHandSnapshot,
                  referenceType: 'ORDER',
                  referenceId: orderId,
                  costPerUnitMillimes: null,
                  notes: `Backorder cancel qty=${restoreQty}`,
                  idempotencyKey: null,
                  createdByUserId: userId,
                },
              })
            } else {
              // ── STANDARD IN-STOCK: existing 10-D-1 logic ──
              const restoreQty = item.quantity - item.returnedQuantity
              if (restoreQty <= 0) continue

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
                  "Impossible d'annuler la commande — état du stock incohérent.",
                )
              }

              const stockAfter = Number(stockResult[0]!.on_hand_quantity)
              const stockBefore = stockAfter - restoreQty

              await tx.stockMovement.create({
                data: {
                  boutiqueId,
                  productId: item.productId,
                  variantId: item.variantId,
                  type: 'SALE_CANCELLED',
                  quantityChange: restoreQty,
                  stockBefore,
                  stockAfter,
                  referenceType: 'ORDER',
                  referenceId: orderId,
                  costPerUnitMillimes:
                    item.variant?.currentAvgCostMillimes ?? null,
                  idempotencyKey: null,
                  createdByUserId: userId,
                },
              })
            }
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
    } else if (newStatus === 'DELIVERED' && currentStatus !== 'EXCHANGE_IN_PROGRESS') {
      // DELIVERED clears the committed reservation. The goods left
      // the boutique — they are no longer "promised but on-site."
      // No on_hand change (deducted at order creation), no new
      // stock_movement (the SALE row is the canonical audit;
      // delivery is a status milestone, not a stock event).
      //
      // EXCHANGE_IN_PROGRESS → DELIVERED is excluded here and falls
      // through to the status-only branch. If the order was DELIVERED
      // before entering EXCHANGE_IN_PROGRESS, committed_quantity is
      // already 0 and this CAS would fail. v1 exchange flow does not
      // move stock — sellers adjust stock manually for the swapped
      // variants.
      //
      // 10-D-2 dispatch (per item):
      //   item.isBackorder  → SKIP. Backorder lines never bumped
      //                       committed at create, so there is
      //                       nothing to clear here. Decrementing
      //                       would underflow the committed >=
      //                       deliverQty invariant guard and abort
      //                       the whole transaction.
      //   product.isBundle  → fan out: clear committed on each
      //                       component variant by qty * c.quantity.
      //   else              → standard 10-D-1 single-line clear.
      await this.prisma.$transaction(async tx => {
        for (const item of order.items) {
          if (!item.variantId || !item.productId) continue

          if (item.isBackorder) {
            // Backorder line at DELIVERED — physically ship now.
            // Decrement BOTH on_hand_quantity (goods leaving the
            // boutique) AND backordered_quantity (clearing the IOU)
            // in a single CAS UPDATE. If on_hand is insufficient
            // (no restock happened since the original backorder),
            // the UPDATE matches 0 rows and we abort the whole
            // transaction so the order can't transition. C10 fix.
            const stockResult = await tx.$queryRaw<
              Array<{ on_hand_before: number; on_hand_after: number }>
            >`
              UPDATE product_variants
              SET on_hand_quantity     = on_hand_quantity - ${item.quantity},
                  backordered_quantity = GREATEST(backordered_quantity - ${item.quantity}, 0),
                  updated_at           = NOW()
              WHERE id = ${item.variantId}::uuid
                AND boutique_id = ${boutiqueId}::uuid
                AND on_hand_quantity >= ${item.quantity}
              RETURNING (on_hand_quantity + ${item.quantity})::int AS on_hand_before,
                        on_hand_quantity::int AS on_hand_after
            `
            if (stockResult.length === 0) {
              throw new ConflictError(
                `Backorder cannot be delivered — insufficient stock for ${item.productName}.`,
              )
            }
            const { on_hand_before, on_hand_after } = stockResult[0]!

            // Audit row: SALE keyed on the order item so a
            // re-delivery (which the outer status guard already
            // prevents) cannot double-write.
            await tx.stockMovement.create({
              data: {
                boutiqueId,
                productId: item.productId,
                variantId: item.variantId,
                type: 'SALE',
                quantityChange: -item.quantity,
                stockBefore: on_hand_before,
                stockAfter: on_hand_after,
                referenceType: 'ORDER',
                referenceId: order.id,
                costPerUnitMillimes:
                  item.variant?.currentAvgCostMillimes ?? null,
                notes: `Backorder fulfilled at DELIVERED`,
                idempotencyKey: `backorder-deliver:${item.id}`,
                createdByUserId: userId,
              },
            })
            continue
          }

          const productInfo = productInfoMap.get(item.productId)

          if (productInfo?.isBundle) {
            // ── BUNDLE: fan out the committed clear ──
            const components = await tx.bundleComponent.findMany({
              where: {
                bundleId: item.productId,
                bundle: { boutiqueId, deletedAt: null },
              },
              select: {
                quantity: true,
                component: {
                  select: { id: true, product: { select: { name: true } } },
                },
              },
            })

            for (const c of components) {
              const componentClearQty = item.quantity * c.quantity

              const result = await tx.$executeRaw`
                UPDATE product_variants
                SET committed_quantity = committed_quantity - ${componentClearQty},
                    updated_at         = NOW()
                WHERE id = ${c.component.id}::uuid
                  AND boutique_id = ${boutiqueId}::uuid
                  AND committed_quantity >= ${componentClearQty}
              `

              if (result === 0) {
                throw new ConflictError(
                  `État du stock incohérent pour ${c.component.product.name}`,
                )
              }
            }

            continue
          }

          // ── STANDARD IN-STOCK: existing 10-D-1 logic ──
          const deliverQty = item.quantity
          if (deliverQty <= 0) continue

          const stockResult = await tx.$queryRaw<
            { committed_quantity: number }[]
          >`
            UPDATE product_variants
            SET committed_quantity = committed_quantity - ${deliverQty},
                updated_at         = NOW()
            WHERE id = ${item.variantId}::uuid
              AND boutique_id = ${boutiqueId}::uuid
              AND committed_quantity >= ${deliverQty}
            RETURNING committed_quantity
          `

          if (stockResult.length === 0) {
            throw new ConflictError(
              'Impossible de marquer la commande livrée — état du stock incohérent.',
            )
          }
        }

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
      // Non-cancel/non-deliver transitions (CONFIRMED, SHIPPED) —
      // status-only update. committed_quantity holds through SHIPPED
      // per the state machine (a SHIPPED order can still be cancelled
      // and the goods returned to the boutique).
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