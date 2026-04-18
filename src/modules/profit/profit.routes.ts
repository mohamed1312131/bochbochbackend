import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { ProfitService } from './profit.service'
import { profitQuerySchema } from './profit.schema'

export default async function profitRoutes(fastify: FastifyInstance) {
  const profitService = new ProfitService(fastify.prisma)

  // Read-only — authenticate only, no subscription gate
  // Sellers can see profit data even in SOFT_LOCKED state
  fastify.addHook('preHandler', authenticate)

  fastify.get(
    '/summary',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = profitQuerySchema.parse(request.query)
      const result = await profitService.getSummary(request.userId, query)
      reply.send(result)
    }
  )

  fastify.get(
    '/by-product',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = profitQuerySchema.parse(request.query)
      const result = await profitService.getByProduct(request.userId, query)
      reply.send(result)
    }
  )

  fastify.get(
    '/trend',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = profitQuerySchema.parse(request.query)
      const result = await profitService.getTrend(request.userId, query)
      reply.send(result)
    }
  )

  fastify.get(
    '/best-day',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = profitQuerySchema.parse(request.query)
      const result = await profitService.getBestDay(request.userId, query)
      reply.send(result)
    }
  )
}