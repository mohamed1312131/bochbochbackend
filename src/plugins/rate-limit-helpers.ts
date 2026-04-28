/**
 * Per-route per-user rate limiter for business endpoints.
 *
 * IMPORTANT BEHAVIOR NOTES:
 * - @fastify/rate-limit creates a SEPARATE Redis bucket per route URL.
 *   The `nameSpace` parameter is NOT honored at per-route config level
 *   (the plugin overrides it with `fastify-rate-limit-<METHOD><URL>-`).
 *   Two different routes will never share a counter, even with the same
 *   keyGenerator output. We accept this; per-route granularity is fine
 *   for v1 since each endpoint has a different cost profile anyway.
 * - keyGenerator returns `user:<userId>` when authenticated, `ip:<ip>`
 *   as a fallback. Hook timing is `preHandler` so request.userId is
 *   already populated by authenticate middleware.
 * - skipOnError: true makes fail-open explicit — if Redis is down,
 *   requests pass through rather than blocking the business.
 * - For cross-route bucket sharing in the future (e.g., truly capping
 *   "all order operations" at 60/min total), we'd need a custom
 *   preHandler doing ZADD/ZREMRANGEBYSCORE/ZCARD against a shared
 *   Redis key — see auth.routes.ts for the pattern. Not done in v1.
 */
import { redis } from './redis'
export function userRateLimit(opts: { max: number; nameSpace: string }) {
  return {
    max: opts.max,
    timeWindow: '1 minute',
    nameSpace: opts.nameSpace,
    redis,
    skipOnError: true,
    hook: 'preHandler' as const,
    keyGenerator: (request: { userId?: string; ip: string }) =>
      request.userId ? `user:${request.userId}` : `ip:${request.ip}`,
    errorResponseBuilder: (
      _request: unknown,
      context: { after: string },
    ) => ({
      statusCode: 429,
      error: 'Too Many Requests',
      message: `Rate limit exceeded. Try again in ${context.after}`,
      code: 'TOO_MANY_REQUESTS',
    }),
  }
}
