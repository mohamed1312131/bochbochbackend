import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { CustomerService } from './customers.service'
import { CustomerNotesService } from './notes/customer-notes.service'
import {
  createNoteSchema,
  updateNoteSchema,
} from './notes/customer-notes.schema'
import { CustomerAddressesService } from './addresses/customer-addresses.service'
import {
  createAddressSchema,
  updateAddressSchema,
} from './addresses/customer-addresses.schema'
import {
  listCustomersQuerySchema,
  searchCustomersSchema,
  updateCustomerSchema,
  updateCustomerTogglesSchema,
  updateCustomerProfileSchema,
  updateCustomerRiskSchema,
  listCustomerOrdersQuerySchema,
} from './customers.schema'

const idParam = z.object({ id: z.string().uuid() })
const customerNoteParams = z.object({
  id: z.string().uuid(),
  noteId: z.string().uuid(),
})
const customerAddressParams = z.object({
  id: z.string().uuid(),
  addrId: z.string().uuid(),
})

export default async function customerRoutes(fastify: FastifyInstance) {
  const customerService = new CustomerService(fastify.prisma)
  const customerNotesService = new CustomerNotesService(fastify.prisma)
  const customerAddressesService = new CustomerAddressesService(fastify.prisma)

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
      const result = await customerService.update(
        id,
        request.userId,
        request.boutiqueId,
        updateCustomerSchema.parse(request.body),
      )
      reply.send(result)
    }
  )

  // ─── Toggles (block + require-prepayment) ─────────────────────────────────

  fastify.patch(
    '/:id/toggles',
    {
      schema: {
        params: idParam,
        body: updateCustomerTogglesSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await customerService.updateToggles(
        id,
        request.userId,
        request.boutiqueId,
        updateCustomerTogglesSchema.parse(request.body),
      )
      reply.send(result)
    }
  )

  // ─── Profile (birthday + channel + tags) ──────────────────────────────────

  fastify.patch(
    '/:id/profile',
    {
      schema: {
        params: idParam,
        body: updateCustomerProfileSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await customerService.updateProfile(
        id,
        request.userId,
        request.boutiqueId,
        updateCustomerProfileSchema.parse(request.body),
      )
      reply.send(result)
    }
  )

  // ─── Risk (level + reason) ────────────────────────────────────────────────

  fastify.patch(
    '/:id/risk',
    {
      schema: {
        params: idParam,
        body: updateCustomerRiskSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await customerService.updateRisk(
        id,
        request.userId,
        request.boutiqueId,
        updateCustomerRiskSchema.parse(request.body),
      )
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

  // ─── Customer Notes ───────────────────────────────────────────────────────

  fastify.get(
    '/:id/notes',
    { schema: { params: idParam }, config: { rateLimit: rlList } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await customerNotesService.list(
        id,
        request.userId,
        request.boutiqueId,
      )
      reply.send({ notes: result })
    },
  )

  fastify.post(
    '/:id/notes',
    {
      schema: { params: idParam, body: createNoteSchema },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await customerNotesService.create(
        id,
        request.userId,
        request.boutiqueId,
        body,
      )
      reply.status(201).send(result)
    },
  )

  fastify.patch(
    '/:id/notes/:noteId',
    {
      schema: { params: customerNoteParams, body: updateNoteSchema },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id, noteId } = request.params as {
        id: string
        noteId: string
      }
      const body = request.body as any
      const result = await customerNotesService.update(
        id,
        noteId,
        request.userId,
        request.boutiqueId,
        body,
      )
      reply.send(result)
    },
  )

  fastify.delete(
    '/:id/notes/:noteId',
    {
      schema: { params: customerNoteParams },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id, noteId } = request.params as {
        id: string
        noteId: string
      }
      await customerNotesService.softDelete(
        id,
        noteId,
        request.userId,
        request.boutiqueId,
      )
      reply.status(204).send()
    },
  )

  // ─── Customer Addresses ───────────────────────────────────────────────────

  fastify.get(
    '/:id/addresses',
    { schema: { params: idParam }, config: { rateLimit: rlList } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await customerAddressesService.list(
        id,
        request.userId,
        request.boutiqueId,
      )
      reply.send({ addresses: result })
    },
  )

  fastify.post(
    '/:id/addresses',
    {
      schema: { params: idParam, body: createAddressSchema },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const body = request.body as any
      const result = await customerAddressesService.create(
        id,
        request.userId,
        request.boutiqueId,
        body,
      )
      reply.status(201).send(result)
    },
  )

  fastify.patch(
    '/:id/addresses/:addrId',
    {
      schema: {
        params: customerAddressParams,
        body: updateAddressSchema,
      },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id, addrId } = request.params as {
        id: string
        addrId: string
      }
      const body = request.body as any
      const result = await customerAddressesService.update(
        id,
        addrId,
        request.userId,
        request.boutiqueId,
        body,
      )
      reply.send(result)
    },
  )

  fastify.delete(
    '/:id/addresses/:addrId',
    {
      schema: { params: customerAddressParams },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id, addrId } = request.params as {
        id: string
        addrId: string
      }
      await customerAddressesService.softDelete(
        id,
        addrId,
        request.userId,
        request.boutiqueId,
      )
      reply.status(204).send()
    },
  )

  fastify.patch(
    '/:id/addresses/:addrId/default',
    {
      schema: { params: customerAddressParams },
      preHandler: requireActiveSubscription,
      config: { rateLimit: rlList },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id, addrId } = request.params as {
        id: string
        addrId: string
      }
      const result = await customerAddressesService.setDefault(
        id,
        addrId,
        request.userId,
        request.boutiqueId,
      )
      reply.send(result)
    },
  )
}
