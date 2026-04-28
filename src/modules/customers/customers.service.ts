import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { BadRequestError, NotFoundError } from '../../utils/errors'
import {
  MIN_ORDERS_FOR_PREDICTION,
  MIN_ORDERS_FOR_RETURN_FLAG,
  HIGH_RETURN_RATE_THRESHOLD,
  SEARCH_RESULT_LIMIT,
} from './customers.types'
import type {
  ListCustomersQuery,
  SearchCustomersInput,
  UpdateCustomerInput,
  ListCustomerOrdersQuery,
} from './customers.schema'

export class CustomerService {
  constructor(private prisma: ExtendedPrismaClient) {}

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private decodeCursor(cursor: string): string {
    return Buffer.from(cursor, 'base64').toString('utf-8')
  }

  private encodeCursor(value: string): string {
    return Buffer.from(value).toString('base64')
  }

  private resolveDefaultDiscount(customer: {
    defaultDiscountAmount: number
    defaultDiscountExpiresAt: Date | null
  }): number {
    if (!customer.defaultDiscountExpiresAt) return customer.defaultDiscountAmount
    if (new Date() > customer.defaultDiscountExpiresAt) return 0
    return customer.defaultDiscountAmount
  }

  private isPhoneQuery(query: string): boolean {
    // Looks like a phone if mostly digits after stripping +/spaces
    const stripped = query.replace(/[\s+\-().]/g, '')
    return /^\d+$/.test(stripped)
  }

  // ─── List ──────────────────────────────────────────────────────────────────

  async list(userId: string, boutiqueId: string, query: ListCustomersQuery) {
    const { limit, q } = query

    // Fetch customers with search filter
    const whereClause: any = {
      userId,
      boutiqueId,
      deletedAt: null,
    }

    if (q) {
      if (this.isPhoneQuery(q)) {
        const normalized = `+216${q.replace(/[\s+\-().]/g, '')}%`
        whereClause.phone = { startsWith: normalized }
      } else {
        whereClause.name = { contains: q, mode: 'insensitive' }
      }
    }

    const customers = await this.prisma.customer.findMany({
      where: whereClause,
      orderBy: [{ createdAt: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        name: true,
        phone: true,
        city: true,
        governorate: true,
        segment: true,
        defaultDiscountAmount: true,
        defaultDiscountExpiresAt: true,
        createdAt: true,
      },
    })

    const hasMore = customers.length > limit
    const page = hasMore ? customers.slice(0, limit) : customers

    if (page.length === 0) {
      return { data: [], nextCursor: null, hasMore: false }
    }

    // Fetch stats for all customers in one query
    const customerIds = page.map(c => c.id)
    const statsRows = await this.prisma.$queryRaw<any[]>`
      SELECT
        o.customer_id,
        COUNT(DISTINCT o.id)                                    AS total_orders,
        COALESCE(SUM(o.total_revenue - o.discount_amount), 0)  AS total_spent,
        MAX(o.created_at)                                       AS last_order_date,
        COALESCE(
          SUM(ret.qty)::FLOAT / NULLIF(SUM(oi.quantity), 0), 0
        )                                                       AS return_rate
      FROM orders o
      JOIN order_items oi ON oi.order_id = o.id
      LEFT JOIN (
        SELECT r.order_item_id, SUM(r.quantity_returned) AS qty
        FROM returns r WHERE r.status = 'APPROVED'
        GROUP BY r.order_item_id
      ) ret ON ret.order_item_id = oi.id
      WHERE o.customer_id = ANY(${customerIds}::uuid[])
        AND o.boutique_id = ${boutiqueId}::uuid
        AND o.status != 'CANCELLED'
        AND o.deleted_at IS NULL
      GROUP BY o.customer_id
    `

    // Map stats by customer id
    const statsMap = new Map(statsRows.map(s => [s.customer_id, s]))

    const data = page.map(c => {
      const stats = statsMap.get(c.id)
      const totalOrders = Number(stats?.total_orders ?? 0)
      const returnRate = Number(stats?.return_rate ?? 0)

      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        city: c.city,
        governorate: c.governorate,
        segment: c.segment,
        defaultDiscountAmount: this.resolveDefaultDiscount({
          defaultDiscountAmount: c.defaultDiscountAmount,
          defaultDiscountExpiresAt: c.defaultDiscountExpiresAt,
        }),
        defaultDiscountExpiresAt: c.defaultDiscountExpiresAt,
        totalOrders,
        totalSpent: Number(stats?.total_spent ?? 0),
        lastOrderDate: stats?.last_order_date ?? null,
        hasHighReturnRate:
          totalOrders >= MIN_ORDERS_FOR_RETURN_FLAG
            ? returnRate > HIGH_RETURN_RATE_THRESHOLD
            : false,
        createdAt: c.createdAt,
      }
    })

    const nextCursor = hasMore
      ? this.encodeCursor(page[page.length - 1].createdAt.toISOString())
      : null

    return { data, nextCursor, hasMore }
  }

  // ─── Search (auto-fill) ────────────────────────────────────────────────────

