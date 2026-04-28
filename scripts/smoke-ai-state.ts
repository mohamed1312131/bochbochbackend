import 'dotenv/config'

// Smoke test — GET /api/v1/ai/sessions/:id/state hydration endpoint.
// Run with: npm run smoke:state
//
// What it tests:
//   1. Empty session → photos: [], latestAnalysis: null
//   2. Session with photos but no analyze yet → photos populated, latestAnalysis null
//   3. Session with photos + analyze → latestAnalysis matches AnalyzeRouteResponse shape
//   4. Non-owned session → 404 (matches GET /sessions/:id pattern, not 403)
//
// COST WARNING: hits real Gemini once (~$0.0002) for the analyze step.

import { PrismaClient } from '@prisma/client'
import Redis from 'ioredis'
import bcrypt from 'bcryptjs'
import FormData from 'form-data'
import { buildApp } from '../src/app'
import { signAccessToken } from '../src/lib/jwt'

const prisma = new PrismaClient()
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  lazyConnect: true,
})

const RUN_ID = Date.now()

function tinyJpeg(): Buffer {
  // prettier-ignore
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
    0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09,
    0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
    0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20,
    0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29,
    0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32,
    0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
    0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00,
    0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
    0x09, 0x0a, 0x0b, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f,
    0x00, 0xfb, 0xd0, 0xff, 0xd9,
  ])
}

function buildMultipart(buffer: Buffer): {
  payload: Buffer
  headers: Record<string, string>
} {
  const form = new FormData()
  form.append('file', buffer, { filename: 'test.jpg', contentType: 'image/jpeg' })
  return { payload: form.getBuffer(), headers: form.getHeaders() }
}

async function createUser(label: string) {
  const email = `smoke-state-${label}-${RUN_ID}@test.local`
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await bcrypt.hash('x', 12),
      fullName: 'Smoke State',
      emailVerified: true,
      subscriptionTier: 'TRIAL',
      accountStatus: 'ACTIVE',
      trialEndsAt: new Date(Date.now() + 30 * 86400 * 1000),
    },
  })
  const token = await signAccessToken({
    userId: user.id,
    tier: user.subscriptionTier,
    status: user.accountStatus,
  })
  return { user, token }
}

