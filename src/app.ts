import Fastify from 'fastify'
import * as Sentry from '@sentry/node'
import helmet from '@fastify/helmet'
import cors from '@fastify/cors'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'
import { env } from './config/env'
import { AppError } from './utils/errors'
import sentryPlugin from './plugins/sentry'
import prismaPlugin from './plugins/prisma'
import redisPlugin from './plugins/redis'
import rateLimitPlugin from './plugins/rate-limit'
import { boutiqueContext } from './middleware/boutique-context'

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
    origin: env.NODE_ENV === 'development'
      ? true
      : (origin, callback) => {
          // Allow requests with no Origin header (mobile apps, curl, server-to-server)
          if (!origin) return callback(null, true);

          const allowed = (env.CORS_ORIGINS || '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);

          if (allowed.includes(origin)) {
            return callback(null, true);
          }
          return callback(new Error(`CORS: origin ${origin} not allowed`), false);
        },
    credentials: true,
  });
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
    const { default: boutiqueRoutes } = await import('./modules/boutiques/boutiques.routes')
    await instance.register(boutiqueRoutes, { prefix: '/boutiques' })
  },
  { prefix: '/api/v1' }
)

await app.register(
  async (instance) => {
    const { default: subscriptionsRoutes } = await import('./modules/subscriptions/subscriptions.routes')
    await instance.register(subscriptionsRoutes, { prefix: '/subscriptions' })
  },
  { prefix: '/api/v1' }
)

await app.register(
  async (instance) => {
    const { default: usersRoutes } = await import('./modules/user/user.routes')
    await instance.register(usersRoutes, { prefix: '/users' })
  },
  { prefix: '/api/v1' }
)

await app.register(
  async (instance) => {
    const { default: goalsRoutes } = await import('./modules/goals/goals.routes')
    await instance.register(goalsRoutes, { prefix: '/goals' })
  },
  { prefix: '/api/v1' }
)

await app.register(
  async (instance) => {
    const { default: stockRoutes } = await import('./modules/stock/stock.routes')
    await instance.register(stockRoutes, { prefix: '/api/v1' })
  },
  { prefix: '' },
)

  // Boutique context: runs after per-route authenticate. The skip-list
  // covers paths that don't need a boutique scope (auth, user-level
  // settings, the boutiques list/by-id endpoints themselves) plus public
  // routes (health). GET /api/v1/boutiques/current intentionally NOT in
  // skip-list — it relies on request.boutiqueId.
  const BOUTIQUE_CONTEXT_SKIP_PATHS: RegExp[] = [
    /^\/health(\/|$)/,
    /^\/api\/v1\/auth(\/|$)/,
    /^\/api\/v1\/user(\/|$)/,
    /^\/api\/v1\/users(\/|$)/,
    /^\/api\/v1\/subscriptions(\/|$)/,
    // boutiques list (GET /) and by-id (GET /:uuid) — but NOT /current
    /^\/api\/v1\/boutiques\/?$/,
    /^\/api\/v1\/boutiques\/[0-9a-f-]{36}\/?$/i,
  ]

  app.addHook('preHandler', async (request, reply) => {
    const path = request.url.split('?')[0]
    if (BOUTIQUE_CONTEXT_SKIP_PATHS.some((re) => re.test(path))) return
    // Authenticate is per-route. If it didn't run (or failed), userId is
    // undefined — let the original auth-required handler reject; we don't
    // want to re-authenticate or mask its error here.
    if (!request.userId) return
    await boutiqueContext(request, reply)
  })

  // global error handler
  app.setErrorHandler((error: any, request, reply) => {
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

    // Real bugs only — 500s that aren't user-facing AppError responses.
    // beforeSend in sentry-bootstrap also filters AppError defensively;
    // this gate avoids the round-trip to Sentry SDK in the first place.
    if (statusCode === 500 && !(error instanceof AppError)) {
      Sentry.withScope((scope) => {
        scope.setUser({ id: request.userId ?? 'anonymous' })
        scope.setTag('route', request.routeOptions?.url ?? request.url)
        scope.setTag('method', request.method)
        scope.setContext('request', {
          requestId: request.id,
          statusCode,
          code,
        })
        Sentry.captureException(error)
      })
    }

    return reply.status(statusCode).send({
      statusCode,
      code,
      message,
    })
  })

  // health check — pings DB and Redis, returns 503 if either is down
  app.get('/health', async (request, reply) => {
    const checks: { api: 'ok'; db: 'ok' | 'fail'; redis: 'ok' | 'fail' } = {
      api: 'ok',
      db: 'fail',
      redis: 'fail',
    }
    let httpStatus = 200

    try {
      await app.prisma.$queryRaw`SELECT 1`
      checks.db = 'ok'
    } catch (err) {
      checks.db = 'fail'
      httpStatus = 503
      request.log.error({ err }, 'health check: db ping failed')
    }

    try {
      await app.redis.ping()
      checks.redis = 'ok'
    } catch (err) {
      checks.redis = 'fail'
      httpStatus = 503
      request.log.error({ err }, 'health check: redis ping failed')
    }

    return reply.code(httpStatus).send({
      status: httpStatus === 200 ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      checks,
    })
  })

  return app
}