  async search(userId: string, boutiqueId: string, input: SearchCustomersInput) {
    const { query } = input

    let customers: any[]

    if (this.isPhoneQuery(query)) {
      // Phone prefix search — uses idx_customers_user_phone (indexed, fast)
      const normalized = `+216${query.replace(/[\s+\-().]/g, '')}%`
      customers = await this.prisma.$queryRaw<any[]>`
        SELECT
          id, name, phone, address, city, governorate,
          default_discount_amount, default_discount_expires_at
        FROM customers
        WHERE user_id = ${userId}::uuid
          AND boutique_id = ${boutiqueId}::uuid
          AND phone LIKE ${normalized}
          AND deleted_at IS NULL
        ORDER BY name ASC
        LIMIT ${SEARCH_RESULT_LIMIT}
      `
    } else {
      // Name search — ILIKE with hard LIMIT cap
      customers = await this.prisma.$queryRaw<any[]>`
        SELECT
          id, name, phone, address, city, governorate,
          default_discount_amount, default_discount_expires_at
        FROM customers
        WHERE user_id = ${userId}::uuid
          AND boutique_id = ${boutiqueId}::uuid
          AND name ILIKE ${'%' + query + '%'}
          AND deleted_at IS NULL
        ORDER BY name ASC
        LIMIT ${SEARCH_RESULT_LIMIT}
      `
    }

    return customers.map(c => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      address: c.address,
      city: c.city,
      governorate: c.governorate,
      defaultDiscountAmount: this.resolveDefaultDiscount({
        defaultDiscountAmount: Number(c.default_discount_amount),
        defaultDiscountExpiresAt: c.default_discount_expires_at,
      }),
      defaultDiscountExpiresAt: c.default_discount_expires_at,
    }))
  }

  // ─── Get by ID ─────────────────────────────────────────────────────────────

  async getById(customerId: string, userId: string, boutiqueId: string) {
    // Ownership enforced via userId + boutiqueId in WHERE
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, userId, boutiqueId, deletedAt: null },
    })

    if (!customer) throw new NotFoundError('Customer not found.')

    // Compute stats in single raw query
    const statsResult = await this.prisma.$queryRaw<any[]>`
      SELECT
        COUNT(DISTINCT o.id)                                    AS total_orders,
        COALESCE(SUM(o.total_revenue - o.discount_amount), 0)  AS total_spent,
        ROUND(
          COALESCE(SUM(o.total_revenue - o.discount_amount), 0)::NUMERIC
          / NULLIF(COUNT(DISTINCT o.id), 0), 0
        )                                                       AS avg_order_value,
        MAX(o.created_at)                                       AS last_order_date,
        MIN(o.created_at)                                       AS first_order_date,
        COALESCE(
          SUM(ret.qty)::FLOAT / NULLIF(SUM(oi.quantity), 0), 0
        )                                                       AS return_rate
      FROM orders o
      JOIN order_items oi ON oi.order_id = o.id
      LEFT JOIN (
        SELECT r.order_item_id, SUM(r.quantity_returned) AS qty
        FROM returns r WHERE r.status = 'APPROVED'
        GROUP BY r.order_item_id
      ) ret ON ret.order_item_id = oi.id
      WHERE o.customer_id = ${customerId}::uuid
        AND o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND o.status != 'CANCELLED'
        AND o.deleted_at IS NULL
    `

    const raw = statsResult[0]
    const totalOrders = Number(raw.total_orders)
    const totalSpent = Number(raw.total_spent)
    const avgOrderValue = Number(raw.avg_order_value)
    const returnRate = Number(raw.return_rate)
    const lastOrderDate = raw.last_order_date as Date | null
    const firstOrderDate = raw.first_order_date as Date | null

    // Days since last order
    const daysSinceLastOrder = lastOrderDate
      ? Math.floor((Date.now() - lastOrderDate.getTime()) / (1000 * 60 * 60 * 24))
      : null

    // Avg days between orders — only if 4+ orders
    let avgDaysBetweenOrders: number | null = null
    let predictedNextOrderDate: Date | null = null

    if (totalOrders >= MIN_ORDERS_FOR_PREDICTION) {
      const dates = await this.prisma.$queryRaw<{ created_at: Date }[]>`
        SELECT created_at FROM orders
        WHERE customer_id = ${customerId}::uuid
          AND user_id = ${userId}::uuid
          AND boutique_id = ${boutiqueId}::uuid
          AND status != 'CANCELLED'
          AND deleted_at IS NULL
        ORDER BY created_at ASC
      `

      const gaps: number[] = []
      for (let i = 1; i < dates.length; i++) {
        const diffMs = dates[i].created_at.getTime() - dates[i - 1].created_at.getTime()
        gaps.push(diffMs / (1000 * 60 * 60 * 24))
      }

      avgDaysBetweenOrders = Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)

      if (lastOrderDate) {
        predictedNextOrderDate = new Date(lastOrderDate)
        predictedNextOrderDate.setDate(predictedNextOrderDate.getDate() + avgDaysBetweenOrders)
      }
    }

    // Return rate flag — only if 5+ orders
    const hasHighReturnRate = totalOrders >= MIN_ORDERS_FOR_RETURN_FLAG
      ? returnRate > HIGH_RETURN_RATE_THRESHOLD
      : false

    // Last 3 distinct products ordered
    const lastProducts = await this.prisma.$queryRaw<any[]>`
      SELECT DISTINCT ON (oi.product_id)
        oi.product_id,
        oi.product_name,
        oi.variant_attributes,
        o.created_at AS last_ordered_at,
        EXISTS(
          SELECT 1 FROM product_variants pv
          WHERE pv.product_id = oi.product_id
            AND pv.stock_quantity > 0
            AND pv.is_active = true
            AND pv.deleted_at IS NULL
        ) AS in_stock
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.customer_id = ${customerId}::uuid
        AND o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND o.status != 'CANCELLED'
        AND o.deleted_at IS NULL
      ORDER BY oi.product_id, o.created_at DESC
      LIMIT 3
    `

    return {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      address: customer.address,
      city: customer.city,
      governorate: customer.governorate,
      notes: customer.notes,
      tags: customer.tags,
      segment: customer.segment,
      defaultDiscountAmount: this.resolveDefaultDiscount(customer),
      defaultDiscountExpiresAt: customer.defaultDiscountExpiresAt,
      createdAt: customer.createdAt,
      stats: {
        totalOrders,
        totalSpent,
        avgOrderValue,
        firstOrderDate,
        lastOrderDate,
        returnRate: totalOrders >= MIN_ORDERS_FOR_RETURN_FLAG ? returnRate : null,
        hasHighReturnRate,
        avgDaysBetweenOrders,
        predictedNextOrderDate,
        daysSinceLastOrder,
      },
      lastProducts: lastProducts.map(p => ({
        productId: p.product_id,
        productName: p.product_name,
        variantAttributes: p.variant_attributes,
        lastOrderedAt: p.last_ordered_at,
        inStock: p.in_stock,
      })),
    }
  }

  // ─── Update ────────────────────────────────────────────────────────────────

  async update(customerId: string, userId: string, boutiqueId: string, input: UpdateCustomerInput) {
    // Ownership enforced via userId + boutiqueId in WHERE
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, userId, boutiqueId, deletedAt: null },
    })

    if (!customer) throw new NotFoundError('Customer not found.')

    // Validate discount expiry is future date
    if (input.defaultDiscountExpiresAt) {
      const expiryDate = new Date(input.defaultDiscountExpiresAt)
      if (expiryDate <= new Date()) {
        throw new BadRequestError('Discount expiry date must be in the future.')
      }
    }

    const updated = await this.prisma.customer.update({
      where: { id: customerId },
      data: {
        ...(input.notes !== undefined && { notes: input.notes }),
        ...(input.defaultDiscountAmount !== undefined && {
          defaultDiscountAmount: input.defaultDiscountAmount,
        }),
        ...('defaultDiscountExpiresAt' in input && {
          defaultDiscountExpiresAt: input.defaultDiscountExpiresAt
            ? new Date(input.defaultDiscountExpiresAt)
            : null,
        }),
      },
    })

    return {
      id: updated.id,
      name: updated.name,
      phone: updated.phone,
      notes: updated.notes,
      defaultDiscountAmount: this.resolveDefaultDiscount(updated),
      defaultDiscountExpiresAt: updated.defaultDiscountExpiresAt,
      updatedAt: updated.updatedAt,
    }
  }

  // ─── Customer Orders ───────────────────────────────────────────────────────

  async getOrders(
    customerId: string,
    userId: string,
    boutiqueId: string,
    query: ListCustomerOrdersQuery
  ) {
    // Verify customer belongs to user + boutique
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, userId, boutiqueId, deletedAt: null },
    })

    if (!customer) throw new NotFoundError('Customer not found.')

    const { limit, cursor } = query

    const where: any = {
      customerId,
      userId,
      boutiqueId,
      deletedAt: null,
    }

    if (cursor) {
      where.createdAt = { lt: new Date(this.decodeCursor(cursor)) }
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
        discountAmount: true,
        totalCost: true,
        shippingCost: true,
        adSpend: true,
        createdAt: true,
        _count: { select: { items: true } },
      },
    })

    const hasMore = orders.length > limit
    const page = hasMore ? orders.slice(0, limit) : orders

    const data = page.map(o => {
      const netRevenue = o.totalRevenue - o.discountAmount
      const orderProfit = netRevenue - o.totalCost - o.shippingCost - o.adSpend

      return {
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        grossRevenue: o.totalRevenue,
        discountAmount: o.discountAmount,
        netRevenue,
        orderProfit,
        itemCount: o._count.items,
        createdAt: o.createdAt,
      }
    })

    const nextCursor = hasMore
      ? this.encodeCursor(page[page.length - 1].createdAt.toISOString())
      : null

    return { data, nextCursor, hasMore }
  }
}