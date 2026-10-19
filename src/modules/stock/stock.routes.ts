import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { StockService } from './stock.service'
import { CategoryService } from './categories.service'
import { BundleService } from './bundle.service'
import {
  restockSchema,
  adjustSchema,
  movementFiltersSchema,
  dormantDaysSchema,
} from './stock.schema'
import { createCategorySchema, updateCategorySchema } from './categories.schema'
import { setBundleComponentsSchema } from './bundle.schema'

const updateStockSettingsSchema = z.object({
  defaultLowStockThreshold: z.number().int().min(0).optional(),
  backorderEnabledDefault: z.boolean().optional(),
  deadStockDays: z.number().int().min(1).max(365).optional(),
})

const dateRangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
})

const dateRangeWithLimitSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(5),
})

const lowMovementsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

function ensureBoutiqueMatch(
  request: FastifyRequest,
  reply: FastifyReply,
): boolean {
  const params = request.params as { boutiqueId?: string }
  if (params.boutiqueId !== request.boutiqueId) {
    reply.status(403).send({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Accès refusé.',
    })
    return false
  }
  return true
}

export default async function stockRoutes(fastify: FastifyInstance) {
  const stockService = new StockService(fastify.prisma)
  const categoryService = new CategoryService(fastify.prisma)
  const bundleService = new BundleService(fastify.prisma)

  const rl = userRateLimit({ max: 60, nameSpace: 'rl:stock:' })

  fastify.addHook('preHandler', authenticate)

  // ─── Variant stock state ─────────────────────────────────────

  fastify.get(
    '/variants/:variantId/stock-state',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { variantId } = request.params as { variantId: string }
      const result = await stockService.getStockState(variantId, request.boutiqueId)
      reply.send(result)
    },
  )

  // ─── Restock ─────────────────────────────────────────────────

  fastify.post(
    '/variants/:variantId/restock',
    { preHandler: requireActiveSubscription, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { variantId } = request.params as { variantId: string }
      const headerKey = request.headers['idempotency-key']
      const rawBody = (request.body ?? {}) as Record<string, unknown>
      if (typeof headerKey === 'string' && !rawBody.idempotencyKey) {
        rawBody.idempotencyKey = headerKey
      }
      const body = restockSchema.parse(rawBody)
      const result = await stockService.restock(
        variantId,
        request.userId,
        request.boutiqueId,
        body,
      )
      reply.status(201).send(result)
    },
  )

  // ─── Adjust ──────────────────────────────────────────────────

  fastify.post(
    '/variants/:variantId/adjust',
    { preHandler: requireActiveSubscription, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { variantId } = request.params as { variantId: string }
      const headerKey = request.headers['idempotency-key']
      const rawBody = (request.body ?? {}) as Record<string, unknown>
      if (typeof headerKey === 'string' && !rawBody.idempotencyKey) {
        rawBody.idempotencyKey = headerKey
      }
      const body = adjustSchema.parse(rawBody)
      const result = await stockService.adjust(
        variantId,
        request.userId,
        request.boutiqueId,
        body,
      )
      reply.status(201).send(result)
    },
  )

  // ─── Movements log ───────────────────────────────────────────

  fastify.get(
    '/variants/:variantId/movements',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { variantId } = request.params as { variantId: string }
      const filters = movementFiltersSchema.parse(request.query)
      const result = await stockService.getMovements(
        variantId,
        request.boutiqueId,
        filters,
      )
      reply.send(result)
    },
  )

  // ─── Stock reports ───────────────────────────────────────────

  fastify.get(
    '/boutiques/:boutiqueId/stock/value',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      reply.send(await stockService.getStockValue(request.boutiqueId))
    },
  )

  fastify.get(
    '/boutiques/:boutiqueId/stock/low',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      reply.send(await stockService.getLowStock(request.boutiqueId))
    },
  )

  fastify.get(
    '/boutiques/:boutiqueId/stock/dead',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const { dormantDays, cursor, limit } = dormantDaysSchema.parse(request.query)
      reply.send(
        await stockService.getDeadStock(request.boutiqueId, dormantDays, cursor, limit),
      )
    },
  )

  fastify.get(
    '/boutiques/:boutiqueId/stock/shrinkage',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const { from, to } = dateRangeSchema.parse(request.query)
      reply.send(
        await stockService.getShrinkage(request.boutiqueId, from, to),
      )
    },
  )

  fastify.get(
    '/boutiques/:boutiqueId/stock/off-sale-outflow',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const { from, to } = dateRangeSchema.parse(request.query)
      reply.send(
        await stockService.getOffSaleOutflow(request.boutiqueId, from, to),
      )
    },
  )

  fastify.get(
    '/boutiques/:boutiqueId/stock/best-sellers',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const { from, to, limit } = dateRangeWithLimitSchema.parse(request.query)
      reply.send(
        await stockService.getBestSellers(request.boutiqueId, from, to, limit),
      )
    },
  )

  fastify.get(
    '/boutiques/:boutiqueId/stock/slow-movers',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const { from, to, limit } = dateRangeWithLimitSchema.parse(request.query)
      reply.send(
        await stockService.getSlowMovers(request.boutiqueId, from, to, limit),
      )
    },
  )

  fastify.get(
    '/boutiques/:boutiqueId/stock/low-movements',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const { limit } = lowMovementsSchema.parse(request.query)
      reply.send(await stockService.getLowStockMovements(request.boutiqueId, limit))
    },
  )

  // ─── Stock settings ──────────────────────────────────────────

  fastify.get(
    '/boutiques/:boutiqueId/stock/settings',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      reply.send(await stockService.getStockSettings(request.boutiqueId))
    },
  )

  fastify.patch(
    '/boutiques/:boutiqueId/stock/settings',
    { preHandler: requireActiveSubscription, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const body = updateStockSettingsSchema.parse(request.body)
      reply.send(await stockService.updateStockSettings(request.boutiqueId, body))
    },
  )

  // ─── Categories ──────────────────────────────────────────────

  fastify.get(
    '/boutiques/:boutiqueId/categories',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      reply.send(await categoryService.list(request.boutiqueId))
    },
  )

  fastify.post(
    '/boutiques/:boutiqueId/categories',
    { preHandler: requireActiveSubscription, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const body = createCategorySchema.parse(request.body)
      reply.status(201).send(await categoryService.create(request.boutiqueId, body))
    },
  )

  fastify.patch(
    '/boutiques/:boutiqueId/categories/:categoryId',
    { preHandler: requireActiveSubscription, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const { categoryId } = request.params as { categoryId: string }
      const body = updateCategorySchema.parse(request.body)
      reply.send(await categoryService.update(categoryId, request.boutiqueId, body))
    },
  )

  fastify.delete(
    '/boutiques/:boutiqueId/categories/:categoryId',
    { preHandler: requireActiveSubscription, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!ensureBoutiqueMatch(request, reply)) return
      const { categoryId } = request.params as { categoryId: string }
      reply.send(await categoryService.delete(categoryId, request.boutiqueId))
    },
  )

  // ─── Bundles ─────────────────────────────────────────────────

  fastify.get(
    '/products/:productId/components',
    { config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { productId } = request.params as { productId: string }
      reply.send(await bundleService.getComponents(productId, request.boutiqueId))
    },
  )

  fastify.post(
    '/products/:productId/components',
    { preHandler: requireActiveSubscription, config: { rateLimit: rl } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { productId } = request.params as { productId: string }
      const body = setBundleComponentsSchema.parse(request.body)
      reply
        .status(201)
        .send(await bundleService.setComponents(productId, request.boutiqueId, body))
    },
  )
}
