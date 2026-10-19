import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { BadRequestError } from '../../utils/errors'
import {
  startOfDayTunisia,
  endOfDayTunisia,
  startOfWeekTunisia,
  endOfWeekTunisia,
  startOfMonthTunisia,
  endOfMonthTunisia,
} from '../../utils/datetime'
import type { ResolvedPeriod, ProfitSummaryData, TrendGranularity } from './profit.types'
import type { ProfitQuery } from './profit.schema'

export class ProfitService {
  constructor(private prisma: ExtendedPrismaClient) {}

  // ─── Period resolution ────────────────────────────────────────────────────

  resolvePeriod(query: ProfitQuery): ResolvedPeriod {
    const now = new Date()

    if (query.period === 'today' || (!query.period && !query.from && !query.to)) {
      return { from: startOfDayTunisia(now), to: endOfDayTunisia(now), label: 'Today' }
    }

    if (query.period === 'week') {
      return { from: startOfWeekTunisia(now), to: endOfDayTunisia(now), label: 'This Week' }
    }

    if (query.period === 'month') {
      return {
        from: startOfMonthTunisia(now),
        to: endOfDayTunisia(now),
        label: now.toLocaleString('en-US', {
          month: 'long',
          year: 'numeric',
          timeZone: 'Africa/Tunis',
        }),
      }
    }

    // Custom range
    if (!query.from || !query.to) {
      throw new BadRequestError(
        'Both from and to are required for custom range.'
      )
    }

    const from = new Date(query.from)
    const to = new Date(query.to)

    if (from > to) {
      throw new BadRequestError('Start date must be before end date.')
    }

    const diffDays = Math.ceil((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24))
    if (diffDays > 365) {
      throw new BadRequestError('Date range cannot exceed 1 year.')
    }

    return { from, to, label: 'Custom Range' }
  }

  /**
   * Compute the comparison period for a "% vs previous" delta.
   *
   * For named periods we want a SEMANTICALLY-MATCHED previous period
   * (vs avril, vs la semaine dernière, vs hier), NOT a sliding window
   * of the same elapsed-so-far duration. The old behaviour compared
   * "month-to-date" against "the same number of days before this
   * month started" — misleading and labeled "vs avril".
   *
   * For custom ranges we keep the sliding-window behaviour: same
   * duration immediately before `period.from`.
   */
  private resolvePreviousPeriod(
    query: ProfitQuery,
    period: ResolvedPeriod,
  ): { from: Date; to: Date } {
    const now = new Date()
    if (query.period === 'today' || (!query.period && !query.from && !query.to)) {
      // yesterday, full Tunisia day
      const yesterday = new Date(now.getTime() - 86400 * 1000)
      return { from: startOfDayTunisia(yesterday), to: endOfDayTunisia(yesterday) }
    }
    if (query.period === 'week') {
      // last full Tunisia week
      const lastWeekRef = new Date(now.getTime() - 7 * 86400 * 1000)
      return {
        from: startOfWeekTunisia(lastWeekRef),
        to: endOfWeekTunisia(lastWeekRef),
      }
    }
    if (query.period === 'month') {
      // last full Tunisia month
      const lastMonthRef = new Date(now)
      lastMonthRef.setMonth(lastMonthRef.getMonth() - 1)
      return {
        from: startOfMonthTunisia(lastMonthRef),
        to: endOfMonthTunisia(lastMonthRef),
      }
    }
    // Custom range — keep the sliding-window contract.
    const durationMs = period.to.getTime() - period.from.getTime()
    const prevTo = new Date(period.from.getTime() - 1)
    const prevFrom = new Date(prevTo.getTime() - durationMs)
    return { from: prevFrom, to: prevTo }
  }

  // ─── Granularity ──────────────────────────────────────────────────────────

  resolveGranularity(from: Date, to: Date): TrendGranularity {
    const diffDays = Math.ceil((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24))
    if (diffDays <= 1) return 'hourly'
    if (diffDays <= 90) return 'daily'
    return 'weekly'
  }

  // ─── Insights ─────────────────────────────────────────────────────────────

