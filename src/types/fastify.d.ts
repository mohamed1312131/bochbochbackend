import { Redis } from 'ioredis'
import { FastifyInstance } from 'fastify'
import type { QuotaService } from '../modules/ai/quota/quota.service'
import type { CostTracker } from '../modules/ai/cost/cost-tracker.service'
import type { CircuitBreaker } from '../modules/ai/breaker/circuit-breaker.service'
import type { AiProviders } from '../modules/ai/providers/factory'
import type { ExtendedPrismaClient } from '../plugins/prisma'

declare module 'fastify' {
  interface FastifyInstance {
    prisma: ExtendedPrismaClient
    redis: Redis
    quotaService: QuotaService
    costTracker: CostTracker
    circuitBreaker: CircuitBreaker
    aiProviders: AiProviders
  }

  interface FastifyRequest {
    userId: string
    userTier: string
    userStatus: string
    boutiqueId: string
    server: FastifyInstance
  }
}
