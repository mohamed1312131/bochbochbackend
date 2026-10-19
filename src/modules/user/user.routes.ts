import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { getMe } from './user.service'

export default async function usersRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate)

  const rl = userRateLimit({ max: 60, nameSpace: 'rl:users:' })

  fastify.get(
    '/me',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const profile = await getMe(request.userId)
      return reply.send(profile)
    },
  )
}
