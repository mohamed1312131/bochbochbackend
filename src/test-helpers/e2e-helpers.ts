/**
 * Helpers for end-to-end Fastify tests.
 *
 * Two layers:
 *   1. `buildTestApp()` returns a Fastify instance wired with all
 *      production plugins/routes — same as `src/app.ts` but kept
 *      around per-suite so setup cost is amortized.
 *   2. `registerAndLogin()` performs a real `POST /auth/register +
 *      verifyEmail` round trip against the test DB and returns the
 *      access token + boutique. Use this to get an authenticated
 *      caller for endpoint tests.
 */
import { buildApp } from '../app'
import type { FastifyInstance } from 'fastify'
import { prismaUnsafe } from '../plugins/prisma'
import { hashPassword } from '../lib/bcrypt'
import { signAccessToken } from '../lib/jwt'

let cachedApp: FastifyInstance | null = null

export async function buildTestApp(): Promise<FastifyInstance> {
  if (cachedApp) return cachedApp
  cachedApp = await buildApp()
  await cachedApp.ready()
  return cachedApp
}

export async function closeTestApp(): Promise<void> {
  if (cachedApp) {
    await cachedApp.close()
    cachedApp = null
  }
}

/**
 * Bypass the public /auth/register flow (which requires email
 * verification) and seed a verified user + boutique + signed access
 * token directly. Use this when the test isn't *about* the auth
 * flow and you just need an authenticated caller.
 */
export async function seedAuthenticatedUser(
  opts: {
    email?: string
    boutiqueName?: string
    accountStatus?: 'ACTIVE' | 'SOFT_LOCKED' | 'SUSPENDED'
    subscriptionTier?: 'TRIAL' | 'STANDARD'
  } = {},
): Promise<{
  userId: string
  boutiqueId: string
  email: string
  accessToken: string
  authHeader: { authorization: string }
  boutiqueHeader: { 'x-boutique-id': string }
}> {
  const email =
    opts.email ?? `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.dido`
  const accountStatus = opts.accountStatus ?? 'ACTIVE'
  const subscriptionTier = opts.subscriptionTier ?? 'TRIAL'

  const passwordHash = await hashPassword('test-password-123!')
  const trialEndsAt = new Date(Date.now() + 30 * 86400 * 1000)

  const user = await prismaUnsafe.user.create({
    data: {
      email,
      passwordHash,
      fullName: 'E2E Test User',
      emailVerified: true,
      accountStatus,
      subscriptionTier,
      trialEndsAt,
      subscription: {
        create: {
          tier: subscriptionTier,
          status: 'ACTIVE',
          currentPeriodStart: new Date(),
          currentPeriodEnd: trialEndsAt,
        },
      },
      boutiques: {
        create: { name: opts.boutiqueName ?? 'E2E Boutique' },
      },
    },
    include: { boutiques: true },
  })

  const boutiqueId = user.boutiques[0]!.id
  const accessToken = await signAccessToken({
    userId: user.id,
    tier: subscriptionTier,
    status: accountStatus,
  })

  return {
    userId: user.id,
    boutiqueId,
    email: user.email,
    accessToken,
    authHeader: { authorization: `Bearer ${accessToken}` },
    boutiqueHeader: { 'x-boutique-id': boutiqueId },
  }
}

/**
 * Hard-deletes a user and all cascaded rows. StockMovement.createdByUserId
 * doesn't cascade; clear those first.
 */
export async function deleteTestUser(userId: string): Promise<void> {
  await prismaUnsafe.stockMovement
    .deleteMany({ where: { createdByUserId: userId } })
    .catch(() => {})
  await prismaUnsafe.user.delete({ where: { id: userId } }).catch(() => {})
}

/**
 * Convenience wrapper: app.inject with combined auth + boutique headers.
 */
export interface InjectOpts {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  url: string
  payload?: unknown
  headers?: Record<string, string>
  query?: Record<string, string>
}

export async function call(
  app: FastifyInstance,
  opts: InjectOpts,
) {
  return app.inject({
    method: opts.method,
    url: opts.url,
    payload: opts.payload as object,
    headers: opts.headers,
    query: opts.query,
  })
}
