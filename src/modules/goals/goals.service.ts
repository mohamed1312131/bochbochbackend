import { prisma, prismaUnsafe } from '../../plugins/prisma'
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../utils/errors'
import { captureEvent } from '../../lib/posthog-client'
import { startOfDayTunisia, endOfDayTunisia } from '../../utils/datetime'
import type {
  CreateGoalInput,
  GoalHistoryItem,
  GoalWithProgress,
  PaginatedGoals,
} from './goals.types'

const PERIOD_DAYS = 30

function decodeCursor(cursor: string): string {
  return Buffer.from(cursor, 'base64').toString('utf-8')
}
function encodeCursor(value: string): string {
  return Buffer.from(value, 'utf-8').toString('base64')
}

async function computeProgress(
  boutiqueId: string,
  goalType: string,
  periodStart: Date,
): Promise<number> {
  switch (goalType) {
    case 'REVENUE': {
      const rows = await prisma.$queryRaw<Array<{ total: number | bigint | null }>>`
        SELECT COALESCE(SUM(o.total_revenue - o.discount_amount), 0)::bigint AS total
        FROM orders o
        WHERE o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${periodStart} AND NOW()
      `
      return Number(rows[0]?.total ?? 0)
    }
    case 'PROFIT': {
      const orderRows = await prisma.$queryRaw<
        Array<{ profit: number | bigint | null }>
      >`
        SELECT COALESCE(
          SUM(o.total_revenue - o.discount_amount - o.total_cost - o.shipping_cost - o.ad_spend),
          0
        )::bigint AS profit
        FROM orders o
        WHERE o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${periodStart} AND NOW()
      `
      const returnRows = await prisma.$queryRaw<
        Array<{ refunds: number | bigint | null }>
      >`
        SELECT COALESCE(SUM(r.refund_amount + r.return_shipping_cost), 0)::bigint AS refunds
        FROM returns r
        JOIN orders o ON o.id = r.order_id
        WHERE o.boutique_id = ${boutiqueId}::uuid
          AND r.status = 'APPROVED'
          AND r.approved_at BETWEEN ${periodStart} AND NOW()
      `
      const profit = Number(orderRows[0]?.profit ?? 0)
      const refunds = Number(returnRows[0]?.refunds ?? 0)
      return profit - refunds
    }
    case 'ORDERS': {
      const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(DISTINCT o.id)::bigint AS count
        FROM orders o
        WHERE o.boutique_id = ${boutiqueId}::uuid
          AND o.status != 'CANCELLED'
          AND o.deleted_at IS NULL
          AND o.created_at BETWEEN ${periodStart} AND NOW()
      `
      return Number(rows[0]?.count ?? 0)
    }
    case 'NEW_CUSTOMERS': {
      const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(DISTINCT c.id)::bigint AS count
        FROM customers c
        WHERE c.boutique_id = ${boutiqueId}::uuid
          AND c.deleted_at IS NULL
          AND c.created_at BETWEEN ${periodStart} AND NOW()
      `
      return Number(rows[0]?.count ?? 0)
    }
    default:
      return 0
  }
}

function buildProgress(goal: {
  id: string
  kind: string
  goalType: string | null
  label: string | null
  targetValue: number | null
  status: string
  periodStart: Date
  periodEnd: Date
}, currentValue: number | null): GoalWithProgress {
  const now = new Date()
  const msRemaining = goal.periodEnd.getTime() - now.getTime()
  const daysRemaining = Math.max(0, Math.ceil(msRemaining / 86400000))

  let progressPercent: number | null = null
  let dailyPaceRequired: number | null = null
  if (currentValue != null && goal.targetValue != null && goal.targetValue > 0) {
    progressPercent = Math.min(
      100,
      Math.max(0, Math.floor((currentValue / goal.targetValue) * 100)),
    )
    if (currentValue >= goal.targetValue) {
      dailyPaceRequired = 0
    } else if (daysRemaining > 0) {
      dailyPaceRequired = Math.ceil((goal.targetValue - currentValue) / daysRemaining)
    }
  }

  return {
    id: goal.id,
    kind: goal.kind as 'TRACKED' | 'SELF_REPORT',
    goalType: goal.goalType,
    label: goal.label,
    targetValue: goal.targetValue,
    currentValue,
    progressPercent,
    daysRemaining,
    dailyPaceRequired,
    status: goal.status,
    periodStart: goal.periodStart,
    periodEnd: goal.periodEnd,
  }
}

