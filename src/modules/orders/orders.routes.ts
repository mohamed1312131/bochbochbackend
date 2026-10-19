import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { OrderService } from './orders.service'
import { ReturnService } from './returns/returns.service'
import { CampaignService } from './campaigns/campaigns.service'
import { ExchangeService } from './exchanges/exchanges.service'
import { IssueService } from './issues/issues.service'
import { RtoService } from './rto/rto.service'
import { PartialFulfillService } from './partial-fulfill/partial-fulfill.service'
import { BulkActionsService } from './bulk-actions/bulk-actions.service'
import {
  createOrderSchema,
  updateOrderStatusSchema,
  listOrdersQuerySchema,
} from './orders.schema'
import { createReturnSchema, updateReturnStatusSchema } from './returns/returns.schema'
import { createCampaignSchema, updateCampaignSchema } from './campaigns/campaigns.schema'
import { createExchangeSchema } from './exchanges/exchanges.schema'
import { createIssueSchema } from './issues/issues.schema'
import { markRtoSchema } from './rto/rto.schema'
import { partialFulfillSchema } from './partial-fulfill/partial-fulfill.schema'
import {
  bulkStatusSchema,
  bulkCancelSchema,
} from './bulk-actions/bulk-actions.schema'

const idParam = z.object({ id: z.string().uuid() })
const orderReturnParams = z.object({
  id: z.string().uuid(),
  returnId: z.string().uuid(),
})

export default async function orderRoutes(fastify: FastifyInstance) {
  const orderService = new OrderService(fastify.prisma)
  const returnService = new ReturnService(fastify.prisma, orderService)
  const campaignService = new CampaignService(fastify.prisma)
  const exchangeService = new ExchangeService(fastify.prisma)
  const issueService = new IssueService(fastify.prisma)
  const rtoService = new RtoService(fastify.prisma)
  const partialFulfillService = new PartialFulfillService(fastify.prisma)
  const bulkActionsService = new BulkActionsService(
    fastify.prisma,
    orderService,
  )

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

  fastify.delete(
    '/:id',
    {
      schema: { params: idParam },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      await orderService.softDelete(id, request.userId, request.boutiqueId)
      reply.status(204).send()
    },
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

  // ─── Exchanges ────────────────────────────────────────────────────────────

  fastify.get(
    '/:id/exchanges',
    { schema: { params: idParam }, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await exchangeService.list(id, request.userId, request.boutiqueId)
      reply.send({ exchanges: result })
    }
  )

  fastify.post(
    '/:id/exchanges',
    {
      schema: {
        params: idParam,
        body: createExchangeSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await exchangeService.create(id, request.userId, request.boutiqueId, body)
      reply.status(201).send(result)
    }
  )

  // ─── Issues (Lost / Damaged) ──────────────────────────────────────────────

  fastify.get(
    '/:id/issues',
    { schema: { params: idParam }, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await issueService.list(id, request.userId, request.boutiqueId)
      reply.send({ issues: result })
    }
  )

  fastify.post(
    '/:id/issues',
    {
      schema: {
        params: idParam,
        body: createIssueSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await issueService.create(id, request.userId, request.boutiqueId, body)
      reply.status(201).send(result)
    }
  )

  // ─── RTO (Return To Origin) ───────────────────────────────────────────────

  fastify.post(
    '/:id/rto',
    {
      schema: {
        params: idParam,
        body: markRtoSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await rtoService.markRto(id, request.userId, request.boutiqueId, body)
      reply.status(200).send(result)
    }
  )

  // ─── Partial fulfillment ──────────────────────────────────────────────────

  fastify.post(
    '/:id/partial-fulfill',
    {
      schema: {
        params: idParam,
        body: partialFulfillSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await partialFulfillService.partialFulfill(
        id,
        request.userId,
        request.boutiqueId,
        body,
      )
      reply.status(200).send(result)
    }
  )

  // ─── Bulk actions ─────────────────────────────────────────────────────────

  fastify.post(
    '/bulk/status',
    {
      schema: { body: bulkStatusSchema },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const result = await bulkActionsService.bulkUpdateStatus(
        body.orderIds,
        body.newStatus,
        request.userId,
        request.boutiqueId,
      )
      reply.send(result)
    },
  )

  fastify.post(
    '/bulk/cancel',
    {
      schema: { body: bulkCancelSchema },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const result = await bulkActionsService.bulkCancel(
        body.orderIds,
        request.userId,
        request.boutiqueId,
      )
      reply.send(result)
    },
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
