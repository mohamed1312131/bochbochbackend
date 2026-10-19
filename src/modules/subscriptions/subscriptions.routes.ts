import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { env } from '../../config/env'
import { paymentsQuery } from './subscriptions.schema'
import {
  getPaymentHistory,
  getSubscriptionState,
} from './subscriptions.service'

export default async function subscriptionsRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate)

  const rlRead = userRateLimit({ max: 60, nameSpace: 'rl:subs:read:' })

  fastify.get(
    '/me',
    { config: { rateLimit: rlRead } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const state = await getSubscriptionState(request.userId)
      return reply.send(state)
    },
  )

  fastify.get(
    '/plans',
    { config: { rateLimit: rlRead } },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      const priceMillimes = env.SUBSCRIPTION_STANDARD_PRICE_MILLIMES
      return reply.send({
        plans: [
          {
            id: 'STANDARD',
            name: 'Standard',
            priceMillimes,
            priceTndDisplay: `${(priceMillimes / 1000).toFixed(3)} TND`,
            periodDays: 30,
            boutiqueLimit: 1,
            description: 'Accès complet à DIDO pendant 30 jours.',
          },
        ],
      })
    },
  )

  fastify.get(
    '/payments',
    { schema: { querystring: paymentsQuery }, config: { rateLimit: rlRead } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const q = request.query as { cursor?: string; limit: number }
      const result = await getPaymentHistory(request.userId, q.cursor, q.limit)
      return reply.send(result)
    },
  )
}
