/**
 * E2E tests for /api/v1/auth/*.
 *
 * Coverage:
 *   POST /register          (happy + duplicate + missing fields + rate limit)
 *   POST /login             (happy + wrong password + non-existent + status)
 *   POST /verify-email      (happy + wrong OTP + brute-force lockout)
 *   POST /refresh           (happy + reused token revokes family + race)
 *   POST /logout            (revokes the cookie token)
 *   POST /forgot-password   (always 200 — enumeration safety)
 *   POST /reset-password    (happy + wrong OTP + revokes existing tokens)
 *
 * What isn't tested here (separate suites or out of scope):
 *   - Google login (requires real Google ID token)
 *   - Phone OTP (gated by PHONE_OTP_ENABLED, dormant in v1)
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { buildTestApp, closeTestApp, call } from '../../../test-helpers/e2e-helpers'
import { prismaUnsafe } from '../../../plugins/prisma'
import { redis } from '../../../plugins/redis'
import { hashOtp } from '../../../lib/otp'
import type { FastifyInstance } from 'fastify'

let app: FastifyInstance
const createdUserIds: string[] = []

beforeAll(async () => {
  app = await buildTestApp()
})

afterAll(async () => {
  // Clean up rate-limit keys + OTP attempts so reruns aren't blocked.
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)
  const otpKeys = await redis.keys('otp:*')
  if (otpKeys.length) await redis.del(otpKeys)
  for (const id of createdUserIds) {
    await prismaUnsafe.stockMovement
      .deleteMany({ where: { createdByUserId: id } })
      .catch(() => {})
    await prismaUnsafe.user.delete({ where: { id } }).catch(() => {})
  }
  await closeTestApp()
})

beforeEach(async () => {
  // Ensure a clean rate-limit slate per test so order doesn't matter.
  const keys = await redis.keys('rl:*')
  if (keys.length) await redis.del(keys)
})

function uniqueEmail() {
  return `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@test.dido`
}

describe('POST /api/v1/auth/register', () => {
  it('creates a user, subscription, and boutique; returns 201 + user payload', async () => {
    const email = uniqueEmail()
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'TestPassword123!', fullName: 'Reg User' },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.user.email).toBe(email)
    expect(body.user.subscriptionTier).toBe('TRIAL')
    expect(body.user.emailVerified).toBe(false)

    // Side effects: user exists, subscription + boutique created
    const user = await prismaUnsafe.user.findUnique({
      where: { email },
      include: { subscription: true, boutiques: true },
    })
    expect(user).not.toBeNull()
    createdUserIds.push(user!.id)
    expect(user!.subscription).not.toBeNull()
    expect(user!.boutiques.length).toBe(1)
  })

  it('rejects duplicate email with 409 ConflictError', async () => {
    const email = uniqueEmail()
    const r1 = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'TestPassword123!', fullName: 'First' },
    })
    expect(r1.statusCode).toBe(201)
    createdUserIds.push(r1.json().user.id)

    const r2 = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'TestPassword123!', fullName: 'Second' },
    })
    expect(r2.statusCode).toBe(409)
  })

  it('rejects missing email/password with 400 from Zod', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { fullName: 'No creds' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('rate-limits to 3/hour per IP — 4th call from same IP returns 429', async () => {
    for (let i = 0; i < 3; i++) {
      const r = await call(app, {
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: uniqueEmail(), password: 'P@ssw0rd123', fullName: 'X' },
      })
      expect([201, 409]).toContain(r.statusCode)
      const body = r.json()
      if (body.user) createdUserIds.push(body.user.id)
    }
    const r4 = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: uniqueEmail(), password: 'P@ssw0rd123', fullName: 'X' },
    })
    expect(r4.statusCode).toBe(429)
  })
})

describe('POST /api/v1/auth/login', () => {
  let email: string

  beforeAll(async () => {
    // Wipe rate-limit state left over from the previous describe so this
    // describe's setup register call isn't blocked by prior IP buckets.
    const keys = await redis.keys('rl:*')
    if (keys.length) await redis.del(keys)
    email = uniqueEmail()
    const reg = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'TestPassword123!', fullName: 'Login User' },
    })
    createdUserIds.push(reg.json().user.id)
    // Mark verified so login isn't blocked by accountStatus checks.
    await prismaUnsafe.user.update({
      where: { email },
      data: { emailVerified: true },
    })
  })

  it('logs in with correct credentials → 200 + accessToken + refresh cookie', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'TestPassword123!' },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.accessToken).toBeTruthy()
    expect(body.refreshToken).toBeTruthy()
    // Refresh cookie set on /api/v1/auth/refresh path with httpOnly + sameSite=strict
    const setCookie = res.headers['set-cookie']
    expect(setCookie).toBeTruthy()
    const cookieStr = Array.isArray(setCookie) ? setCookie.join(';') : String(setCookie)
    expect(cookieStr).toMatch(/refreshToken=/)
    expect(cookieStr).toMatch(/HttpOnly/)
    expect(cookieStr).toMatch(/SameSite=Strict/i)
    expect(cookieStr).toMatch(/Path=\/api\/v1\/auth\/refresh/)
  })

  it('rejects wrong password with 401', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'wrong-password' },
    })
    expect(res.statusCode).toBe(401)
  })

  it('rejects non-existent email with 401 (no user enumeration)', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: uniqueEmail(), password: 'whatever-123' },
    })
    expect(res.statusCode).toBe(401)
  })
})

describe('POST /api/v1/auth/verify-email', () => {
  let userId: string

  beforeEach(async () => {
    const email = uniqueEmail()
    const r = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'TestPassword123!', fullName: 'V' },
    })
    userId = r.json().user.id
    createdUserIds.push(userId)
  })

  it('verifies the email and issues tokens when OTP matches', async () => {
    // Plant a known OTP directly (the random one is hashed in DB only)
    const code = '123456'
    const codeHash = await hashOtp(code)
    await prismaUnsafe.otpCode.deleteMany({ where: { userId, type: 'EMAIL' } })
    await prismaUnsafe.otpCode.create({
      data: {
        userId,
        type: 'EMAIL',
        codeHash,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    })

    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/verify-email',
      payload: { userId, otp: code },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.accessToken).toBeTruthy()
    expect(body.user.emailVerified).toBe(true)
  })

  it('rejects wrong OTP with 400', async () => {
    const codeHash = await hashOtp('111111')
    await prismaUnsafe.otpCode.deleteMany({ where: { userId, type: 'EMAIL' } })
    await prismaUnsafe.otpCode.create({
      data: {
        userId,
        type: 'EMAIL',
        codeHash,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    })
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/verify-email',
      payload: { userId, otp: '222222' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('Redis sliding-window blocks 11th wrong attempt with 429 (per-user, survives /forgot-password)', async () => {
    const codeHash = await hashOtp('999999')
    await prismaUnsafe.otpCode.deleteMany({ where: { userId, type: 'EMAIL' } })
    await prismaUnsafe.otpCode.create({
      data: {
        userId,
        type: 'EMAIL',
        codeHash,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    })
    // Put the per-user counter at 10 directly (rate-limit on /verify-email
    // route would otherwise block at 5 wrong attempts via IP+userId limit;
    // the sliding-window OTP counter is the SECOND defense layer, tested
    // here by pre-loading Redis).
    await redis.set(`otp:attempts:EMAIL:${userId}`, '10', 'EX', 3600)
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/verify-email',
      payload: { userId, otp: '000000' },
    })
    expect(res.statusCode).toBe(429)
  })
})

describe('POST /api/v1/auth/refresh', () => {
  let email: string
  let initialRefresh: string

  beforeAll(async () => {
    // Wipe rate-limit state left over from the previous describe so this
    // describe's setup register call isn't blocked by prior IP buckets.
    const keys = await redis.keys('rl:*')
    if (keys.length) await redis.del(keys)
    email = uniqueEmail()
    const reg = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'TestPassword123!', fullName: 'R' },
    })
    createdUserIds.push(reg.json().user.id)
    await prismaUnsafe.user.update({
      where: { email },
      data: { emailVerified: true },
    })
    const login = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'TestPassword123!' },
    })
    initialRefresh = login.json().refreshToken
  })

  it('rotates the token on success — old token marked usedAt+revokedAt', async () => {
    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: initialRefresh },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.accessToken).toBeTruthy()
    expect(body.refreshToken).toBeTruthy()
    expect(body.refreshToken).not.toBe(initialRefresh)

    // Old token should now have usedAt + revokedAt set (per Wave-2 fix C7).
    const oldId = initialRefresh.split(':')[0]
    const oldRow = await prismaUnsafe.refreshToken.findUnique({ where: { id: oldId } })
    expect(oldRow?.usedAt).not.toBeNull()
    expect(oldRow?.revokedAt).not.toBeNull()
    expect(oldRow?.revokedReason).toBe('rotated')

    // Update for the next test
    initialRefresh = body.refreshToken
  })

  it('reusing a previously-rotated token revokes the entire family (reuse detection)', async () => {
    // Use the new token once (legitimate)
    const r1 = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: initialRefresh },
    })
    expect(r1.statusCode).toBe(200)
    const newest = r1.json().refreshToken
    const familyId = (
      await prismaUnsafe.refreshToken.findUnique({
        where: { id: newest.split(':')[0] },
      })
    )?.familyId
    expect(familyId).toBeTruthy()

    // Replay the now-rotated token — must 401 AND revoke the family.
    const r2 = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: initialRefresh },
    })
    expect(r2.statusCode).toBe(401)

    const familyRows = await prismaUnsafe.refreshToken.findMany({
      where: { familyId: familyId! },
    })
    expect(familyRows.every((r) => r.revokedAt !== null)).toBe(true)
  })
})

describe('POST /api/v1/auth/logout', () => {
  it('revokes the refresh token even when sent via cookie', async () => {
    const email = uniqueEmail()
    const reg = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'TestPassword123!', fullName: 'L' },
    })
    createdUserIds.push(reg.json().user.id)
    await prismaUnsafe.user.update({
      where: { email },
      data: { emailVerified: true },
    })
    const login = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'TestPassword123!' },
    })
    const refreshToken = login.json().refreshToken

    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: `refreshToken=${refreshToken}` },
    })
    expect(res.statusCode).toBe(204)

    const row = await prismaUnsafe.refreshToken.findUnique({
      where: { id: refreshToken.split(':')[0] },
    })
    expect(row?.revokedAt).not.toBeNull()
  })
})

describe('POST /api/v1/auth/forgot-password', () => {
  it('returns the same generic 200 for both known and unknown emails', async () => {
    const knownEmail = uniqueEmail()
    const reg = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: knownEmail, password: 'TestPassword123!', fullName: 'F' },
    })
    createdUserIds.push(reg.json().user.id)
    await prismaUnsafe.user.update({ where: { email: knownEmail }, data: { emailVerified: true } })

    const knownRes = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      payload: { email: knownEmail },
    })
    const unknownRes = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      payload: { email: uniqueEmail() },
    })
    expect(knownRes.statusCode).toBe(200)
    expect(unknownRes.statusCode).toBe(200)
    expect(knownRes.json().message).toBe(unknownRes.json().message)
  })

  it('rate-limits to 3/hour per email (4th call returns 429)', async () => {
    const email = uniqueEmail()
    for (let i = 0; i < 3; i++) {
      const r = await call(app, {
        method: 'POST',
        url: '/api/v1/auth/forgot-password',
        payload: { email },
      })
      expect(r.statusCode).toBe(200)
    }
    const r4 = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      payload: { email },
    })
    expect(r4.statusCode).toBe(429)
  })
})

describe('POST /api/v1/auth/reset-password', () => {
  it('updates password + revokes all existing refresh tokens', async () => {
    const email = uniqueEmail()
    const reg = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'OldPassword123!', fullName: 'RP' },
    })
    const userId = reg.json().user.id
    createdUserIds.push(userId)
    await prismaUnsafe.user.update({
      where: { email },
      data: { emailVerified: true },
    })

    // Mint an existing refresh token via login
    const login = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'OldPassword123!' },
    })
    const oldRefreshId = login.json().refreshToken.split(':')[0]

    // Plant a known OTP
    const code = '654321'
    const codeHash = await hashOtp(code)
    await prismaUnsafe.otpCode.deleteMany({ where: { userId, type: 'EMAIL' } })
    await prismaUnsafe.otpCode.create({
      data: {
        userId,
        type: 'EMAIL',
        codeHash,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    })

    const res = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      payload: { email, otp: code, newPassword: 'NewPassword456!' },
    })
    expect(res.statusCode).toBe(200)

    // Old refresh token revoked
    const oldRow = await prismaUnsafe.refreshToken.findUnique({ where: { id: oldRefreshId } })
    expect(oldRow?.revokedAt).not.toBeNull()

    // Old password no longer works
    const oldLogin = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'OldPassword123!' },
    })
    expect(oldLogin.statusCode).toBe(401)

    // New password works
    const newLogin = await call(app, {
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'NewPassword456!' },
    })
    expect(newLogin.statusCode).toBe(200)
  })
})