  generateInsights(data: ProfitSummaryData): string[] {
    const insights: string[] = []

    if (data.orderCount === 0) {
      insights.push('ما عندكش طلبات في هذه الفترة')
      return insights
    }

    if (data.realProfit < 0) {
      insights.push('🔴 خسرتي في هذه الفترة - راجع التكاليف والإعلانات')
    } else if (data.profitMarginPct < 10) {
      insights.push('⚠️ هامش ربحك منخفض جداً - راجع أسعارك أو تكاليفك')
    } else if (data.profitMarginPct < 20) {
      insights.push('هامش ربحك منخفض - حاول تقلل التكاليف أو ترفع الأسعار')
    } else if (data.profitMarginPct >= 40) {
      insights.push('💪 هامش ربح ممتاز هذه الفترة!')
    }

    if (data.bestProduct) {
      const profitTND = Math.round(data.bestProduct.profit / 1000)
      insights.push(`⭐ أحسن منتج: ${data.bestProduct.name} (${profitTND} دينار ربح)`)
    }

    if (data.adSpend > 0 && data.netRevenue > 0) {
      const roas = data.netRevenue / data.adSpend
      if (roas < 2) {
        insights.push('📉 إعلاناتك مش مربحة - كل دينار مصروف جاب أقل من دينارين')
      } else if (roas >= 5) {
        insights.push(`📈 إعلاناتك ناجحة جداً - كل دينار جاب ${roas.toFixed(1)} دينار`)
      } else {
        insights.push(`📊 كل دينار مصروف في إعلانات جاب ${roas.toFixed(1)} دينار`)
      }
    }

    if (data.totalReturnCost > 0) {
      const returnTND = Math.round(data.totalReturnCost / 1000)
      const returnPct = (data.totalReturnCost / data.grossRevenue) * 100
      if (returnPct > 10) {
        insights.push(`⚠️ المرتجعات كلفتك ${returnTND} دينار - نسبة عالية`)
      } else {
        insights.push(`المرتجعات كلفتك ${returnTND} دينار هذه الفترة`)
      }
    }

    if (data.shippingCost > 0) {
      const shippingTND = Math.round(data.shippingCost / 1000)
      insights.push(`🚚 دفعتي ${shippingTND} دينار توصيل هذه الفترة`)
    }

    return insights.slice(0, 5)
  }

  // ─── Summary ──────────────────────────────────────────────────────────────

