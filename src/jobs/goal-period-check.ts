import cron from 'node-cron'
import * as Sentry from '@sentry/node'
import { prisma, prismaUnsafe } from '../plugins/prisma'
import { sendGoalPeriodEndEmail } from '../lib/subscription-emails'

const PERIOD_DAYS = 30

async function computeFinalProgress(
  boutiqueId: string,
  goalType: string,
  periodStart: Date,
  periodEnd: Date,
): Promise<number> {
  switch (goalType) {
    case 'REVENUE': {
      const rows = await prisma.$queryRaw<Array<{ total: bigint | null }>>`
        SELECT COALESCE(SUM(o.total_revenue - o.discount_amount), 0)::bigint AS total
        FROM orders o
        WHERE o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${periodStart} AND ${periodEnd}
      `
      return Number(rows[0]?.total ?? 0)
    }
    case 'PROFIT': {
      const orderRows = await prisma.$queryRaw<Array<{ profit: bigint | null }>>`
        SELECT COALESCE(
          SUM(o.total_revenue - o.discount_amount - o.total_cost - o.shipping_cost - o.ad_spend),
          0
        )::bigint AS profit
        FROM orders o
        WHERE o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${periodStart} AND ${periodEnd}
      `
      const returnRows = await prisma.$queryRaw<Array<{ refunds: bigint | null }>>`
        SELECT COALESCE(SUM(r.refund_amount + r.return_shipping_cost), 0)::bigint AS refunds
        FROM returns r
        JOIN orders o ON o.id = r.order_id
        WHERE o.boutique_id = ${boutiqueId}::uuid
          AND r.status = 'APPROVED'
          AND r.approved_at BETWEEN ${periodStart} AND ${periodEnd}
      `
      return Number(orderRows[0]?.profit ?? 0) - Number(returnRows[0]?.refunds ?? 0)
    }
    case 'ORDERS': {
      const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(DISTINCT o.id)::bigint AS count
        FROM orders o
        WHERE o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${periodStart} AND ${periodEnd}
      `
      return Number(rows[0]?.count ?? 0)
    }
    case 'NEW_CUSTOMERS': {
      const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(DISTINCT c.id)::bigint AS count
        FROM customers c
        WHERE c.boutique_id = ${boutiqueId}::uuid
          AND c.deleted_at IS NULL
          AND c.created_at BETWEEN ${periodStart} AND ${periodEnd}
      `
      return Number(rows[0]?.count ?? 0)
    }
    default:
      return 0
  }
}

export function startGoalPeriodCheckJob() {
  cron.schedule(
    '5 9 * * *',
    async () => {
      console.log('[goal-period-check] Running goal period-end job...')
      await runGoalPeriodCheck()
    },
    { timezone: 'Africa/Tunis' },
  )
  console.log('[goal-period-check] Goal period-check job scheduled')
}

export async function runGoalPeriodCheck() {
  // Avoid unused-var lint on PERIOD_DAYS in case period_end < now check evolves.
  void PERIOD_DAYS
  try {
    // Cron operates cross-boutique by design — sweeps all expired goals
    // regardless of tenant. Use prismaUnsafe to bypass the tenant guard.
    const expired = await prismaUnsafe.goal.findMany({
      where: {
        status: 'ACTIVE',
        periodEnd: { lte: new Date() },
      },
      include: {
        boutique: {
          select: {
            id: true,
            user: {
              select: { email: true, fullName: true, deletedAt: true },
            },
          },
        },
      },
    })

    let processed = 0
    for (const goal of expired) {
      try {
        if (goal.boutique.user.deletedAt) {
          // User soft-deleted — silently expire, no email.
          await prisma.goal.update({
            where: { id: goal.id },
            data: { status: 'EXPIRED', completedAt: new Date() },
          })
          processed++
          continue
        }

        if (goal.kind === 'TRACKED' && goal.goalType) {
          const finalValue = await computeFinalProgress(
            goal.boutiqueId,
            goal.goalType,
            goal.periodStart,
            goal.periodEnd,
          )
          const completed =
            goal.targetValue != null && finalValue >= goal.targetValue
          await prisma.goal.update({
            where: { id: goal.id },
            data: {
              status: completed ? 'COMPLETED' : 'EXPIRED',
              achievedValue: finalValue,
              completedAt: new Date(),
            },
          })
        } else if (goal.kind === 'SELF_REPORT') {
          // Send email FIRST (await) so a crash between status flip and
          // flag set doesn't lose the email forever (the next cron run
          // would skip this goal because its status is no longer
          // 'ACTIVE'). Then update status + flag in a single transaction.
          // Greeting falls back to a generic word, NEVER the email
          // address (H39 — PII in inbox preview).
          if (goal.periodEndEmailSentAt == null) {
            await sendGoalPeriodEndEmail({
              to: goal.boutique.user.email,
              fullName: goal.boutique.user.fullName ?? 'cher utilisateur',
              goalLabel: goal.label ?? '',
              targetValue: goal.targetValue,
              goalId: goal.id,
            })
          }
          await prisma.goal.update({
            where: { id: goal.id },
            data: {
              status: 'EXPIRED',
              completedAt: new Date(),
              periodEndEmailSentAt:
                goal.periodEndEmailSentAt ?? new Date(),
            },
          })
        }
        processed++
      } catch (err) {
        console.error('[goal-period-check] failed for goal', goal.id, err)
        Sentry.captureException(err, {
          tags: { subsystem: 'goal-period-check', stage: 'per-goal' },
          extra: { goalId: goal.id },
        })
      }
    }

    console.log(`[goal-period-check] Processed ${processed} goals`)
  } catch (err) {
    console.error('[goal-period-check] Cron failed', err)
    Sentry.captureException(err, { tags: { subsystem: 'goal-period-check' } })
  }
}
