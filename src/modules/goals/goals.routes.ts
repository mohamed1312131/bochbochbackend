import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'
import { userRateLimit } from '../../plugins/rate-limit-helpers'
import {
  createGoalBody,
  goalIdParam,
  historyQuery,
  selfReportBody,
} from './goals.schema'
import {
  answerSelfReport,
  createGoal,
  getActiveGoal,
  getGoalHistory,
  skipGoal,
} from './goals.service'

export default async function goalsRoutes(fastify: FastifyInstance) {
  const rl = userRateLimit({ max: 60, nameSpace: 'rl:goals:' })
  const rlSelfReport = {
    ...userRateLimit({ max: 5, nameSpace: 'rl:goals:self-report:' }),
    timeWindow: '1 hour',
  }

  // ─── Authenticated sub-plugin ─────────────────────────────────────────────
  // Plugin-scoped authenticate hook runs before the global boutique-context
  // preHandler so request.userId is populated → boutiqueId resolves.
  await fastify.register(async (instance) => {
    instance.addHook('preHandler', authenticate)

    instance.get(
      '/',
      {
        preHandler: requireActiveSubscription,
        config: { rateLimit: rl },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const goal = await getActiveGoal(request.boutiqueId)
        return reply.send(goal)
      },
    )

    instance.post(
      '/',
      {
        schema: { body: createGoalBody },
        preHandler: requireActiveSubscription,
        config: { rateLimit: rl },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const body = request.body as {
          kind: 'TRACKED' | 'SELF_REPORT'
          goalType?: 'REVENUE' | 'PROFIT' | 'ORDERS' | 'NEW_CUSTOMERS'
          targetValue?: number
          label?: string
        }
        const goal = await createGoal(request.boutiqueId, request.userId, body)
        return reply.code(201).send(goal)
      },
    )

    instance.get(
      '/history',
      {
        schema: { querystring: historyQuery },
        preHandler: requireActiveSubscription,
        config: { rateLimit: rl },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const q = request.query as { cursor?: string; limit: number }
        const result = await getGoalHistory(request.boutiqueId, q.cursor, q.limit)
        return reply.send(result)
      },
    )

    instance.patch(
      '/:goalId/skip',
      {
        schema: { params: goalIdParam },
        preHandler: requireActiveSubscription,
        config: { rateLimit: rl },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { goalId } = request.params as { goalId: string }
        await skipGoal(request.boutiqueId, goalId)
        return reply.send({ ok: true })
      },
    )

    instance.post(
      '/:goalId/self-report',
      {
        schema: { params: goalIdParam, body: selfReportBody },
        preHandler: requireActiveSubscription,
        config: { rateLimit: rl },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { goalId } = request.params as { goalId: string }
        const { achieved } = request.body as { achieved: boolean }
        await answerSelfReport(goalId, achieved, request.boutiqueId)
        return reply.send({ ok: true })
      },
    )
  })

  // ─── Capability-token email links (no auth) ───────────────────────────────
  // Separate sub-plugin so the authenticate hook doesn't apply.
  await fastify.register(async (instance) => {
    instance.get(
      '/:goalId/self-report/yes',
      {
        schema: { params: goalIdParam },
        config: { rateLimit: rlSelfReport },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { goalId } = request.params as { goalId: string }
        try {
          await answerSelfReport(goalId, true)
        } catch {
          /* idempotent UX */
        }
        return reply
          .type('text/html')
          .send('<html><body><h1>Merci !</h1><p>Réponse enregistrée. Bonne continuation 👏</p></body></html>')
      },
    )

    instance.get(
      '/:goalId/self-report/no',
      {
        schema: { params: goalIdParam },
        config: { rateLimit: rlSelfReport },
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { goalId } = request.params as { goalId: string }
        try {
          await answerSelfReport(goalId, false)
        } catch {
          /* idempotent UX */
        }
        return reply
          .type('text/html')
          .send('<html><body><h1>Merci !</h1><p>Réponse enregistrée. On essaiera mieux le prochain mois 💪</p></body></html>')
      },
    )
  })
}
