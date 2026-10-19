import { Prisma } from '@prisma/client'
import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { BadRequestError, NotFoundError } from '../../utils/errors'
import type {
  StockStateResult,
  MovementFilters,
} from './stock.types'
import type { RestockInput, AdjustInput } from './stock.schema'

export class StockService {
  constructor(private prisma: ExtendedPrismaClient) {}

  // ─── helpers ────────────────────────────────────────────────

  private encodeCursor(date: Date): string {
    return Buffer.from(date.toISOString()).toString('base64')
  }

  private decodeCursor(cursor: string): Date {
    return new Date(Buffer.from(cursor, 'base64').toString('utf-8'))
  }

  private computeWac(
    existingQty: number,
    existingWac: number,
    newQty: number,
    newUnitCost: number,
  ): number {
    if (existingQty + newQty === 0) return newUnitCost
    return Math.round(
      (existingQty * existingWac + newQty * newUnitCost) /
        (existingQty + newQty),
    )
  }

  // ─── getStockState ──────────────────────────────────────────

  async getStockState(
    variantId: string,
    boutiqueId: string,
  ): Promise<StockStateResult> {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, boutiqueId, deletedAt: null },
      select: {
        id: true,
        onHandQuantity: true,
        committedQuantity: true,
        backorderedQuantity: true,
        lowStockThreshold: true,
        backorderEnabled: true,
        currentAvgCostMillimes: true,
        stockQuantity: true,
        stockAlertSettings: {
          where: { isActive: true, boutiqueId },
          select: { threshold: true },
          take: 1,
        },
      },
    })

    if (!variant) throw new NotFoundError('Variant not found.')

    const threshold =
      variant.lowStockThreshold ??
      variant.stockAlertSettings[0]?.threshold ??
      null

    const available = variant.onHandQuantity - variant.committedQuantity

    return {
      variantId: variant.id,
      onHandQuantity: variant.onHandQuantity,
      committedQuantity: variant.committedQuantity,
      backorderedQuantity: variant.backorderedQuantity,
      availableQuantity: available,
      lowStockThreshold: threshold,
      backorderEnabled: variant.backorderEnabled,
      currentAvgCostMillimes: variant.currentAvgCostMillimes,
      isLowStock: threshold !== null && available <= threshold,
      stockQuantity: variant.stockQuantity,
    }
  }

  // ─── movement select (shared shape) ──────────────────────────
  // Used by restock, adjust, getMovements so all movement responses
  // are field-compatible. Flutter maps quantityChange→qtyDelta,
  // stockBefore→qtyBefore, etc.

  private static readonly MOVEMENT_SELECT = {
    id: true,
    productId: true,
    variantId: true,
    type: true,
    reasonCode: true,
    quantityChange: true,
    stockBefore: true,
    stockAfter: true,
    costPerUnitMillimes: true,
    referenceType: true,
    referenceId: true,
    supplierName: true,
    notes: true,
    photoUrl: true,
    idempotencyKey: true,
    createdByUserId: true,
    createdAt: true,
    createdBy: { select: { id: true, fullName: true } },
  } as const

  // ─── restock ────────────────────────────────────────────────

  async restock(
    variantId: string,
    userId: string,
    boutiqueId: string,
    input: RestockInput,
  ) {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, boutiqueId, deletedAt: null },
      select: {
        id: true,
        productId: true,
        onHandQuantity: true,
        currentAvgCostMillimes: true,
        stockQuantity: true,
      },
    })

    if (!variant) throw new NotFoundError('Variant not found.')

    const existing = await this.prisma.stockMovement.findFirst({
      where: { variantId, idempotencyKey: input.idempotencyKey, boutiqueId },
      select: StockService.MOVEMENT_SELECT,
    })
    if (existing) return { idempotent: true, movement: existing }

    const stockBefore = variant.onHandQuantity
    const stockAfter = stockBefore + input.quantity
    const newWac = this.computeWac(
      stockBefore,
      variant.currentAvgCostMillimes ?? 0,
      input.quantity,
      input.costPerUnitMillimes,
    )

    const [, created] = await this.prisma.$transaction([
      this.prisma.$executeRaw`
        UPDATE product_variants
        SET on_hand_quantity = on_hand_quantity + ${input.quantity},
            stock_quantity   = stock_quantity + ${input.quantity},
            current_avg_cost_millimes = ${newWac},
            updated_at = NOW()
        WHERE id = ${variantId}::uuid
          AND boutique_id = ${boutiqueId}::uuid
      `,
      this.prisma.stockMovement.create({
        data: {
          boutiqueId,
          productId: variant.productId,
          variantId,
          type: 'RESTOCK',
          quantityChange: input.quantity,
          stockBefore,
          stockAfter,
          referenceType: 'RESTOCK',
          costPerUnitMillimes: input.costPerUnitMillimes,
          supplierName: input.supplierName ?? null,
          notes: input.notes ?? null,
          idempotencyKey: input.idempotencyKey,
          createdByUserId: userId,
        },
        select: StockService.MOVEMENT_SELECT,
      }),
    ])

    return { idempotent: false, movement: created }
  }

  // ─── adjust ─────────────────────────────────────────────────

  async adjust(
    variantId: string,
    userId: string,
    boutiqueId: string,
    input: AdjustInput,
  ) {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, boutiqueId, deletedAt: null },
      select: {
        id: true,
        productId: true,
        onHandQuantity: true,
        committedQuantity: true,
        stockQuantity: true,
      },
    })

    if (!variant) throw new NotFoundError('Variant not found.')

    if (input.newOnHandQuantity < variant.committedQuantity) {
      throw new BadRequestError(
        `Stock ne peut pas être inférieur aux commandes réservées (${variant.committedQuantity}).`,
      )
    }

    const existing = await this.prisma.stockMovement.findFirst({
      where: { variantId, idempotencyKey: input.idempotencyKey, boutiqueId },
      select: StockService.MOVEMENT_SELECT,
    })
    if (existing) return { idempotent: true, movement: existing }

    const stockBefore = variant.onHandQuantity
    const delta = input.newOnHandQuantity - stockBefore
    const stockAfter = input.newOnHandQuantity
    const legacyAfter = variant.stockQuantity + delta

    const [, created] = await this.prisma.$transaction([
      this.prisma.$executeRaw`
        UPDATE product_variants
        SET on_hand_quantity = ${stockAfter},
            stock_quantity   = ${legacyAfter},
            updated_at = NOW()
        WHERE id = ${variantId}::uuid
          AND boutique_id = ${boutiqueId}::uuid
      `,
      this.prisma.stockMovement.create({
        data: {
          boutiqueId,
          productId: variant.productId,
          variantId,
          type: 'ADJUSTMENT',
          reasonCode: input.reasonCode,
          quantityChange: delta,
          stockBefore,
          stockAfter,
          referenceType: 'MANUAL_ADJUSTMENT',
          notes: input.notes ?? null,
          photoUrl: input.photoUrl ?? null,
          idempotencyKey: input.idempotencyKey,
          createdByUserId: userId,
        },
        select: StockService.MOVEMENT_SELECT,
      }),
    ])

    return { idempotent: false, movement: created }
  }

  // ─── getMovements ────────────────────────────────────────────

  async getMovements(
    variantId: string,
    boutiqueId: string,
    filters: MovementFilters,
  ) {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, boutiqueId, deletedAt: null },
      select: { id: true },
    })
    if (!variant) throw new NotFoundError('Variant not found.')

    const where: Record<string, unknown> = { variantId, boutiqueId }
    if (filters.types?.length) where.type = { in: filters.types }
    if (filters.reasonCodes?.length) where.reasonCode = { in: filters.reasonCodes }

    const createdAtFilter: Record<string, Date> = {}
    if (filters.from) createdAtFilter.gte = filters.from
    if (filters.to) createdAtFilter.lte = filters.to
    if (filters.cursor) createdAtFilter.lt = this.decodeCursor(filters.cursor)
    if (Object.keys(createdAtFilter).length) where.createdAt = createdAtFilter

    const rows = await this.prisma.stockMovement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: filters.limit + 1,
      select: StockService.MOVEMENT_SELECT,
    })

    const hasMore = rows.length > filters.limit
    const page = hasMore ? rows.slice(0, filters.limit) : rows
    const nextCursor = hasMore
      ? this.encodeCursor(page[page.length - 1]!.createdAt)
      : null

    return { data: page, nextCursor, hasMore }
  }

  // ─── Stock reports ───────────────────────────────────────────

  async getStockValue(boutiqueId: string) {
    const rows = await this.prisma.$queryRaw<
      { product_id: string; product_name: string; total_units: number; total_value: number }[]
    >`
      SELECT
        p.id                                          AS product_id,
        p.name                                        AS product_name,
        SUM(pv.on_hand_quantity)::int                 AS total_units,
        SUM(pv.on_hand_quantity *
          COALESCE(pv.current_avg_cost_millimes,
                   p.base_cost_price, 0))::int        AS total_value
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      WHERE pv.boutique_id = ${boutiqueId}::uuid
        AND pv.deleted_at IS NULL
        AND pv.is_active = true
        AND p.deleted_at IS NULL
      GROUP BY p.id, p.name
      ORDER BY total_value DESC
    `

    const grandTotalUnits = rows.reduce((s, r) => s + Number(r.total_units), 0)
    const grandTotalValue = rows.reduce((s, r) => s + Number(r.total_value), 0)

    return {
      grandTotalUnits,
      grandTotalValueMillimes: grandTotalValue,
      topProducts: rows.slice(0, 10).map((r) => ({
        productId: r.product_id,
        productName: r.product_name,
        totalUnits: Number(r.total_units),
        totalValueMillimes: Number(r.total_value),
      })),
    }
  }

  async getLowStock(boutiqueId: string) {
    const rows = await this.prisma.$queryRaw<
      {
        variant_id: string
        sku: string
        product_name: string
        on_hand: number
        threshold: number
        available: number
      }[]
    >`
      SELECT
        pv.id                                               AS variant_id,
        pv.sku,
        p.name                                              AS product_name,
        pv.on_hand_quantity                                 AS on_hand,
        COALESCE(pv.low_stock_threshold,
                 sas.threshold, 5)                          AS threshold,
        (pv.on_hand_quantity - pv.committed_quantity)::int  AS available
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      LEFT JOIN LATERAL (
        SELECT threshold FROM stock_alert_settings
        WHERE variant_id = pv.id AND boutique_id = ${boutiqueId}::uuid
          AND is_active = true
        LIMIT 1
      ) sas ON true
      WHERE pv.boutique_id = ${boutiqueId}::uuid
        AND pv.deleted_at IS NULL
        AND pv.is_active = true
        AND p.deleted_at IS NULL
        AND (pv.on_hand_quantity - pv.committed_quantity)
              <= COALESCE(pv.low_stock_threshold, sas.threshold, 5)
      ORDER BY available ASC
    `

    return rows.map((r) => ({
      variantId: r.variant_id,
      sku: r.sku,
      productName: r.product_name,
      onHandQuantity: Number(r.on_hand),
      availableQuantity: Number(r.available),
      threshold: Number(r.threshold),
    }))
  }

  async getDeadStock(
    boutiqueId: string,
    dormantDays: number,
    cursor?: string,
    limit = 20,
  ) {
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - dormantDays)

    const cursorDate = cursor ? this.decodeCursor(cursor) : null

    const rows = await this.prisma.$queryRaw<
      {
        variant_id: string
        sku: string
        product_name: string
        on_hand: number
        last_sale_at: Date | null
        created_at: Date
      }[]
    >`
      SELECT
        pv.id              AS variant_id,
        pv.sku,
        p.name             AS product_name,
        pv.on_hand_quantity AS on_hand,
        MAX(sm.created_at) FILTER (WHERE sm.type = 'SALE') AS last_sale_at,
        pv.created_at
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      LEFT JOIN stock_movements sm
        ON sm.variant_id = pv.id AND sm.boutique_id = ${boutiqueId}::uuid
      WHERE pv.boutique_id = ${boutiqueId}::uuid
        AND pv.deleted_at IS NULL
        AND pv.is_active = true
        AND p.deleted_at IS NULL
        AND pv.on_hand_quantity > 0
        AND pv.created_at < ${cutoff}
        AND (${cursorDate}::timestamptz IS NULL OR pv.created_at < ${cursorDate}::timestamptz)
      GROUP BY pv.id, p.name
      HAVING MAX(sm.created_at) FILTER (WHERE sm.type = 'SALE') < ${cutoff}
          OR MAX(sm.created_at) FILTER (WHERE sm.type = 'SALE') IS NULL
      ORDER BY pv.created_at DESC
      LIMIT ${limit + 1}
    `

    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows
    const nextCursor = hasMore
      ? this.encodeCursor(page[page.length - 1]!.created_at)
      : null

    return {
      data: page.map((r) => ({
        variantId: r.variant_id,
        sku: r.sku,
        productName: r.product_name,
        onHandQuantity: Number(r.on_hand),
        lastSaleAt: r.last_sale_at ?? null,
        dormantDays,
      })),
      nextCursor,
      hasMore,
    }
  }

  // ─── Shrinkage ───────────────────────────────────────────────
  // Loss-bucket outflows (damage, theft, recount discrepancies).
  // Same shape as off-sale-outflow, different type filter.
  // Cost approximated using current WAC; not WAC at time of movement.
  // Acceptable for V1 — shrinkage/off-sale reports are directional,
  // not accounting-grade. Tracked for revisiting if finance team
  // requests precise historical costs.

  async getShrinkage(boutiqueId: string, from?: Date, to?: Date) {
    const fromDate = from ?? new Date(0)
    const toDate = to ?? new Date()

    const byReason = await this.prisma.$queryRaw<
      { reason_label: string; units: number; amount: number }[]
    >`
      SELECT
        sm.type AS reason_label,
        SUM(ABS(sm.quantity_change))::int AS units,
        SUM(ABS(sm.quantity_change) *
          COALESCE(sm.cost_per_unit_millimes,
                   pv.current_avg_cost_millimes,
                   p.base_cost_price, 0))::int AS amount
      FROM stock_movements sm
      JOIN product_variants pv ON pv.id = sm.variant_id
      JOIN products p ON p.id = sm.product_id
      WHERE sm.boutique_id = ${boutiqueId}::uuid
        AND sm.type IN ('DAMAGE','THEFT','RECOUNT')
        AND sm.created_at >= ${fromDate}
        AND sm.created_at <= ${toDate}
      GROUP BY sm.type
      ORDER BY amount DESC
    `

    const byProduct = await this.prisma.$queryRaw<
      {
        product_id: string
        product_name: string
        reason_label: string
        units: number
        amount: number
      }[]
    >`
      SELECT
        p.id   AS product_id,
        p.name AS product_name,
        sm.type AS reason_label,
        SUM(ABS(sm.quantity_change))::int AS units,
        SUM(ABS(sm.quantity_change) *
          COALESCE(sm.cost_per_unit_millimes,
                   pv.current_avg_cost_millimes,
                   p.base_cost_price, 0))::int AS amount
      FROM stock_movements sm
      JOIN product_variants pv ON pv.id = sm.variant_id
      JOIN products p ON p.id = sm.product_id
      WHERE sm.boutique_id = ${boutiqueId}::uuid
        AND sm.type IN ('DAMAGE','THEFT','RECOUNT')
        AND sm.created_at >= ${fromDate}
        AND sm.created_at <= ${toDate}
      GROUP BY p.id, p.name, sm.type
      ORDER BY amount DESC
    `

    const totalUnits = byReason.reduce((s, r) => s + Number(r.units), 0)
    const totalAmount = byReason.reduce((s, r) => s + Number(r.amount), 0)

    return {
      byReason: byReason.map((r) => ({
        reasonLabel: r.reason_label,
        units: Number(r.units),
        amount: Number(r.amount),
      })),
      byProduct: byProduct.map((r) => ({
        productId: r.product_id,
        productName: r.product_name,
        reasonLabel: r.reason_label,
        units: Number(r.units),
        amount: Number(r.amount),
      })),
      totalUnits,
      totalAmount,
    }
  }

  // ─── Off-sale outflow ────────────────────────────────────────
  // Goodwill/personal outflows (gifts, personal use, samples).
  // Distinct from shrinkage (DAMAGE/THEFT/RECOUNT) — same shape,
  // different type filter.
  // Cost approximated using current WAC; not WAC at time of movement.
  // Acceptable for V1 — shrinkage/off-sale reports are directional,
  // not accounting-grade. Tracked for revisiting if finance team
  // requests precise historical costs.

  async getOffSaleOutflow(
    boutiqueId: string,
    from?: Date,
    to?: Date,
  ) {
    const fromDate = from ?? new Date(0)
    const toDate = to ?? new Date()

    const byReason = await this.prisma.$queryRaw<
      { reason_label: string; units: number; amount: number }[]
    >`
      SELECT
        sm.type AS reason_label,
        SUM(ABS(sm.quantity_change))::int AS units,
        SUM(ABS(sm.quantity_change) *
          COALESCE(sm.cost_per_unit_millimes,
                   pv.current_avg_cost_millimes,
                   p.base_cost_price, 0))::int AS amount
      FROM stock_movements sm
      JOIN product_variants pv ON pv.id = sm.variant_id
      JOIN products p ON p.id = sm.product_id
      WHERE sm.boutique_id = ${boutiqueId}::uuid
        AND sm.type IN ('MARKETING_GIFT','PERSONAL_USE','SAMPLE')
        AND sm.created_at >= ${fromDate}
        AND sm.created_at <= ${toDate}
      GROUP BY sm.type
      ORDER BY amount DESC
    `

    const byProduct = await this.prisma.$queryRaw<
      {
        product_id: string
        product_name: string
        reason_label: string
        units: number
        amount: number
      }[]
    >`
      SELECT
        p.id   AS product_id,
        p.name AS product_name,
        sm.type AS reason_label,
        SUM(ABS(sm.quantity_change))::int AS units,
        SUM(ABS(sm.quantity_change) *
          COALESCE(sm.cost_per_unit_millimes,
                   pv.current_avg_cost_millimes,
                   p.base_cost_price, 0))::int AS amount
      FROM stock_movements sm
      JOIN product_variants pv ON pv.id = sm.variant_id
      JOIN products p ON p.id = sm.product_id
      WHERE sm.boutique_id = ${boutiqueId}::uuid
        AND sm.type IN ('MARKETING_GIFT','PERSONAL_USE','SAMPLE')
        AND sm.created_at >= ${fromDate}
        AND sm.created_at <= ${toDate}
      GROUP BY p.id, p.name, sm.type
      ORDER BY amount DESC
    `

    const totalUnits = byReason.reduce((s, r) => s + Number(r.units), 0)
    const totalAmount = byReason.reduce((s, r) => s + Number(r.amount), 0)

    return {
      byReason: byReason.map((r) => ({
        reasonLabel: r.reason_label,
        units: Number(r.units),
        amount: Number(r.amount),
      })),
      byProduct: byProduct.map((r) => ({
        productId: r.product_id,
        productName: r.product_name,
        reasonLabel: r.reason_label,
        units: Number(r.units),
        amount: Number(r.amount),
      })),
      totalUnits,
      totalAmount,
    }
  }

  // ─── Best sellers ────────────────────────────────────────────
  // Top products by units sold within date range. Revenue computed
  // from order_items.unit_price * quantity, excluding cancelled and
  // pending orders.

  async getBestSellers(
    boutiqueId: string,
    from?: Date,
    to?: Date,
    limit = 5,
  ) {
    const fromDate = from ?? new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    const toDate = to ?? new Date()

    const rows = await this.prisma.$queryRaw<
      {
        product_id: string
        product_name: string
        units_sold: number
        revenue: number
      }[]
    >`
      SELECT
        p.id   AS product_id,
        p.name AS product_name,
        SUM(oi.quantity - oi.returned_quantity)::int                AS units_sold,
        SUM((oi.quantity - oi.returned_quantity) * oi.unit_price)::int AS revenue
      FROM order_items oi
      JOIN orders o   ON o.id = oi.order_id
      JOIN products p ON p.id = oi.product_id
      WHERE o.boutique_id = ${boutiqueId}::uuid
        AND o.deleted_at IS NULL
        AND o.status NOT IN ('CANCELLED','PENDING')
        AND p.deleted_at IS NULL
        AND o.created_at >= ${fromDate}
        AND o.created_at <= ${toDate}
      GROUP BY p.id, p.name
      HAVING SUM(oi.quantity - oi.returned_quantity) > 0
      ORDER BY units_sold DESC
      LIMIT ${limit}
    `

    return rows.map((r) => ({
      productId: r.product_id,
      productName: r.product_name,
      unitsSold: Number(r.units_sold),
      revenue: Number(r.revenue),
    }))
  }

  // ─── Slow movers ─────────────────────────────────────────────
  // Bottom products by units sold within date range. Includes
  // products with zero sales (LEFT JOIN). unitsRemaining is the
  // current on-hand sum across active variants.

  async getSlowMovers(
    boutiqueId: string,
    from?: Date,
    to?: Date,
    limit = 5,
  ) {
    const fromDate = from ?? new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    const toDate = to ?? new Date()

    const rows = await this.prisma.$queryRaw<
      {
        product_id: string
        product_name: string
        units_sold: number
        units_remaining: number
      }[]
    >`
      SELECT
        p.id   AS product_id,
        p.name AS product_name,
        COALESCE(SUM(
          CASE
            WHEN o.status NOT IN ('CANCELLED','PENDING')
              AND o.deleted_at IS NULL
              AND o.created_at BETWEEN ${fromDate} AND ${toDate}
            THEN (oi.quantity - oi.returned_quantity) ELSE 0
          END
        ), 0)::int AS units_sold,
        COALESCE((
          SELECT SUM(pv.on_hand_quantity)::int
          FROM product_variants pv
          WHERE pv.product_id = p.id
            AND pv.deleted_at IS NULL
            AND pv.is_active = true
        ), 0)::int AS units_remaining
      FROM products p
      LEFT JOIN order_items oi ON oi.product_id = p.id
      LEFT JOIN orders o       ON o.id = oi.order_id
                              AND o.boutique_id = ${boutiqueId}::uuid
      WHERE p.boutique_id = ${boutiqueId}::uuid
        AND p.deleted_at IS NULL
        AND p.is_active = true
      GROUP BY p.id, p.name
      ORDER BY units_sold ASC, units_remaining DESC
      LIMIT ${limit}
    `

    return rows.map((r) => ({
      productId: r.product_id,
      productName: r.product_name,
      unitsSold: Number(r.units_sold),
      unitsRemaining: Number(r.units_remaining),
    }))
  }

  // ─── Low-stock movements ─────────────────────────────────────
  // Recent movements affecting variants that are CURRENTLY low-stock.
  // Drives the "Mouvements stock bas" tab on the Stats screen — gives
  // sellers context on what just happened to the variants now alerting.

  async getLowStockMovements(boutiqueId: string, limit = 50) {
    const rows = await this.prisma.stockMovement.findMany({
      where: {
        boutiqueId,
        variant: {
          deletedAt: null,
          isActive: true,
          AND: [
            // Currently low-stock: available <= effective threshold.
            // Handled via raw filter below (Prisma can't express the
            // computed comparison cleanly).
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: limit * 3,
      select: StockService.MOVEMENT_SELECT,
    })

    // Post-filter to "currently low-stock" via a single query of
    // current variant state — keeps the SQL simple and lets Prisma
    // type-check the movement select.
    const variantIds = Array.from(new Set(rows.map((r) => r.variantId)))
    if (variantIds.length === 0) return []

    const lowStockVariantIds = await this.prisma.$queryRaw<
      { id: string }[]
    >`
      SELECT pv.id
      FROM product_variants pv
      LEFT JOIN LATERAL (
        SELECT threshold FROM stock_alert_settings
        WHERE variant_id = pv.id AND boutique_id = ${boutiqueId}::uuid
          AND is_active = true
        LIMIT 1
      ) sas ON true
      WHERE pv.boutique_id = ${boutiqueId}::uuid
        AND pv.id IN (${Prisma.join(variantIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND (pv.on_hand_quantity - pv.committed_quantity)
              <= COALESCE(pv.low_stock_threshold, sas.threshold, 5)
    `

    const allowed = new Set(lowStockVariantIds.map((r) => r.id))
    return rows.filter((r) => allowed.has(r.variantId)).slice(0, limit)
  }

  async getStockSettings(boutiqueId: string) {
    const settings = await this.prisma.boutiqueStockSetting.findFirst({
      where: { boutiqueId },
    })
    if (!settings) throw new NotFoundError('Stock settings not found.')
    return settings
  }

  async updateStockSettings(
    boutiqueId: string,
    input: {
      defaultLowStockThreshold?: number | undefined
      backorderEnabledDefault?: boolean | undefined
      deadStockDays?: number | undefined
    },
  ) {
    const existing = await this.prisma.boutiqueStockSetting.findFirst({
      where: { boutiqueId },
      select: { id: true },
    })
    if (!existing) throw new NotFoundError('Stock settings not found.')

    return this.prisma.boutiqueStockSetting.update({
      where: { id: existing.id },
      data: {
        ...(input.defaultLowStockThreshold !== undefined && {
          defaultLowStockThreshold: input.defaultLowStockThreshold,
        }),
        ...(input.backorderEnabledDefault !== undefined && {
          backorderEnabledDefault: input.backorderEnabledDefault,
        }),
        ...(input.deadStockDays !== undefined && {
          deadStockDays: input.deadStockDays,
        }),
      },
    })
  }
}
