import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { ProfitService } from '../profit/profit.service'

export class DashboardService {
  private profitService: ProfitService

  constructor(private prisma: ExtendedPrismaClient) {
    this.profitService = new ProfitService(prisma)
  }

  async getDashboard(userId: string, boutiqueId: string) {
    // Run today stats and low stock in parallel
    const [todayResult, lowStock] = await Promise.all([
      this.profitService.getSummary(userId, boutiqueId, { period: 'today' }),
      this.getLowStockProducts(userId, boutiqueId),
    ])

    // Dashboard-specific insights — add low stock alert
    const insights = [...todayResult.insights]
    if (lowStock.length > 0) {
      insights.push(`⚠️ عندك ${lowStock.length} منتج على وشك ينتهي`)
    }

    return {
      today: {
        grossRevenue: todayResult.summary.grossRevenue,
        realProfit: todayResult.summary.realProfit,
        orderCount: todayResult.summary.orderCount,
        profitMarginPct: todayResult.summary.profitMarginPct,
      },
      alerts: {
        lowStockProducts: lowStock,
        lowStockCount: lowStock.length,
      },
      insights: insights.slice(0, 5),
    }
  }

  private async getLowStockProducts(userId: string, boutiqueId: string) {
    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT
        p.id          AS product_id,
        p.name        AS product_name,
        pv.id         AS variant_id,
        pv.sku        AS variant_sku,
        pv.stock_quantity,
        COALESCE(sas.threshold, 5) AS threshold
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      LEFT JOIN stock_alert_settings sas
        ON sas.variant_id = pv.id AND sas.is_active = true
      WHERE p.user_id = ${userId}::uuid
        AND p.boutique_id = ${boutiqueId}::uuid
        AND p.deleted_at IS NULL
        AND p.is_active = true
        AND pv.deleted_at IS NULL
        AND pv.is_active = true
        AND pv.stock_quantity <= COALESCE(sas.threshold, 5)
      ORDER BY pv.stock_quantity ASC
      LIMIT 10
    `

    return rows.map(r => ({
      productId: r.product_id,
      productName: r.product_name,
      variantId: r.variant_id,
      variantSku: r.variant_sku,
      stockQuantity: Number(r.stock_quantity),
      threshold: Number(r.threshold),
    }))
  }
}