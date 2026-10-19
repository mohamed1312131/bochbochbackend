import fp from 'fastify-plugin'
import { FastifyInstance } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { tenantGuardExtension } from '../lib/prisma-tenant-guard'

const SOFT_DELETE_MODELS = [
  'User',
  'Product',
  'ProductVariant',
  'Order',
  'Customer',
  'Return',
] as const

const basePrisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development'
    ? ['query', 'error', 'warn']
    : ['error'],
})

function shouldFilter(model: string | undefined): boolean {
  if (!model) return false
  return (SOFT_DELETE_MODELS as readonly string[]).includes(model)
}

const prisma = basePrisma.$extends({
  name: 'softDelete',
  query: {
    $allModels: {
      async findMany({ model, args, query }) {
        if (shouldFilter(model)) {
          args.where = { ...args.where, deletedAt: null }
        }
        return query(args)
      },
      async findFirst({ model, args, query }) {
        if (shouldFilter(model)) {
          args.where = { ...args.where, deletedAt: null }
        }
        return query(args)
      },
      async findFirstOrThrow({ model, args, query }) {
        if (shouldFilter(model)) {
          args.where = { ...args.where, deletedAt: null }
        }
        return query(args)
      },
      async count({ model, args, query }) {
        if (shouldFilter(model)) {
          args.where = { ...args.where, deletedAt: null }
        }
        return query(args)
      },
      async aggregate({ model, args, query }) {
        if (shouldFilter(model)) {
          args.where = { ...args.where, deletedAt: null }
        }
        return query(args)
      },
      async groupBy({ model, args, query }) {
        if (shouldFilter(model)) {
          args.where = { ...args.where, deletedAt: null }
        }
        return query(args)
      },
      // findUnique intentionally NOT extended.
      // It only accepts unique fields. Code that needs soft-delete-aware
      // unique lookup must use findFirst with the unique field in `where`.
    },
  },
}).$extends(tenantGuardExtension)

export type ExtendedPrismaClient = typeof prisma

/**
 * UNSAFE Prisma client without the tenant-guard or soft-delete extensions.
 *
 * Use ONLY for:
 *   - Admin dashboard queries that intentionally span boutiques
 *   - Cron jobs operating cross-boutique
 *   - Database migrations / backfills
 *   - Restore flows that need to see soft-deleted rows
 *
 * NEVER use this for routes or services that handle authenticated user
 * requests. Use `prisma` instead — the guard prevents accidental
 * cross-boutique data exposure.
 */
export const prismaUnsafe = basePrisma

// Back-compat alias for existing soft-delete-bypass call sites.
export const prismaRaw = basePrisma

async function prismaPlugin(fastify: FastifyInstance) {
  await basePrisma.$connect()

  fastify.decorate('prisma', prisma)

  fastify.addHook('onClose', async () => {
    await basePrisma.$disconnect()
  })
}

export default fp(prismaPlugin, { name: 'prisma' })
export { prisma }
