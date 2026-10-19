import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { authenticate } from '../../middleware/authenticate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import { BadRequestError } from '../../utils/errors'
import { captureEvent } from '../../lib/posthog-client'
import { BoutiquesService } from './boutiques.service'
import { boutiquePatchBody } from './boutiques.schema'

const idParam = z.object({ id: z.string().uuid() })

export default async function boutiqueRoutes(fastify: FastifyInstance) {
  const service = new BoutiquesService(fastify.prisma)
  const rl = userRateLimit({ max: 30, nameSpace: 'rl:boutiques:' })
  const rlLogo = userRateLimit({ max: 10, nameSpace: 'rl:boutiques:logo:' })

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
      const boutique = await service.getCurrent(request.userId, request.boutiqueId)
      reply.send(boutique)
    },
  )

  fastify.patch(
    '/current',
    {
      schema: { body: boutiquePatchBody },
      config: { rateLimit: rl },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const patch = request.body as Record<string, unknown>
      const { before, after } = await service.update(
        request.boutiqueId,
        request.userId,
        patch,
      )

      const wasOnboarded = !!(before.name && before.category && before.city)
      const isNowOnboarded = !!(after.name && after.category && after.city)
      if (!wasOnboarded && isNowOnboarded) {
        captureEvent(request.userId, 'onboarding_step_1_complete', {
          category: after.category ?? 'unknown',
          city: after.city ?? 'unknown',
        })
      }

      reply.send(after)
    },
  )

  fastify.post(
    '/current/logo',
    { config: { rateLimit: rlLogo } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const data = await request.file()
      if (!data) throw new BadRequestError('No file provided.')

      const chunks: Buffer[] = []
      for await (const chunk of data.file) {
        chunks.push(chunk)
      }
      const fileBuffer = Buffer.concat(chunks)

      const result = await service.updateLogo(
        request.boutiqueId,
        request.userId,
        fileBuffer,
        data.mimetype,
        fileBuffer.length,
      )
      reply.send(result)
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
