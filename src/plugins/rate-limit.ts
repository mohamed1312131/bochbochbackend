import fp from 'fastify-plugin'
import { FastifyInstance } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import { redis } from './redis'

/**
 * Global IP-based rate limit. Acts as a coarse anti-abuse net for
 * unauthenticated traffic and as a backstop on top of per-user limits.
 * Per-route per-user limits on business endpoints provide the real
 * protection — see the route files (products, orders, customers,
 * profit, images) and src/plugins/rate-limit-helpers.ts.
 */
async function rateLimitPlugin(fastify: FastifyInstance) {
  await fastify.register(rateLimit, {
    global: true,
    max: 1000,
    timeWindow: '1 minute',
    redis,
    keyGenerator: (request) => {
      return request.headers['x-forwarded-for'] as string
        || request.ip
    },
    errorResponseBuilder: (_request, context) => {
      return {
        statusCode: 429,
        error: 'Too Many Requests',
        message: `Rate limit exceeded. Try again in ${context.after}`,
        code: 'TOO_MANY_REQUESTS',
      }
    },
  })
}

export default fp(rateLimitPlugin, { name: 'rate-limit' })