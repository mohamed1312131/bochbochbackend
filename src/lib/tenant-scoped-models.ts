/**
 * Models that carry a `boutiqueId` column and MUST be scoped to a single
 * boutique on every query. The tenant-guard Prisma extension enforces this
 * at runtime — see prisma-tenant-guard.ts.
 *
 * Keep this list in sync with the schema: any new model with a `boutiqueId`
 * field should be added here.
 */
export const TENANT_SCOPED_MODELS = [
  'AdCampaign',
  'AttributeDefinition',
  'BoutiqueStockSetting',
  'Category',
  'Customer',
  'Goal',
  'Notification',
  'NotificationCooldown',
  'Order',
  'Product',
  'ProductVariant',
  'StockAlertSetting',
  'StockMovement',
  'WeeklySummary',
] as const

export type TenantScopedModel = typeof TENANT_SCOPED_MODELS[number]

const TENANT_SCOPED_SET = new Set<string>(TENANT_SCOPED_MODELS)

export function isTenantScopedModel(model: string | undefined): model is TenantScopedModel {
  return !!model && TENANT_SCOPED_SET.has(model)
}
