import { z } from 'zod'

const V1_GOAL_TYPES = ['REVENUE', 'PROFIT', 'ORDERS', 'NEW_CUSTOMERS'] as const

export const createGoalBody = z
  .object({
    kind: z.enum(['TRACKED', 'SELF_REPORT']),
    goalType: z.enum(V1_GOAL_TYPES).optional(),
    targetValue: z.number().int().positive().optional(),
    label: z.string().min(1).max(200).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.kind === 'TRACKED') {
      if (!val.goalType) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['goalType'],
          message: 'goalType required for TRACKED goals',
        })
      }
      if (val.targetValue == null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['targetValue'],
          message: 'targetValue required for TRACKED goals',
        })
      }
    } else if (val.kind === 'SELF_REPORT') {
      if (!val.label) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['label'],
          message: 'label required for SELF_REPORT goals',
        })
      }
    }
  })

export const selfReportBody = z.object({
  achieved: z.boolean(),
})

export const goalIdParam = z.object({
  goalId: z.string().uuid(),
})

export const historyQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})
