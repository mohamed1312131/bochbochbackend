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
    // Use Fastify's parsed `request.ip` rather than the raw X-Forwarded-For
    // header. With `trustProxy: true` set on the Fastify instance, `request.ip`
    // returns the left-most untrusted hop and respects the trust chain.
    // Reading the header directly let any client rotate it to bypass the
    // bucket (one new bucket per spoofed value).
    keyGenerator: (request) => request.ip,
    // Fail open if Redis is unavailable so a Redis blip doesn't take down
    // every endpoint with a 500.
    skipOnError: true,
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