import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticate } from '../../middleware/authenticate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { BoutiquesService } from './boutiques.service'

const idParam = z.object({ id: z.string().uuid() })

export default async function boutiqueRoutes(fastify: FastifyInstance) {
  const service = new BoutiquesService(fastify.prisma)
  const rl = userRateLimit({ max: 30, nameSpace: 'rl:boutiques:' })

  fastify.addHook('preHandler', authenticate)

  fastify.get(
    '/',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const data = await service.listForUser(request.userId)
      reply.send({ data })
    },
  )

  fastify.get(
    '/current',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const boutique = await service.getCurrent(request.boutiqueId)
      reply.send(boutique)
    },
  )

  fastify.get(
    '/:id',
    { schema: { params: idParam }, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const boutique = await service.getById(id, request.userId)
      reply.send(boutique)
    },
  )
}
