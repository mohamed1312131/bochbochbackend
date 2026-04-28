import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { DashboardService } from './dashboard.service'

export default async function dashboardRoutes(fastify: FastifyInstance) {
  const dashboardService = new DashboardService(fastify.prisma)

  fastify.addHook('preHandler', authenticate)

  fastify.get(
    '/',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const result = await dashboardService.getDashboard(request.userId, request.boutiqueId)
      reply.send(result)
    }
  )
}