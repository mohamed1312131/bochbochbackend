import 'dotenv/config'
import { buildApp } from './app'
import { env } from './config/env'
import { startTrialCheckJob } from './jobs/trial-check'

async function start() {
  const app = await buildApp()

  try {
    await app.listen({ port: env.PORT, host: env.HOST })
    console.log(`🚀 Server running at http://${env.HOST}:${env.PORT}`)

    // Start background jobs
    startTrialCheckJob()
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

start()