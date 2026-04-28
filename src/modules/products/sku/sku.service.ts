import type { ExtendedPrismaClient } from '../../../plugins/prisma'

/**
 * REQUIRED: PostgreSQL sequence must exist before using this service.
 * Run once on DB: CREATE SEQUENCE sku_sequence START 1 INCREMENT 1;
 *
 * Format:
 *   Simple product:  {CATEGORY_CODE}-{SEQUENCE}        e.g. DRESS-0042
 *   Multi-variant:   {CATEGORY_CODE}-{ATTRS}-{SEQUENCE} e.g. DRESS-BLU-M-0043
 *
 * Category code: first 5 chars uppercase, fallback = "PROD"
 * Attr values:   first 3 chars uppercase, sorted alphabetically for stability
 * Sequence:      zero-padded 4 digits from PostgreSQL sku_sequence
 */

function buildCategoryCode(category?: string | null): string {
  if (!category || category.trim() === '') return 'PROD'
  return category.trim().toUpperCase().replace(/\s+/g, '').slice(0, 5)
}

function buildAttrCode(values: string[]): string {
  return [...values]
    .sort()
    .map(v => v.trim().toUpperCase().slice(0, 3))
    .join('-')
}

function padSequence(seq: number): string {
  return seq.toString().padStart(4, '0')
}

export async function generateSku(
  prisma: ExtendedPrismaClient,
  category: string | null | undefined,
  attributeValues: string[] = []
): Promise<string> {
  const result = await prisma.$queryRaw<[{ nextval: bigint }]>`
    SELECT nextval('sku_sequence')
  `
  const seq = Number(result[0].nextval)
  const categoryCode = buildCategoryCode(category)
  const paddedSeq = padSequence(seq)

  if (attributeValues.length === 0) {
    return `${categoryCode}-${paddedSeq}`
  }

  const attrCode = buildAttrCode(attributeValues)
  return `${categoryCode}-${attrCode}-${paddedSeq}`
}

/**
 * Called when a simple product gains its second variant (auto-promotion).
 * Preserves the original sequence number — only adds attribute codes.
 *
 * "DRESS-0042" + ["blue", "m"] → "DRESS-BLU-M-0042"
 */
export function regenerateSkuOnPromotion(
  oldSku: string,
  category: string | null | undefined,
  attributeValues: string[]
): string {
  const parts = oldSku.split('-')
  const sequence = parts[parts.length - 1]
  const categoryCode = buildCategoryCode(category)

  if (attributeValues.length === 0) {
    return `${categoryCode}-${sequence}`
  }

  const attrCode = buildAttrCode(attributeValues)
  return `${categoryCode}-${attrCode}-${sequence}`
}