  async getSummary(userId: string, boutiqueId: string, query: ProfitQuery) {
    const period = this.resolvePeriod(query)

    // For named periods (today/week/month) compare against the previous
    // SEMANTIC period (yesterday / last full week / last full month).
    // For custom ranges keep the sliding-window behaviour. See
    // resolvePreviousPeriod docblock.
    const prevPeriod = this.resolvePreviousPeriod(query, period)
    const prevPeriodFrom = prevPeriod.from
    const prevPeriodTo = prevPeriod.to

    const prevSummaryRows = await this.prisma.$queryRaw<any[]>`
      SELECT
        COALESCE(SUM(o.total_revenue), 0)      AS gross_revenue,
        COALESCE(SUM(o.discount_amount), 0)    AS total_discount,
        COALESCE(SUM(o.total_cost), 0)         AS product_cost,
        COALESCE(SUM(o.shipping_cost), 0)      AS shipping_cost,
        COALESCE(SUM(o.ad_spend), 0)           AS ad_spend,
        COUNT(DISTINCT o.id)                   AS order_count
      FROM orders o
      WHERE o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND o.status != 'CANCELLED'
        AND o.deleted_at IS NULL
        AND o.created_at BETWEEN ${prevPeriodFrom} AND ${prevPeriodTo}
    `

    const prevReturnRows = await this.prisma.$queryRaw<any[]>`
      SELECT
        COALESCE(SUM(r.refund_amount), 0)         AS total_refunds,
        COALESCE(SUM(r.return_shipping_cost), 0)  AS total_return_shipping
      FROM returns r
      JOIN orders o ON o.id = r.order_id
      WHERE o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND r.status = 'APPROVED'
        AND r.approved_at BETWEEN ${prevPeriodFrom} AND ${prevPeriodTo}
    `

    // Main profit aggregation
    const summaryRows = await this.prisma.$queryRaw<any[]>`
      SELECT
        COALESCE(SUM(o.total_revenue), 0)      AS gross_revenue,
        COALESCE(SUM(o.discount_amount), 0)    AS total_discount,
        COALESCE(SUM(o.total_cost), 0)         AS product_cost,
        COALESCE(SUM(o.shipping_cost), 0)      AS shipping_cost,
        COALESCE(SUM(o.ad_spend), 0)           AS ad_spend,
        COUNT(DISTINCT o.id)                   AS order_count
      FROM orders o
      WHERE o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND o.status != 'CANCELLED'
        AND o.deleted_at IS NULL
        AND o.created_at BETWEEN ${period.from} AND ${period.to}
    `

    // Returns attributed by approval date
    const returnRows = await this.prisma.$queryRaw<any[]>`
      SELECT
        COALESCE(SUM(r.refund_amount), 0)         AS total_refunds,
        COALESCE(SUM(r.return_shipping_cost), 0)  AS total_return_shipping,
        COUNT(r.id)                               AS return_count
      FROM returns r
      JOIN orders o ON o.id = r.order_id
      WHERE o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND r.status = 'APPROVED'
        AND r.approved_at BETWEEN ${period.from} AND ${period.to}
    `

    // Campaign spend (informational only)
    const campaignRows = await this.prisma.$queryRaw<any[]>`
      SELECT COALESCE(SUM(c.total_spend), 0) AS campaign_spend
      FROM ad_campaigns c
      WHERE c.user_id = ${userId}::uuid
        AND c.boutique_id = ${boutiqueId}::uuid
        AND c.start_date <= ${period.to}
        AND (c.end_date IS NULL OR c.end_date >= ${period.from})
    `

    // Best product
    const productRows = await this.prisma.$queryRaw<any[]>`
      SELECT
        oi.product_id,
        MAX(oi.product_name)               AS product_name,
        SUM(oi.unit_price * oi.quantity)
          - SUM(oi.unit_cost * oi.quantity) AS profit
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND o.status != 'CANCELLED'
        AND o.deleted_at IS NULL
        AND o.created_at BETWEEN ${period.from} AND ${period.to}
        AND oi.product_id IS NOT NULL
      GROUP BY oi.product_id
      ORDER BY profit DESC
      LIMIT 1
    `

    const s = summaryRows[0]
    const r = returnRows[0]
    const grossRevenue = Number(s.gross_revenue)
    const totalDiscount = Number(s.total_discount)
    const netRevenue = grossRevenue - totalDiscount
    const productCost = Number(s.product_cost)
    const shippingCost = Number(s.shipping_cost)
    const adSpend = Number(s.ad_spend)
    const totalRefunds = Number(r.total_refunds)
    const totalReturnShipping = Number(r.total_return_shipping)
    const totalReturnCost = totalRefunds + totalReturnShipping
    const realProfit = netRevenue - productCost - shippingCost - adSpend - totalReturnCost
    const profitMarginPct = netRevenue > 0
      ? Math.round((realProfit / netRevenue) * 10000) / 100
      : 0
    const orderCount = Number(s.order_count)
    const returnCount = Number(r.return_count)
    const campaignSpend = Number(campaignRows[0].campaign_spend)

    const bestProduct = productRows.length > 0
      ? { name: productRows[0].product_name, profit: Number(productRows[0].profit) }
      : null

    const summaryData: ProfitSummaryData = {
      grossRevenue,
      totalDiscount,
      netRevenue,
      productCost,
      shippingCost,
      adSpend,
      totalRefunds,
      totalReturnShipping,
      totalReturnCost,
      realProfit,
      profitMarginPct,
      orderCount,
      returnCount,
      campaignSpend,
      bestProduct,
    }

    const ps = prevSummaryRows[0]
    const pr = prevReturnRows[0]
    const prevGrossRevenue = Number(ps.gross_revenue)
    const prevTotalDiscount = Number(ps.total_discount)
    const prevNetRevenue = prevGrossRevenue - prevTotalDiscount
    const prevProductCost = Number(ps.product_cost)
    const prevShippingCost = Number(ps.shipping_cost)
    const prevAdSpend = Number(ps.ad_spend)
    const prevTotalRefunds = Number(pr.total_refunds)
    const prevTotalReturnShipping = Number(pr.total_return_shipping)
    const prevTotalReturnCost = prevTotalRefunds + prevTotalReturnShipping
    const prevRealProfit = prevNetRevenue - prevProductCost - prevShippingCost - prevAdSpend - prevTotalReturnCost
    const prevOrderCount = Number(ps.order_count)

    const revenueChangePercent = prevNetRevenue > 0
      ? Math.round(((netRevenue - prevNetRevenue) / prevNetRevenue) * 100)
      : null

    const profitChangePercent = prevRealProfit !== 0
      ? Math.round(((realProfit - prevRealProfit) / Math.abs(prevRealProfit)) * 100)
      : null

    return {
      period: {
        from: period.from,
        to: period.to,
        label: period.label,
      },
      summary: {
        grossRevenue,
        totalDiscount,
        netRevenue,
        productCost,
        shippingCost,
        adSpend,
        totalRefunds,
        totalReturnShipping,
        totalReturnCost,
        realProfit,
        profitMarginPct,
        orderCount,
        returnCount,
        campaignSpend,
      },
      previousPeriod: {
        grossRevenue: prevGrossRevenue,
        netRevenue: prevNetRevenue,
        realProfit: prevRealProfit,
        orderCount: prevOrderCount,
      },
      changes: {
        revenueChangePercent,
        profitChangePercent,
      },
      insights: this.generateInsights(summaryData),
    }
  }

