import { prisma } from '../../plugins/prisma'
import { NotFoundError } from '../../utils/errors'
import type {
  PaymentHistoryItem,
  SubscriptionState,
} from './subscriptions.types'

function fmtTnd(millimes: number): string {
  return `${(millimes / 1000).toFixed(3)} TND`
}

function decodeCursor(cursor: string): string {
  return Buffer.from(cursor, 'base64').toString('utf-8')
}
function encodeCursor(value: string): string {
  return Buffer.from(value, 'utf-8').toString('base64')
}

export async function getSubscriptionState(
  userId: string,
): Promise<SubscriptionState> {
  const sub = await prisma.subscription.findUnique({
    where: { userId },
    include: { lastPayment: { select: { paidAt: true } } },
  })
  if (!sub) throw new NotFoundError('Subscription not found')

  const now = Date.now()
  const daysUntilExpiry = sub.currentPeriodEnd
    ? Math.max(
        0,
        Math.ceil((sub.currentPeriodEnd.getTime() - now) / 86400000),
      )
    : 0

  return {
    tier: sub.tier,
    status: sub.status,
    currentPeriodStart: sub.currentPeriodStart,
    currentPeriodEnd: sub.currentPeriodEnd,
    lastPaymentAt: sub.lastPayment?.paidAt ?? null,
    daysUntilExpiry,
    needsRenewal: daysUntilExpiry <= 7,
    // No payment gateway in v1 — admin grants subscriptions manually.
    canPay: false,
  }
}

export async function getPaymentHistory(
  userId: string,
  cursor?: string,
  limit = 20,
): Promise<{
  data: PaymentHistoryItem[]
  nextCursor: string | null
  hasMore: boolean
}> {
  const take = Math.min(Math.max(limit, 1), 50)

  const where: { userId: string; createdAt?: { lt: Date } } = { userId }
  if (cursor) {
    where.createdAt = { lt: new Date(decodeCursor(cursor)) }
  }

  const rows = await prisma.payment.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: take + 1,
  })

  const hasMore = rows.length > take
  const page = hasMore ? rows.slice(0, take) : rows

  const data: PaymentHistoryItem[] = page.map((p) => ({
    id: p.id,
    amountChargedMillimes: p.amountChargedMillimes,
    amountChargedTndDisplay: fmtTnd(p.amountChargedMillimes),
    status: p.status,
    paidAt: p.paidAt,
  }))

  const nextCursor = hasMore
    ? encodeCursor(page[page.length - 1].createdAt.toISOString())
    : null

  return { data, nextCursor, hasMore }
}
