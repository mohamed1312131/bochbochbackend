import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
import { ProductService } from './products.service'
import { VariantService } from './variants.service'
import {
  createProductSchema,
  updateProductSchema,
  quickStockUpdateSchema,
  attachImageSchema,
  listProductsQuerySchema,
} from './products.schema'
import {
  createVariantSchema,
  updateVariantSchema,
} from './variants.schema'
import type { SubscriptionTier } from './products.types'

export default async function productRoutes(fastify: FastifyInstance) {
  const productService = new ProductService(fastify.prisma)
  const variantService = new VariantService(fastify.prisma)

  // All product routes require authentication
  fastify.addHook('preHandler', authenticate)

  // ─── Products ─────────────────────────────────────────────────────────────

  fastify.get(
    '/',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = listProductsQuerySchema.parse(request.query)
      const result = await productService.list(request.userId, query)
      reply.send(result)
    }
  )

  fastify.get(
    '/:id',
    async (
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply
    ) => {
      const result = await productService.getById(
        request.params.id,
        request.userId
      )
      reply.send(result)
    }
  )

  fastify.post(
    '/',
    {
      schema: { body: createProductSchema },
      preHandler: requireActiveSubscription,
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { name, description, category, baseCostPrice, baseSellPrice, initialStock } =
        request.body as any
      const result = await productService.create(
        request.userId,
        request.userTier as SubscriptionTier,
        { name, description, category, baseCostPrice, baseSellPrice, initialStock }
      )
      reply.status(201).send(result)
    }
  )

  fastify.put(
    '/:id',
    {
      schema: { body: updateProductSchema },
      preHandler: requireActiveSubscription,
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const id = (request.params as { id: string }).id
      const result = await productService.update(
        id,
        request.userId,
        body
      )
      reply.send(result)
    }
  )

  fastify.delete(
    '/:id',
    { preHandler: requireActiveSubscription },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string }
      const result = await productService.delete(
        id,
        request.userId
      )
      reply.send(result)
    }
  )

  // ─── Stock ────────────────────────────────────────────────────────────────

  fastify.patch(
    '/:id/stock',
    {
      schema: { body: quickStockUpdateSchema },
      preHandler: requireActiveSubscription,
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { quantity, variantUpdatedAt } = request.body as any
      const id = (request.params as { id: string }).id
      const result = await productService.quickStockUpdate(
        id,
        request.userId,
        { quantity, variantUpdatedAt }
      )
      reply.send(result)
    }
  )

  // ─── Images ───────────────────────────────────────────────────────────────

  fastify.post(
    '/:id/images',
    {
      schema: { body: attachImageSchema },
      preHandler: requireActiveSubscription,
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { cloudinaryPublicId, url, isPrimary, altText } = request.body as any
      const id = (request.params as { id: string }).id
      const result = await productService.attachImage(
        id,
        request.userId,
        { cloudinaryPublicId, url, isPrimary, altText }
      )
      reply.status(201).send(result)
    }
  )

  fastify.delete(
    '/:id/images/:imageId',
    { preHandler: requireActiveSubscription },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id, imageId } = request.params as { id: string; imageId: string }
      const result = await productService.removeImage(
        id,
        imageId,
        request.userId
      )
      reply.send(result)
    }
  )

  // ─── Variants ─────────────────────────────────────────────────────────────

  fastify.get(
    '/:productId/variants',
    async (
      request: FastifyRequest<{ Params: { productId: string } }>,
      reply: FastifyReply
    ) => {
      const result = await variantService.list(
        request.params.productId,
        request.userId
      )
      reply.send(result)
    }
  )

  fastify.post(
    '/:productId/variants',
    {
      schema: { body: createVariantSchema },
      preHandler: requireActiveSubscription,
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const productId = (request.params as { productId: string }).productId
      const result = await variantService.create(
        productId,
        request.userId,
        body
      )
      reply.status(201).send(result)
    }
  )

  fastify.put(
    '/:productId/variants/:variantId',
    {
      schema: { body: updateVariantSchema },
      preHandler: requireActiveSubscription,
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as any
      const params = request.params as { productId: string; variantId: string }
      const result = await variantService.update(
        params.productId,
        params.variantId,
        request.userId,
        body
      )
      reply.send(result)
    }
  )

  fastify.delete(
    '/:productId/variants/:variantId',
    { preHandler: requireActiveSubscription },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { productId, variantId } = request.params as { productId: string; variantId: string }
      const result = await variantService.delete(
        productId,
        variantId,
        request.userId
      )
      reply.send(result)
    }
  )
}