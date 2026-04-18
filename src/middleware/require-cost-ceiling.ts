// Middleware: enforce global daily AI cost ceiling.
// Reference: AI_MODULE.md §10
//
// Returns 503 Service Unavailable when today's aggregate AI spend has
// exceeded the configured ceiling. Blocks ALL users (decision: tier-agnostic
// kill switch).
//
// Resets at midnight Africa/Tunis. Response includes resetAt timestamp.

import type { FastifyRequest, FastifyReply } from 'fastify'
import { AppError } from '../utils/errors'

class CostCeilingExceededError extends AppError {
  constructor(spent: number, ceiling: number, resetAt: string) {
    super(
      503,
      `Daily AI cost ceiling reached (${spent}/${ceiling} millicents). Service resumes at ${resetAt}.`,
      'COST_CEILING_EXCEEDED',
    )
  }
}

export async function requireCostCeiling(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const result = await request.server.costTracker.check()

  // Always expose headers so clients can display status.
  reply.header('X-AI-Cost-Ceiling', result.ceilingMillicents.toString())
  reply.header('X-AI-Cost-Spent', result.spentMillicents.toString())
  reply.header('X-AI-Cost-Reset', result.resetAt)

  if (!result.allowed) {
    throw new CostCeilingExceededError(
      result.spentMillicents,
      result.ceilingMillicents,
      result.resetAt,
    )
  }
}
