import Fastify from 'fastify'
import helmet from '@fastify/helmet'
import cors from '@fastify/cors'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'
import { env } from './config/env'
import sentryPlugin from './plugins/sentry'
import prismaPlugin from './plugins/prisma'
import redisPlugin from './plugins/redis'
import rateLimitPlugin from './plugins/rate-limit'

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: env.NODE_ENV === 'development' ? 'info' : 'warn',
    },
    trustProxy: true,
  })

  // Set Zod type providers before registering plugins
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  // plugins — order matters
  await app.register(sentryPlugin)
  await app.register(prismaPlugin)
  await app.register(redisPlugin)
  await app.register(helmet, { global: true })
  await app.register(cors, {
    origin: env.NODE_ENV === 'development' ? true : false,
    credentials: true,
  })
  await app.register(cookie, {
    secret: env.JWT_SECRET,
    parseOptions: {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
    },
  })
  await app.register(rateLimitPlugin)
  await app.register((await import('./plugins/ai-enforcement')).default)
  await app.register(multipart, {
    limits: {
      fileSize: 2 * 1024 * 1024,
      files: 1,
    },
  })

  // Register auth routes with /api/v1 prefix
  await app.register(
    async (instance) => {
      const { default: authRoutes } = await import('./modules/auth/auth.routes')
      await instance.register(authRoutes, { prefix: '/auth' })
    },
    { prefix: '/api/v1' }
  )
  await app.register(
  async (instance) => {
    const { default: productRoutes } = await import('./modules/products/products.routes')
    await instance.register(productRoutes, { prefix: '/products' })
  },
  { prefix: '/api/v1' }
)
  await app.register(
    async (instance) => {
      const { default: imageRoutes } = await import('./modules/images/images.routes')
      await instance.register(imageRoutes, { prefix: '/images' })
    },
    { prefix: '/api/v1' }
  )
  await app.register(
  async (instance) => {
    const { default: orderRoutes } = await import('./modules/orders/orders.routes')
    await instance.register(orderRoutes, { prefix: '/orders' })
  },
  { prefix: '/api/v1' }
)
await app.register(
  async (instance) => {
    const { default: customerRoutes } = await import('./modules/customers/customers.routes')
    await instance.register(customerRoutes, { prefix: '/customers' })
  },
  { prefix: '/api/v1' }
)
await app.register(
  async (instance) => {
    const { default: profitRoutes } = await import('./modules/profit/profit.routes')
    await instance.register(profitRoutes, { prefix: '/profit' })
  },
  { prefix: '/api/v1' }
)

await app.register(
  async (instance) => {
    const { default: dashboardRoutes } = await import('./modules/dashboard/dashboard.routes')
    await instance.register(dashboardRoutes, { prefix: '/dashboard' })
  },
  { prefix: '/api/v1' }
)

await app.register(
  async (instance) => {
    const { default: aiRoutes } = await import('./modules/ai/ai.routes')
    await instance.register(aiRoutes, { prefix: '/ai' })
  },
  { prefix: '/api/v1' }
)

  // global error handler
  app.setErrorHandler((error: any, _request, reply) => {
    app.log.error(error)

    const statusCode = 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : 500

    const message = statusCode === 500
      ? 'Internal server error'
      : error.message ?? 'Internal server error'

    const code = 'code' in error && typeof error.code === 'string'
      ? error.code
      : 'INTERNAL_ERROR'

    return reply.status(statusCode).send({
      statusCode,
      code,
      message,
    })
  })

  // health check
  app.get('/health', async () => {
    return { status: 'ok', timestamp: new Date().toISOString() }
  })

  return app
}