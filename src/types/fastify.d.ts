import { Redis } from 'ioredis'
import { FastifyInstance } from 'fastify'
import type { ExtendedPrismaClient } from '../plugins/prisma'

declare module 'fastify' {
  interface FastifyInstance {
    prisma: ExtendedPrismaClient
    redis: Redis
  }

  interface FastifyRequest {
    userId: string
    userTier: string
    userStatus: string
    boutiqueId: string
    server: FastifyInstance
  }
}
