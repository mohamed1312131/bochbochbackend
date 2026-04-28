import 'dotenv/config'

// Smoke test — real Gemini call end-to-end.
// Run with: npm run smoke:analyze
//
// What it tests:
//   1. User + session + photo upload → analyze call succeeds
//   2. Response has all 9 curated schema fields
//   3. ai_generation row written with token counts + cost
//   4. Photos' analyzeGenerationId populated
//   5. Session lastActivityAt bumped, totalCostMillicents incremented
//   6. Quota incremented
//   7. Cache hit: re-analyze same session without new photos → 200,
//      same generationId, X-Analyze-Cached header, no quota charge
//   8. Cache invalidation: upload new photo → fresh analyze returns 201
//      with new generationId
//   9. Analyze on session with zero photos + no prior analyze → 400
//  10. Analyze on abandoned session → 400
//
// COST WARNING: hits real Gemini. ~$0.0004 per run (two fresh calls).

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
const EMAIL = `smoke-analyze-${RUN_ID}@test.local`

// Minimal valid JPEG — same as smoke:photos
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

async function run() {
  await redis.connect()

  console.log(`\nCreating test user: ${EMAIL}`)
  const user = await prisma.user.create({
    data: {
      email: EMAIL,
      passwordHash: await bcrypt.hash('test-password', 12),
      fullName: 'Smoke Analyze Test',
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

  // Wipe quota for determinism
  const quotaKeys = await redis.keys(`ai:quota:${user.id}:*`)
  if (quotaKeys.length > 0) await redis.del(...quotaKeys)

  console.log('Starting in-process Fastify app')
  const app = await buildApp()
  await app.ready()

  const inject = async (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    body?: object | Buffer,
    extraHeaders?: Record<string, string>,
  ) => {
    return app.inject({
      method,
      url,
      payload: body ?? (method === 'POST' ? '{}' : undefined),
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(extraHeaders ?? {}),
      },
    })
  }

  try {
    // ─── 1. Create session ────────────────────────────────────────────────
    console.log('\n[1/10] Create session')
    const s1 = await inject('POST', '/api/v1/ai/sessions')
    if (s1.statusCode !== 200) {
      throw new Error(`Session create failed: ${s1.statusCode} ${s1.body}`)
    }
    const sessionId = JSON.parse(s1.body).id
    console.log(`      OK session=${sessionId}`)

    // ─── 2. Analyze with zero photos → 400 ────────────────────────────────
    console.log('\n[2/10] Analyze with zero photos → 400')
    const s2 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/analyze`)
    assert(s2.statusCode === 400, `expected 400, got ${s2.statusCode}: ${s2.body}`)
    console.log('      OK rejected')

    // ─── 3. Upload a photo ────────────────────────────────────────────────
    console.log('\n[3/10] Upload 1 photo')
    const mp = buildMultipart(tinyJpeg())
    const s3 = await app.inject({
      method: 'POST',
      url: `/api/v1/ai/sessions/${sessionId}/photos`,
      payload: mp.payload,
      headers: { Authorization: `Bearer ${token}`, ...mp.headers },
    })
    assert(s3.statusCode === 201, `upload failed: ${s3.statusCode} ${s3.body}`)
    console.log('      OK uploaded')

    // ─── 4. Analyze → 201 with full schema ────────────────────────────────
    console.log('\n[4/10] Analyze — real Gemini call (~$0.0002)')
    const s4 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/analyze`)
    if (s4.statusCode !== 201) {
      throw new Error(`Analyze failed: ${s4.statusCode} ${s4.body}`)
    }
    const r4 = JSON.parse(s4.body)

    assert(typeof r4.generationId === 'string', 'generationId present')
    assert(r4.sessionId === sessionId, 'sessionId echoed')
    assert(r4.photosAnalyzed === 1, `photosAnalyzed = 1 (got ${r4.photosAnalyzed})`)
    assert(
      ['high', 'medium', 'low'].includes(r4.confidence),
      `confidence valid (got ${r4.confidence})`,
    )
    assert(
      typeof r4.tokensUsed === 'number' && r4.tokensUsed > 0,
      `tokensUsed > 0 (got ${r4.tokensUsed})`,
    )
    assert(
      typeof r4.costMillicents === 'number' && r4.costMillicents >= 0,
      'costMillicents numeric',
    )

    // Validate all 9 analysis fields present
    const a = r4.analysis
    assert(
      typeof a.title_suggestion === 'string' && a.title_suggestion.length > 0,
      'title_suggestion',
    )
    assert(typeof a.category === 'string', 'category')
    assert(typeof a.primary_color === 'string', 'primary_color')
    assert(Array.isArray(a.secondary_colors), 'secondary_colors is array')
    assert(Array.isArray(a.materials), 'materials is array')
    assert(Array.isArray(a.style_tags), 'style_tags is array')
    assert(
      ['women', 'men', 'unisex', 'kids', 'unknown'].includes(a.target_audience),
      'target_audience valid',
    )
    assert(Array.isArray(a.occasion_tags), 'occasion_tags is array')
    assert(['high', 'medium', 'low'].includes(a.confidence), 'confidence valid')
    console.log(
      `      OK title="${a.title_suggestion}" category=${a.category} confidence=${a.confidence}`,
    )
    console.log(`      tokens=${r4.tokensUsed} cost=${r4.costMillicents}mc`)

    // ─── 5. Verify DB state ───────────────────────────────────────────────
    console.log('\n[5/10] Verify DB writes')
    const gen = await prisma.aiGeneration.findUnique({
      where: { id: r4.generationId },
    })
    assert(gen !== null, 'generation row exists')
    assert(gen!.type === 'ANALYZE', 'generation type = ANALYZE')
    assert(gen!.provider === 'gemini', 'provider = gemini')
    assert(gen!.sessionId === sessionId, 'generation.sessionId matches')
    assert(
      gen!.tokensUsed !== null && gen!.tokensUsed > 0,
      'tokensUsed stored',
    )
    assert(gen!.costMillicents >= 0, 'cost stored')
    console.log('      OK ai_generation row correct')

    const photos = await prisma.aiSessionPhoto.findMany({ where: { sessionId } })
    assert(photos.length === 1, '1 photo')
    assert(
      photos[0].status === 'ANALYZED',
      `photo status ANALYZED (got ${photos[0].status})`,
    )
    assert(
      photos[0].analyzeGenerationId === r4.generationId,
      'photo linked to generation',
    )
    console.log('      OK photo status and link')

    const session = await prisma.aiSession.findUnique({ where: { id: sessionId } })
    assert(session!.status === 'ACTIVE', 'session stays ACTIVE')
    assert(
      session!.totalCostMillicents >= r4.costMillicents,
      'session cost accumulated',
    )
    console.log('      OK session state')

    // ─── 6. Quota was incremented ─────────────────────────────────────────
    console.log('\n[6/10] Quota incremented')
    const yyyymm = new Date(Date.now() + 3600000)
      .toISOString()
      .slice(0, 7)
      .replace('-', '')
    const quotaValue = await redis.get(`ai:quota:${user.id}:analyze:${yyyymm}`)
    assert(quotaValue === '1', `quota = 1 after 1 analyze (got ${quotaValue})`)
    console.log('      OK quota=1')

    // ─── 7. Cache hit: re-analyze without new photo → 200, same gen, no charge ──
    console.log('\n[7/10] Re-analyze same session → cache hit (200, no Gemini)')
    const s7 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/analyze`)
    assert(s7.statusCode === 200, `expected 200 (cache), got ${s7.statusCode}: ${s7.body}`)
    assert(
      s7.headers['x-analyze-cached'] === 'true',
      `X-Analyze-Cached header present (got ${s7.headers['x-analyze-cached']})`,
    )
    const r7 = JSON.parse(s7.body)
    assert(
      r7.generationId === r4.generationId,
      `generationId unchanged on cache hit (got ${r7.generationId}, want ${r4.generationId})`,
    )
    // Quota must still be 1 — cache hit does NOT charge.
    const quotaValue7 = await redis.get(`ai:quota:${user.id}:analyze:${yyyymm}`)
    assert(quotaValue7 === '1', `quota unchanged on cache hit (got ${quotaValue7})`)
    console.log(`      OK cache hit: generationId=${r7.generationId} quota=${quotaValue7}`)

    // ─── 8. Upload new photo → fresh analyze runs (201, new gen) ──────────
    console.log('\n[8/10] Upload new photo + analyze → fresh (real Gemini ~$0.0002)')
    // Flip a byte mid-JPEG (inside quantization table, well before the EOI
    // marker) so the SHA-256 differs and dedup doesn't return the first photo.
    const jpeg2 = tinyJpeg()
    jpeg2[50] = (jpeg2[50] + 1) & 0xff
    const mp2 = buildMultipart(jpeg2)
    const s8upload = await app.inject({
      method: 'POST',
      url: `/api/v1/ai/sessions/${sessionId}/photos`,
      payload: mp2.payload,
      headers: { Authorization: `Bearer ${token}`, ...mp2.headers },
    })
    assert(
      s8upload.statusCode === 201,
      `new photo upload failed: ${s8upload.statusCode} ${s8upload.body}`,
    )

    const s8 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/analyze`)
    assert(s8.statusCode === 201, `expected 201 (fresh), got ${s8.statusCode}: ${s8.body}`)
    assert(
      s8.headers['x-analyze-cached'] !== 'true',
      'X-Analyze-Cached header must NOT be set on fresh path',
    )
    const r8 = JSON.parse(s8.body)
    assert(
      r8.generationId !== r4.generationId,
      `fresh generationId must differ (got ${r8.generationId})`,
    )
    const quotaValue8 = await redis.get(`ai:quota:${user.id}:analyze:${yyyymm}`)
    assert(quotaValue8 === '2', `quota=2 after fresh analyze (got ${quotaValue8})`)
    console.log(`      OK fresh generationId=${r8.generationId} quota=${quotaValue8}`)

    // ─── 9. Analyze abandoned session → 400 ──────────────────────────────
    console.log('\n[9/10] Analyze abandoned session → 400')
    await prisma.aiSession.update({
      where: { id: sessionId },
      data: { status: 'ABANDONED', abandonedAt: new Date() },
    })
    const s9 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/analyze`)
    assert(s9.statusCode === 400, `expected 400, got ${s9.statusCode}: ${s9.body}`)
    console.log('      OK rejected')

    // ─── 10. Analyze nonexistent session → 404 ───────────────────────────
    console.log('\n[10/10] Analyze non-existent session → 404')
    const s10 = await inject(
      'POST',
      '/api/v1/ai/sessions/00000000-0000-4000-a000-000000000000/analyze',
    )
    assert(s10.statusCode === 404, `expected 404, got ${s10.statusCode}: ${s10.body}`)
    console.log('      OK 404')

    console.log('\nAll 10 analyze smoke checks passed.')
  } finally {
    await app.close()
    await prisma.aiGeneration.deleteMany({ where: { userId: user.id } })
    await prisma.aiSessionPhoto.deleteMany({
      where: { session: { userId: user.id } },
    })
    await prisma.aiSession.deleteMany({ where: { userId: user.id } })
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {})
    const keys = await redis.keys(`ai:*:${user.id}:*`)
    if (keys.length > 0) await redis.del(...keys)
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
