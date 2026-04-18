import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
import { ImageService } from './images.service'
import { BadRequestError } from '../../utils/errors'

export default async function imageRoutes(fastify: FastifyInstance) {
  const imageService = new ImageService(fastify.prisma)

  fastify.addHook('preHandler', authenticate)

  fastify.post(
    '/upload',
    { preHandler: requireActiveSubscription },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const data = await request.file()

      if (!data) {
        throw new BadRequestError('No file provided.')
      }

      const chunks: Buffer[] = []
      for await (const chunk of data.file) {
        chunks.push(chunk)
      }
      const fileBuffer = Buffer.concat(chunks)

      const result = await imageService.upload(
        request.userId,
        fileBuffer,
        data.mimetype,
        fileBuffer.length
      )

      reply.status(201).send(result)
    }
  )
}