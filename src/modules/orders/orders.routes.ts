import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { OrderService } from './orders.service'
import { ReturnService } from './returns/returns.service'
import { CampaignService } from './campaigns/campaigns.service'
import {
  createOrderSchema,
  updateOrderStatusSchema,
  listOrdersQuerySchema,
} from './orders.schema'
import { createReturnSchema, updateReturnStatusSchema } from './returns/returns.schema'
import { createCampaignSchema, updateCampaignSchema } from './campaigns/campaigns.schema'

const idParam = z.object({ id: z.string().uuid() })
const orderReturnParams = z.object({
  id: z.string().uuid(),
  returnId: z.string().uuid(),
})

export default async function orderRoutes(fastify: FastifyInstance) {
  const orderService = new OrderService(fastify.prisma)
  const returnService = new ReturnService(fastify.prisma)
  const campaignService = new CampaignService(fastify.prisma)

  // Shared bucket: orders + returns + campaigns
  const rl = userRateLimit({ max: 60, nameSpace: 'rl:orders:' })

  fastify.addHook('preHandler', authenticate)

  // ─── Orders ───────────────────────────────────────────────────────────────

  fastify.get(
    '/',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = listOrdersQuerySchema.parse(request.query)
      const result = await orderService.list(request.userId, request.boutiqueId, query)
      reply.send(result)
    }
  )

  fastify.get(
    '/:id',
    { schema: { params: idParam }, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await orderService.getById(id, request.userId, request.boutiqueId)
      reply.send(result)
    }
  )

  fastify.post(
    '/',
    {
      schema: { body: createOrderSchema },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const result = await orderService.create(request.userId, request.boutiqueId, body)
      reply.status(201).send(result)
    }
  )

  fastify.patch(
    '/:id/status',
    {
      schema: {
        params: idParam,
        body: updateOrderStatusSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const { status } = request.body as any
      const result = await orderService.updateStatus(id, request.userId, request.boutiqueId, status)
      reply.send(result)
    }
  )

  // ─── Returns ──────────────────────────────────────────────────────────────

  fastify.get(
    '/:id/returns',
    { schema: { params: idParam }, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await returnService.list(id, request.userId, request.boutiqueId)
      reply.send(result)
    }
  )

  fastify.post(
    '/:id/returns',
    {
      schema: {
        params: idParam,
        body: createReturnSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await returnService.create(id, request.userId, request.boutiqueId, body)
      reply.status(201).send(result)
    }
  )

  fastify.patch(
    '/:id/returns/:returnId',
    {
      schema: {
        params: orderReturnParams,
        body: updateReturnStatusSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id, returnId } = request.params as { id: string; returnId: string }
      const body = request.body as any
      const result = await returnService.updateStatus(id, returnId, request.userId, request.boutiqueId, body)
      reply.send(result)
    }
  )

  // ─── Campaigns ────────────────────────────────────────────────────────────

  fastify.get(
    '/campaigns',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const result = await campaignService.list(request.userId, request.boutiqueId)
      reply.send(result)
    }
  )

  fastify.post(
    '/campaigns',
    {
      schema: { body: createCampaignSchema },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const result = await campaignService.create(request.userId, request.boutiqueId, body)
      reply.status(201).send(result)
    }
  )

  fastify.put(
    '/campaigns/:id',
    {
      schema: {
        params: idParam,
        body: updateCampaignSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await campaignService.update(id, request.userId, request.boutiqueId, body)
      reply.send(result)
    }
  )

  fastify.delete(
    '/campaigns/:id',
    {
      schema: { params: idParam },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await campaignService.delete(id, request.userId, request.boutiqueId)
      reply.send(result)
    }
  )
}
