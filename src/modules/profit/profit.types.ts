export type ProfitPeriod = 'today' | 'week' | 'month'
export type TrendGranularity = 'hourly' | 'daily' | 'weekly'

export interface ResolvedPeriod {
  from: Date
  to: Date
  label: string
}

export interface ProfitSummaryData {
  grossRevenue: number
  totalDiscount: number
  netRevenue: number
  productCost: number
  shippingCost: number
  adSpend: number
  totalRefunds: number
  totalReturnShipping: number
  totalReturnCost: number
  realProfit: number
  profitMarginPct: number
  orderCount: number
  returnCount: number
  campaignSpend: number
  bestProduct: { name: string; profit: number } | null
}