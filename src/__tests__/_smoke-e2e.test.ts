/**
 * Sanity-check that the e2e infra is wired:
 *   - globalSetup swapped DATABASE_URL → test DB
 *   - buildTestApp() loads all routes
 *   - app.inject delivers a real HTTP-like response
 *
 * If this fails, no other e2e suite will work — fix infra first.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { buildTestApp, closeTestApp, call } from '../test-helpers/e2e-helpers'

describe('e2e infrastructure', () => {
  beforeAll(async () => {
    await buildTestApp()
  })
  afterAll(async () => {
    await closeTestApp()
  })

  it('GET /health returns 200 + checks pass', async () => {
    const app = await buildTestApp()
    const res = await call(app, { method: 'GET', url: '/health' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.status).toBe('ok')
    expect(body.checks.api).toBe('ok')
    expect(body.checks.db).toBe('ok')
    expect(body.checks.redis).toBe('ok')
  })

  it('uses the test database (sanity)', async () => {
    expect(process.env.DATABASE_URL).toContain('_test')
  })
})
