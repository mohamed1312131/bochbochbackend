export type GoalKind = 'TRACKED' | 'SELF_REPORT'
export type GoalType =
  | 'REVENUE'
  | 'PROFIT'
  | 'ORDERS'
  | 'NEW_CUSTOMERS'

export interface CreateGoalInput {
  kind: GoalKind
  goalType?: GoalType
  targetValue?: number
  label?: string
}

export interface GoalWithProgress {
  id: string
  kind: GoalKind
  goalType: string | null
  label: string | null
  targetValue: number | null
  currentValue: number | null
  progressPercent: number | null
  daysRemaining: number
  dailyPaceRequired: number | null
  status: string
  periodStart: Date
  periodEnd: Date
}

export interface GoalHistoryItem {
  id: string
  kind: GoalKind
  goalType: string | null
  label: string | null
  targetValue: number | null
  achievedValue: number | null
  status: string
  periodStart: Date
  periodEnd: Date
  completedAt: Date | null
  selfReportAchieved: boolean | null
}

export interface PaginatedGoals {
  data: GoalHistoryItem[]
  nextCursor: string | null
  hasMore: boolean
}