export async function getActiveGoal(
  boutiqueId: string,
): Promise<GoalWithProgress | null> {
  const goal = await prisma.goal.findFirst({
    where: { boutiqueId, status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
  })
  if (!goal) return null

  let currentValue: number | null = null
  if (goal.kind === 'TRACKED' && goal.goalType) {
    currentValue = await computeProgress(boutiqueId, goal.goalType, goal.periodStart)
  }
  return buildProgress(goal, currentValue)
}

export async function createGoal(
  boutiqueId: string,
  userId: string,
  input: CreateGoalInput,
) {
  const existing = await prisma.goal.findFirst({
    where: { boutiqueId, status: 'ACTIVE' },
  })
  if (existing) throw new ConflictError('ACTIVE_GOAL_EXISTS')

  if (input.kind === 'TRACKED') {
    if (!input.goalType) throw new BadRequestError('goalType required')
    if (input.targetValue == null || input.targetValue <= 0) {
      throw new BadRequestError('targetValue must be > 0')
    }
  } else {
    if (!input.label || input.label.length === 0) {
      throw new BadRequestError('label required for SELF_REPORT')
    }
  }

  // Snap the goal period to Tunisia day boundaries so a goal created at
  // 23:00 Tunis doesn't expire at 23:00 of day 30 (raw 30 × 86400s math).
  // periodStart = today's start (Tunisia), periodEnd = end of day 30.
  const now = new Date()
  const periodStart = startOfDayTunisia(now)
  const periodEnd = endOfDayTunisia(
    new Date(periodStart.getTime() + (PERIOD_DAYS - 1) * 86400 * 1000),
  )

  let goal
  try {
    goal = await prisma.goal.create({
      data: {
        boutiqueId,
        kind: input.kind,
        goalType: input.kind === 'TRACKED' ? input.goalType! : null,
        targetValue: input.targetValue ?? null,
        label: input.kind === 'SELF_REPORT' ? input.label! : null,
        status: 'ACTIVE',
        periodStart,
        periodEnd,
      },
    })
  } catch (err: any) {
    // Partial unique index goals_one_active_per_boutique caught a
    // concurrent insert that beat us. Surface the same ConflictError
    // as the read-then-check path. See AUDIT_CONCURRENCY.md G1.
    if (err?.code === 'P2002') {
      throw new ConflictError('ACTIVE_GOAL_EXISTS')
    }
    throw err
  }

  captureEvent(userId, 'goal_created', {
    kind: input.kind,
    goal_type: input.goalType ?? 'self_report',
  })

  return goal
}

export async function skipGoal(boutiqueId: string, goalId: string): Promise<void> {
  const goal = await prisma.goal.findFirst({
    where: { id: goalId, boutiqueId },
  })
  if (!goal) throw new NotFoundError('Goal not found')
  if (goal.status !== 'ACTIVE') throw new BadRequestError('Goal is not active')

  await prisma.goal.update({
    where: { id: goalId },
    data: { status: 'SKIPPED', completedAt: new Date() },
  })
}

export async function getGoalHistory(
  boutiqueId: string,
  cursor?: string,
  limit = 20,
): Promise<PaginatedGoals> {
  const take = Math.min(Math.max(limit, 1), 50)
  const where: {
    boutiqueId: string
    status: { in: string[] }
    periodEnd?: { lt: Date }
  } = {
    boutiqueId,
    status: { in: ['COMPLETED', 'SKIPPED', 'EXPIRED'] },
  }
  if (cursor) {
    where.periodEnd = { lt: new Date(decodeCursor(cursor)) }
  }

  const rows = await prisma.goal.findMany({
    where,
    orderBy: { periodEnd: 'desc' },
    take: take + 1,
  })
  const hasMore = rows.length > take
  const page = hasMore ? rows.slice(0, take) : rows

  const data: GoalHistoryItem[] = page.map((g) => ({
    id: g.id,
    kind: g.kind as 'TRACKED' | 'SELF_REPORT',
    goalType: g.goalType,
    label: g.label,
    targetValue: g.targetValue,
    achievedValue: g.achievedValue,
    status: g.status,
    periodStart: g.periodStart,
    periodEnd: g.periodEnd,
    completedAt: g.completedAt,
    selfReportAchieved: g.selfReportAchieved,
  }))

  const nextCursor = hasMore
    ? encodeCursor(page[page.length - 1].periodEnd.toISOString())
    : null

  return { data, nextCursor, hasMore }
}

export async function answerSelfReport(
  goalId: string,
  achieved: boolean,
  boutiqueId?: string,
): Promise<void> {
  // This function is reachable from two paths:
  //   1. Authenticated route (POST /:goalId/self-report) — boutiqueId is set,
  //      tenant-guarded query enforces ownership.
  //   2. Capability-URL email link (GET /:goalId/self-report/{yes,no}) — no
  //      auth, no boutiqueId. Possession of the goal id is the capability,
  //      same as the original design. Bypass the tenant guard explicitly.
  const where: { id: string; boutiqueId?: string } = { id: goalId }
  if (boutiqueId) where.boutiqueId = boutiqueId

  const client = boutiqueId ? prisma : prismaUnsafe
  const goal = await client.goal.findFirst({ where })
  if (!goal) throw new NotFoundError('Goal not found')
  if (goal.kind !== 'SELF_REPORT') {
    throw new BadRequestError('Goal is not SELF_REPORT')
  }
  if (goal.selfReportAchieved !== null) {
    throw new ConflictError('Goal already answered')
  }
  if (goal.status !== 'ACTIVE' && goal.status !== 'EXPIRED') {
    throw new BadRequestError('Goal is not pending an answer')
  }

  const achievedValue = achieved ? (goal.targetValue ?? 1) : 0
  await prisma.goal.update({
    where: { id: goalId },
    data: {
      selfReportAchieved: achieved,
      status: 'COMPLETED',
      completedAt: new Date(),
      achievedValue,
    },
  })
}
