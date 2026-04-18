import fp from 'fastify-plugin'
import { FastifyInstance } from 'fastify'
import * as Sentry from '@sentry/node'
import { env } from '../config/env'

async function sentryPlugin(fastify: FastifyInstance) {
  if (!env.SENTRY_DSN) return

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: env.NODE_ENV === 'production' ? 0.2 : 1.0,
  })

  fastify.addHook('onError', async (_request, _reply, error) => {
    Sentry.captureException(error)
  })

  fastify.addHook('onClose', async () => {
    await Sentry.close(2000)
  })
}

export default fp(sentryPlugin, { name: 'sentry' })