import './lib/sentry-bootstrap'
import 'dotenv/config'
import * as Sentry from '@sentry/node'
import { buildApp } from './app'
import { env } from './config/env'
import { startTrialCheckJob } from './jobs/trial-check'

async function start() {
  const app = await buildApp()

  process.on('SIGTERM', async () => {
    try {
      await app.close()
    } finally {
      await Sentry.close(2000).catch(() => {})
      process.exit(0)
    }
  })

  process.on('SIGINT', async () => {
    try {
      await app.close()
    } finally {
      await Sentry.close(2000).catch(() => {})
      process.exit(0)
    }
  })

  try {
    await app.listen({ port: env.PORT, host: env.HOST })
    console.log(`🚀 Server running at http://${env.HOST}:${env.PORT}`)

    // Start background jobs
    startTrialCheckJob()
  } catch (err) {
    app.log.error(err)
    Sentry.captureException(err)
    await Sentry.close(2000).catch(() => {})
    process.exit(1)
  }
}

start()
