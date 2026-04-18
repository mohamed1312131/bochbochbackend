// Fastify plugin: decorates server with shared AI enforcement services.
// Reference: AI_MODULE.md §9 (quota), §10 (cost), §11 (circuit breaker)
//
// All three services are singletons per server instance. Every route handler
// and every service can access them via fastify.quotaService / .costTracker /
// .circuitBreaker — no need to re-instantiate.

import fp from 'fastify-plugin'
import type { FastifyInstance } from 'fastify'
import { QuotaService } from '../modules/ai/quota/quota.service'
import { CostTracker } from '../modules/ai/cost/cost-tracker.service'
import { CircuitBreaker } from '../modules/ai/breaker/circuit-breaker.service'
import { createAiProviders, loadAiProviderConfigFromEnv } from '../modules/ai/providers/factory'
import { env } from '../config/env'

async function aiEnforcementPlugin(fastify: FastifyInstance) {
  if (!fastify.redis) {
    throw new Error(
      'ai-enforcement plugin requires redis plugin — register it first',
    )
  }

  const quotaService = new QuotaService(fastify.redis)
  const costTracker = new CostTracker(fastify.redis, env.AI_DAILY_COST_CEILING_USD)
  const circuitBreaker = new CircuitBreaker(fastify.redis)
  const aiProviders = createAiProviders(loadAiProviderConfigFromEnv())

  fastify.decorate('quotaService', quotaService)
  fastify.decorate('costTracker', costTracker)
  fastify.decorate('circuitBreaker', circuitBreaker)
  fastify.decorate('aiProviders', aiProviders)

  fastify.log.info(
    {
      ceilingUsd: env.AI_DAILY_COST_CEILING_USD,
      textProvider: env.AI_TEXT_PROVIDER,
      imageProvider: env.AI_IMAGE_PROVIDER,
      sceneProvider: env.AI_SCENE_PROVIDER,
    },
    'AI enforcement plugin registered',
  )
}

export default fp(aiEnforcementPlugin, {
  name: 'ai-enforcement',
  dependencies: ['redis'],
})