  // ─── By Product ───────────────────────────────────────────────────────────

  async getByProduct(userId: string, boutiqueId: string, query: ProfitQuery) {
    const period = this.resolvePeriod(query)

    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT
        oi.product_id,
        MAX(oi.product_name)                        AS product_name,
        SUM(oi.quantity)                            AS units_sold,
        COALESCE(SUM(ret.qty), 0)                   AS units_returned,
        SUM(oi.unit_price * oi.quantity)            AS gross_revenue,
        SUM(oi.unit_cost * oi.quantity)             AS product_cost,
        SUM(oi.unit_price * oi.quantity)
          - SUM(oi.unit_cost * oi.quantity)         AS profit,
        ROUND(
          (SUM(oi.unit_price * oi.quantity)
            - SUM(oi.unit_cost * oi.quantity))::NUMERIC
          / NULLIF(SUM(oi.unit_price * oi.quantity), 0) * 100, 2
        )                                           AS profit_margin_pct
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      LEFT JOIN (
        SELECT r.order_item_id, SUM(r.quantity_returned) AS qty
        FROM returns r WHERE r.status = 'APPROVED'
        GROUP BY r.order_item_id
      ) ret ON ret.order_item_id = oi.id
      WHERE o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND o.status != 'CANCELLED'
        AND o.deleted_at IS NULL
        AND o.created_at BETWEEN ${period.from} AND ${period.to}
        AND oi.product_id IS NOT NULL
      GROUP BY oi.product_id
      HAVING SUM(oi.quantity) > 0
      ORDER BY profit DESC
    `

    return {
      period: { from: period.from, to: period.to, label: period.label },
      products: rows.map(r => ({
        productId: r.product_id,
        productName: r.product_name,
        unitsSold: Number(r.units_sold),
        unitsReturned: Number(r.units_returned),
        grossRevenue: Number(r.gross_revenue),
        productCost: Number(r.product_cost),
        profit: Number(r.profit),
        profitMarginPct: Number(r.profit_margin_pct),
      })),
    }
  }

  // ─── Trend ────────────────────────────────────────────────────────────────

  async getTrend(userId: string, boutiqueId: string, query: ProfitQuery) {
    const period = this.resolvePeriod(query)
    const granularity = this.resolveGranularity(period.from, period.to)

    let rows: any[]

    if (granularity === 'hourly') {
      rows = await this.prisma.$queryRaw<any[]>`
        SELECT
          EXTRACT(HOUR FROM o.created_at)::int AS bucket,
          COALESCE(SUM(o.total_revenue), 0) AS gross_revenue,
          COALESCE(SUM(
            o.total_revenue - o.discount_amount
            - o.total_cost - o.shipping_cost - o.ad_spend
          ), 0) AS real_profit,
          COUNT(o.id) AS order_count
        FROM orders o
        WHERE o.user_id = ${userId}::uuid
          AND o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${period.from} AND ${period.to}
        GROUP BY EXTRACT(HOUR FROM o.created_at)::int
        ORDER BY bucket ASC
      `
    } else if (granularity === 'daily') {
      rows = await this.prisma.$queryRaw<any[]>`
        SELECT
          DATE(o.created_at) AS bucket,
          COALESCE(SUM(o.total_revenue), 0) AS gross_revenue,
          COALESCE(SUM(
            o.total_revenue - o.discount_amount
            - o.total_cost - o.shipping_cost - o.ad_spend
          ), 0) AS real_profit,
          COUNT(o.id) AS order_count
        FROM orders o
        WHERE o.user_id = ${userId}::uuid
          AND o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${period.from} AND ${period.to}
        GROUP BY DATE(o.created_at)
        ORDER BY bucket ASC
      `
    } else {
      rows = await this.prisma.$queryRaw<any[]>`
        SELECT
          DATE_TRUNC('week', o.created_at)::date AS bucket,
          COALESCE(SUM(o.total_revenue), 0) AS gross_revenue,
          COALESCE(SUM(
            o.total_revenue - o.discount_amount
            - o.total_cost - o.shipping_cost - o.ad_spend
          ), 0) AS real_profit,
          COUNT(o.id) AS order_count
        FROM orders o
        WHERE o.user_id = ${userId}::uuid
          AND o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${period.from} AND ${period.to}
        GROUP BY DATE_TRUNC('week', o.created_at)::date
        ORDER BY bucket ASC
      `
    }

    // Build full date series with 0-fill for missing periods
    const dataMap = new Map(rows.map(r => {
      const b = r.bucket
      if (b instanceof Date) {
        const y = b.getFullYear()
        const m = String(b.getMonth() + 1).padStart(2, '0')
        const d = String(b.getDate()).padStart(2, '0')
        return [`${y}-${m}-${d}`, r]
      }
      return [String(b), r]
    }))
    const dataPoints = this.buildDateSeries(period.from, period.to, granularity, dataMap)

    return {
      period: { from: period.from, to: period.to, label: period.label },
      granularity,
      dataPoints,
    }
  }

  private buildDateSeries(
    from: Date,
    to: Date,
    granularity: TrendGranularity,
    dataMap: Map<string, any>
  ) {
    const points: any[] = []

    if (granularity === 'hourly') {
      for (let h = 0; h <= 23; h++) {
        const key = String(h)
        const row = dataMap.get(key)
        points.push({
          label: `${h}:00`,
          hour: h,
          grossRevenue: Number(row?.gross_revenue ?? 0),
          realProfit: Number(row?.real_profit ?? 0),
          orderCount: Number(row?.order_count ?? 0),
        })
      }
      return points
    }

    const current = new Date(from)
    current.setHours(0, 0, 0, 0)

    while (current <= to) {
      const dateStr = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`
      const row = dataMap.get(dateStr)

      if (granularity === 'daily') {
        points.push({
          label: current.toLocaleString('en-US', { month: 'short', day: 'numeric' }),
          date: dateStr,
          grossRevenue: Number(row?.gross_revenue ?? 0),
          realProfit: Number(row?.real_profit ?? 0),
          orderCount: Number(row?.order_count ?? 0),
        })
        current.setDate(current.getDate() + 1)
      } else {
        points.push({
          label: `Week of ${current.toLocaleString('en-US', { month: 'short', day: 'numeric' })}`,
          date: dateStr,
          grossRevenue: Number(row?.gross_revenue ?? 0),
          realProfit: Number(row?.real_profit ?? 0),
          orderCount: Number(row?.order_count ?? 0),
        })
        current.setDate(current.getDate() + 7)
      }
    }

