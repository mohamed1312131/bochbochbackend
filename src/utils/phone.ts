import { BadRequestError } from './errors'

/**
 * Normalizes a Tunisian phone number to +216XXXXXXXX format.
 *
 * Accepts:
 *   "12345678"        → "+21612345678"
 *   "0012345678"      → "+21612345678"
 *   "+21612345678"    → "+21612345678"
 *   "21612345678"     → "+21612345678"
 *   "012 345 678"     → "+21612345678"
 *
 * Throws BadRequestError if result is not a valid Tunisian number.
 */
export function normalizeTunisianPhone(raw: string): string {
  // Strip all spaces, dashes, parentheses
  let digits = raw.replace(/[\s\-().]/g, '')

  // Strip leading +
  if (digits.startsWith('+')) {
    digits = digits.slice(1)
  }

  // Strip country code variants
  if (digits.startsWith('00216')) {
    digits = digits.slice(5)
  } else if (digits.startsWith('216')) {
    digits = digits.slice(3)
  } else if (digits.startsWith('0') && digits.length === 9) {
    // Leading zero for local format: 012345678
    digits = digits.slice(1)
  }

  // Validate: must be exactly 8 digits
  if (!/^\d{8}$/.test(digits)) {
    throw new BadRequestError('Invalid Tunisian phone number.')
  }

  return `+216${digits}`
}