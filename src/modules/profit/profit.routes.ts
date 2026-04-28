import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { ProfitService } from './profit.service'
import { profitQuerySchema } from './profit.schema'

export default async function profitRoutes(fastify: FastifyInstance) {
  const profitService = new ProfitService(fastify.prisma)

  const rl = userRateLimit({ max: 30, nameSpace: 'rl:profit:' })

  // Read-only — authenticate only, no subscription gate
  // Sellers can see profit data even in SOFT_LOCKED state
  fastify.addHook('preHandler', authenticate)

  fastify.get(
    '/summary',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = profitQuerySchema.parse(request.query)
      const result = await profitService.getSummary(request.userId, request.boutiqueId, query)
      reply.send(result)
    }
  )

  fastify.get(
    '/by-product',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = profitQuerySchema.parse(request.query)
      const result = await profitService.getByProduct(request.userId, request.boutiqueId, query)
      reply.send(result)
    }
  )

  fastify.get(
    '/trend',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = profitQuerySchema.parse(request.query)
      const result = await profitService.getTrend(request.userId, request.boutiqueId, query)
      reply.send(result)
    }
  )

  fastify.get(
    '/best-day',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = profitQuerySchema.parse(request.query)
      const result = await profitService.getBestDay(request.userId, request.boutiqueId, query)
      reply.send(result)
    }
  )
}
