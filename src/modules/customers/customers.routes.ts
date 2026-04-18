import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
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

  // Read routes — authenticate only (no subscription gate)
  // Sellers can always see their customers even in SOFT_LOCKED state
  fastify.addHook('preHandler', authenticate)

  // ─── List ─────────────────────────────────────────────────────────────────

  fastify.get(
    '/',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = listCustomersQuerySchema.parse(request.query)
      const result = await customerService.list(request.userId, query)
      reply.send(result)
    }
  )

  // ─── Search (POST for PII privacy — phone not in URL/logs) ────────────────

  fastify.post(
    '/search',
    { schema: { body: searchCustomersSchema } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const result = await customerService.search(request.userId, body)
      reply.send(result)
    }
  )

  // ─── Get by ID ────────────────────────────────────────────────────────────

  fastify.get(
    '/:id',
    { schema: { params: idParam } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await customerService.getById(id, request.userId)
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
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await customerService.update(id, request.userId, body)
      reply.send(result)
    }
  )

  // ─── Customer Orders ──────────────────────────────────────────────────────

  fastify.get(
    '/:id/orders',
    { schema: { params: idParam } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const query = listCustomerOrdersQuerySchema.parse(request.query)
      const result = await customerService.getOrders(id, request.userId, query)
      reply.send(result)
    }
  )
}