    return points
  }

  async getBestDay(userId: string, boutiqueId: string, query: ProfitQuery) {
    const period = this.resolvePeriod(query)

    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT
        TO_CHAR(o.created_at, 'Day')              AS day_name,
        EXTRACT(DOW FROM o.created_at)::int        AS day_index,
        COUNT(DISTINCT o.id)                       AS order_count,
        COALESCE(SUM(o.total_revenue - o.discount_amount), 0) AS net_revenue
      FROM orders o
      WHERE o.user_id = ${userId}::uuid
        AND o.boutique_id = ${boutiqueId}::uuid
        AND o.status != 'CANCELLED'
        AND o.deleted_at IS NULL
        AND o.created_at BETWEEN ${period.from} AND ${period.to}
      GROUP BY TO_CHAR(o.created_at, 'Day'), EXTRACT(DOW FROM o.created_at)::int
      ORDER BY day_index ASC
    `

    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

    const dataByDay = dayNames.map((day, index) => {
      const row = rows.find(r => Number(r.day_index) === index)
      return {
        day,
        orderCount: Number(row?.order_count ?? 0),
        revenue: Number(row?.net_revenue ?? 0),
      }
    })

    const bestDayData = dataByDay.reduce((best, curr) =>
      curr.revenue > best.revenue ? curr : best,
      dataByDay[0]
    )

    return {
      period: { from: period.from, to: period.to, label: period.label },
      bestDay: bestDayData.orderCount > 0 ? bestDayData.day : null,
      bestDayOrderCount: bestDayData.orderCount,
      bestDayRevenue: bestDayData.revenue,
      dataByDay,
    }
  }
}