async function run() {
  await redis.connect()

  const { user, token } = await createUser('owner')
  const { user: other, token: otherToken } = await createUser('other')

  const app = await buildApp()
  await app.ready()

  const inject = async (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    body?: object | Buffer,
    tokenOverride?: string,
    extraHeaders?: Record<string, string>,
  ) => {
    return app.inject({
      method,
      url,
      payload: body ?? (method === 'POST' ? '{}' : undefined),
      headers: {
        Authorization: `Bearer ${tokenOverride ?? token}`,
        'Content-Type': 'application/json',
        ...(extraHeaders ?? {}),
      },
    })
  }

  try {
    // ─── 1. Create session, hit /state immediately ────────────────────────
    console.log('\n[1/4] Empty session → photos:[], latestAnalysis:null')
    const sessionRes = await inject('POST', '/api/v1/ai/sessions')
    assert(sessionRes.statusCode === 200, `session create: ${sessionRes.statusCode}`)
    const sessionId = JSON.parse(sessionRes.body).id

    const s1 = await inject('GET', `/api/v1/ai/sessions/${sessionId}/state`)
    assert(s1.statusCode === 200, `expected 200, got ${s1.statusCode}: ${s1.body}`)
    const r1 = JSON.parse(s1.body)
    assert(r1.session?.id === sessionId, 'session.id matches')
    assert(Array.isArray(r1.photos) && r1.photos.length === 0, 'photos empty')
    assert(r1.latestAnalysis === null, 'latestAnalysis null')
    console.log('      OK empty')

    // ─── 2. Upload one photo, latestAnalysis still null ───────────────────
    console.log('\n[2/4] Session with photos, no analyze → photos populated, latestAnalysis:null')
    const mp = buildMultipart(tinyJpeg())
    const upload = await app.inject({
      method: 'POST',
      url: `/api/v1/ai/sessions/${sessionId}/photos`,
      payload: mp.payload,
      headers: { Authorization: `Bearer ${token}`, ...mp.headers },
    })
    assert(upload.statusCode === 201, `photo upload: ${upload.statusCode}`)

    const s2 = await inject('GET', `/api/v1/ai/sessions/${sessionId}/state`)
    const r2 = JSON.parse(s2.body)
    assert(r2.photos.length === 1, `expected 1 photo, got ${r2.photos.length}`)
    const p0 = r2.photos[0]
    assert(typeof p0.id === 'string' && p0.id.length > 0, 'photo.id')
    assert(typeof p0.cloudinaryUrl === 'string' && p0.cloudinaryUrl.length > 0, 'photo.cloudinaryUrl')
    assert(p0.status === 'UPLOADED', `photo.status UPLOADED (got ${p0.status})`)
    assert(typeof p0.displayOrder === 'number', 'photo.displayOrder')
    assert(typeof p0.uploadedAt === 'string', 'photo.uploadedAt ISO string')
    assert(r2.latestAnalysis === null, 'latestAnalysis still null')
    console.log(`      OK photos=1 latestAnalysis=null`)

    // ─── 3. Run analyze, latestAnalysis populated ─────────────────────────
    console.log('\n[3/4] After analyze → latestAnalysis matches AnalyzeRouteResponse')
    const analyzeRes = await inject('POST', `/api/v1/ai/sessions/${sessionId}/analyze`)
    assert(analyzeRes.statusCode === 201, `analyze: ${analyzeRes.statusCode} ${analyzeRes.body}`)
    const analyzeBody = JSON.parse(analyzeRes.body)

    const s3 = await inject('GET', `/api/v1/ai/sessions/${sessionId}/state`)
    const r3 = JSON.parse(s3.body)
    assert(r3.latestAnalysis !== null, 'latestAnalysis non-null after analyze')
    const la = r3.latestAnalysis
    assert(la.generationId === analyzeBody.generationId, 'generationId matches fresh analyze')
    assert(la.sessionId === sessionId, 'latestAnalysis.sessionId matches')
    assert(la.photosAnalyzed === 1, `photosAnalyzed=1 (got ${la.photosAnalyzed})`)
    assert(['high', 'medium', 'low'].includes(la.confidence), 'confidence enum')
    assert(typeof la.analysis.title_suggestion === 'string', 'analysis.title_suggestion')
    assert(typeof la.analysis.category === 'string', 'analysis.category')
    assert(Array.isArray(la.analysis.secondary_colors), 'analysis.secondary_colors')
    assert(typeof la.generatedAt === 'string', 'generatedAt ISO')
    // Photos flipped to ANALYZED after the analyze call.
    assert(r3.photos[0].status === 'ANALYZED', `photo status ANALYZED (got ${r3.photos[0].status})`)
    console.log(`      OK latestAnalysis.generationId=${la.generationId}`)

    // ─── 4. Non-owned session → 404 ──────────────────────────────────────
    console.log('\n[4/4] Non-owned session → 404 (not 403)')
    const s4 = await inject(
      'GET',
      `/api/v1/ai/sessions/${sessionId}/state`,
      undefined,
      otherToken,
    )
    assert(s4.statusCode === 404, `expected 404, got ${s4.statusCode}: ${s4.body}`)
    console.log('      OK 404')

    console.log('\nAll 4 state smoke checks passed.')
  } finally {
    await app.close()
    for (const u of [user, other]) {
      await prisma.aiGeneration.deleteMany({ where: { userId: u.id } })
      await prisma.aiSessionPhoto.deleteMany({ where: { session: { userId: u.id } } })
      await prisma.aiSession.deleteMany({ where: { userId: u.id } })
      await prisma.user.delete({ where: { id: u.id } }).catch(() => {})
      const k = await redis.keys(`ai:*:${u.id}:*`)
      if (k.length) await redis.del(...k)
    }
    console.log('\nCleaned up')
  }
}

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`  FAIL: ${msg}`)
    process.exit(1)
  }
}

run()
  .catch((err) => {
    console.error('\nSmoke test failed:', err)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
    await redis.quit()
  })
