import 'dotenv/config'
import { initPostHog, captureEvent, shutdownPostHog } from '../src/lib/posthog-client'

async function main() {
  initPostHog()
  captureEvent('smoke-test-user-id', 'smoke_test_event', {
    test: true,
    note: 'Stage 5B smoke',
  })
  await shutdownPostHog()
  console.log('Fired smoke_test_event for distinct_id=smoke-test-user-id')
  console.log('Check posthog.com → project → Activity within 60s.')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
