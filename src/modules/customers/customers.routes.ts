import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { CustomerService } from './customers.service'
import {
  listCustomersQuerySchema,
  searchCustomersSchema,
  updateCustomerSchema,
  listCustomerOrdersQuerySchema,
} from './customers.schema'

const idParam = z.object({ id: z.string().uuid() })

export default async function customerRoutes(fastify: FastifyInstance) {
  const customerService = new CustomerService(fastify.prisma)

  const rlList = userRateLimit({ max: 60, nameSpace: 'rl:customers-list:' })
  const rlSearch = userRateLimit({ max: 20, nameSpace: 'rl:customers-search:' })

  // Read routes — authenticate only (no subscription gate)
  // Sellers can always see their customers even in SOFT_LOCKED state
  fastify.addHook('preHandler', authenticate)

  // ─── List ─────────────────────────────────────────────────────────────────

  fastify.get(
    '/',
    { config: { rateLimit: rlList } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = listCustomersQuerySchema.parse(request.query)
      const result = await customerService.list(request.userId, request.boutiqueId, query)
      reply.send(result)
    }
  )

  // ─── Search (POST for PII privacy — phone not in URL/logs) ────────────────

  fastify.post(
    '/search',
    {
      schema: { body: searchCustomersSchema },
      config: { rateLimit: rlSearch },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const result = await customerService.search(request.userId, request.boutiqueId, body)
      reply.send(result)
    }
  )

  // ─── Get by ID ────────────────────────────────────────────────────────────

  fastify.get(
    '/:id',
    { schema: { params: idParam }, config: { rateLimit: rlList } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await customerService.getById(id, request.userId, request.boutiqueId)
      reply.send(result)
    }
  )

  // ─── Update ───────────────────────────────────────────────────────────────

  fastify.put(
    '/:id',
    {
      schema: {
        params: idParam,
        body: updateCustomerSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await customerService.update(id, request.userId, request.boutiqueId, body)
      reply.send(result)
    }
  )

  // ─── Customer Orders ──────────────────────────────────────────────────────

  fastify.get(
    '/:id/orders',
    { schema: { params: idParam }, config: { rateLimit: rlList } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const query = listCustomerOrdersQuerySchema.parse(request.query)
      const result = await customerService.getOrders(id, request.userId, request.boutiqueId, query)
      reply.send(result)
    }
  )
}
