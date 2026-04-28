// Sentry.init runs in src/lib/sentry-bootstrap.ts, imported first in src/server.ts.
import fp from 'fastify-plugin'
import { FastifyInstance } from 'fastify'
import * as Sentry from '@sentry/node'
import { env } from '../config/env'

async function sentryPlugin(fastify: FastifyInstance) {
  if (!env.SENTRY_DSN) return

  // Capture is centralized in the global error handler (src/app.ts) so we
  // don't double-record. We only own the graceful-shutdown flush here.
  fastify.addHook('onClose', async () => {
    await Sentry.close(2000)
  })
}

export default fp(sentryPlugin, { name: 'sentry' })
