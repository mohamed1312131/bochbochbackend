export const STOCK_MOVEMENT_TYPES = [
  'SALE', 'SALE_CANCELLED', 'RETURN', 'ADJUSTMENT', 'RESTOCK',
  'DAMAGE', 'THEFT', 'RECOUNT', 'INITIAL', 'BUNDLE_ASSEMBLY',
  'MARKETING_GIFT', 'PERSONAL_USE', 'SAMPLE', 'ISSUE_RESTORE',
  'RTO_RESTORE',
] as const

export type StockMovementType = typeof STOCK_MOVEMENT_TYPES[number]

export const ADJUSTMENT_REASON_CODES = [
  'DAMAGE', 'LOST', 'THEFT', 'RECOUNT', 'MARKETING_GIFT',
  'PERSONAL_USE', 'SAMPLE', 'OTHER',
] as const

export type AdjustmentReasonCode = typeof ADJUSTMENT_REASON_CODES[number]

export const REFERENCE_TYPES = [
  'ORDER', 'RETURN', 'RESTOCK', 'MANUAL_ADJUSTMENT',
  'BUNDLE_ASSEMBLY', 'INITIAL_STOCK',
] as const

export type ReferenceType = typeof REFERENCE_TYPES[number]

export interface StockStateResult {
  variantId: string
  onHandQuantity: number
  committedQuantity: number
  backorderedQuantity: number
  availableQuantity: number
  lowStockThreshold: number | null
  backorderEnabled: boolean
  currentAvgCostMillimes: number | null
  isLowStock: boolean
  stockQuantity: number
}

export interface RestockInput {
  quantity: number
  costPerUnitMillimes: number
  supplierName?: string
  notes?: string
  idempotencyKey: string
}

export interface AdjustInput {
  newOnHandQuantity: number
  reasonCode: AdjustmentReasonCode
  notes?: string
  photoUrl?: string
  idempotencyKey: string
}

export interface MovementFilters {
  cursor?: string | undefined
  limit: number
  types?: StockMovementType[] | undefined
  reasonCodes?: AdjustmentReasonCode[] | undefined
  from?: Date | undefined
  to?: Date | undefined
}
