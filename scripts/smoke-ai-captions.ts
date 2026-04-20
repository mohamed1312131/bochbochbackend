import 'dotenv/config'

// Smoke test — real Gemini call for captions end-to-end.
// Run with: npm run smoke:captions
//
// COST WARNING: hits real Gemini TWICE (analyze + captions).
//   - analyze: ~$0.0002
//   - captions: ~$0.0003
//   - total per run: ~$0.0005
//
// What it tests (10 checks):
//   1. User + session + photo + analyze succeeds (prereq)
//   2. Captions request with valid input → 201 with 5 variations
//   3. Response shape: all 5 variations have required fields
//   4. Hashtags count (2-8 per variation)
//   5. ai_generation row written (type=CAPTION, provider=gemini)
//   6. Session totalCostMillicents accumulated
//   7. Quota counter for captions = 1
//   8. Input validation: intent with newline → 400
//   9. Captions on session without ANALYZE → 400
//  10. Captions on abandoned session → 400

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
const EMAIL = `smoke-captions-${RUN_ID}@test.local`

// Minimal valid JPEG — same pattern as smoke-ai-analyze and smoke-ai-photos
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
      fullName: 'Smoke Captions Test',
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

  const quotaKeys = await redis.keys(`ai:quota:${user.id}:*`)
  if (quotaKeys.length > 0) await redis.del(...quotaKeys)

  console.log('Starting in-process Fastify app')
  const app = await buildApp()
  await app.ready()

  const inject = async (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    body?: object,
  ) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    return app.inject({
      method,
      url,
      payload: body !== undefined ? JSON.stringify(body) : undefined,
      headers,
    })
  }

  try {
    // ─── Prereq: session + photo + analyze ─────────────────────────────
    console.log('\n[prereq] Create session + upload photo + analyze')
    const s1 = await inject('POST', '/api/v1/ai/sessions', {})
    if (s1.statusCode !== 200) {
      throw new Error(`Session create failed: ${s1.statusCode} ${s1.body}`)
    }
    const sessionId = JSON.parse(s1.body).id

    const mp = buildMultipart(tinyJpeg())
    const s2 = await app.inject({
      method: 'POST',
      url: `/api/v1/ai/sessions/${sessionId}/photos`,
      payload: mp.payload,
      headers: { Authorization: `Bearer ${token}`, ...mp.headers },
    })
    if (s2.statusCode !== 201) {
      throw new Error(`Photo upload failed: ${s2.statusCode} ${s2.body}`)
    }

    console.log('         Running real Gemini analyze (~$0.0002)...')
    const s3 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/analyze`)
    if (s3.statusCode !== 201) {
      throw new Error(`Analyze failed: ${s3.statusCode} ${s3.body}`)
    }
    console.log('         prereqs OK')

    // ─── 1. Successful captions call ──────────────────────────────────
    console.log('\n[1/10] Captions call with valid input — real Gemini (~$0.0003)')
    const s4 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/captions`, {
      platform: 'INSTAGRAM',
      language: 'derja',
      intent: 'launching new summer collection, want to drive DMs',
      priceHint: '120 TND',
    })
    if (s4.statusCode !== 201) {
      throw new Error(`Captions failed: ${s4.statusCode} ${s4.body}`)
    }
    const r4 = JSON.parse(s4.body)
    assert(typeof r4.generationId === 'string', 'generationId present')
    assert(r4.sessionId === sessionId, 'sessionId echoed')
    assert(r4.platform === 'INSTAGRAM', 'platform echoed')
    assert(r4.language === 'derja', 'language echoed')
    assert(Array.isArray(r4.variations), 'variations is array')
    assert(r4.variations.length === 5, `5 variations (got ${r4.variations.length})`)
    assert(typeof r4.bestPostingTime === 'string' && r4.bestPostingTime.length >= 3, 'bestPostingTime')
    assert(['high', 'medium', 'low'].includes(r4.confidence), `confidence valid (got ${r4.confidence})`)
    assert(typeof r4.tokensUsed === 'number' && r4.tokensUsed > 0, `tokensUsed > 0 (got ${r4.tokensUsed})`)
    assert(typeof r4.costMillicents === 'number' && r4.costMillicents >= 0, 'costMillicents numeric')
    console.log(`      OK tokens=${r4.tokensUsed} cost=${r4.costMillicents}mc confidence=${r4.confidence}`)

    // ─── 2. Shape of each variation ───────────────────────────────────
    console.log('\n[2/10] All 5 variations have required fields')
    const expectedStyles = new Set([
      'casual_fun',
      'professional',
      'urgent_scarcity',
      'educational',
      'story_based',
    ])
    const seenStyles = new Set<string>()
    for (const [i, v] of r4.variations.entries()) {
      assert(typeof v.style === 'string', `variation ${i}: style is string`)
      assert(expectedStyles.has(v.style), `variation ${i}: valid style (got ${v.style})`)
      assert(typeof v.text === 'string' && v.text.length >= 10, `variation ${i}: text non-empty`)
      assert(Array.isArray(v.hashtags), `variation ${i}: hashtags is array`)
      assert(typeof v.emoji_count === 'number', `variation ${i}: emoji_count is number`)
      assert(typeof v.call_to_action === 'string' && v.call_to_action.length >= 3, `variation ${i}: CTA present`)
      seenStyles.add(v.style)
    }
    assert(seenStyles.size === 5, `all 5 distinct styles (got ${seenStyles.size})`)
    console.log('      OK 5 variations, all styles distinct')

    // ─── 3. Hashtag counts ────────────────────────────────────────────
    console.log('\n[3/10] Hashtag counts within bounds (2-8)')
    for (const [i, v] of r4.variations.entries()) {
      assert(
        v.hashtags.length >= 2 && v.hashtags.length <= 8,
        `variation ${i}: hashtags count ${v.hashtags.length} out of bounds`,
      )
    }
    console.log('      OK')

    // ─── 4. Sample a caption for visual sanity (logged, not asserted) ─
    console.log(`\n[4/10] Sample: ${r4.variations[0].style}`)
    console.log(`         "${r4.variations[0].text.slice(0, 80)}${r4.variations[0].text.length > 80 ? '...' : ''}"`)
    console.log(`         hashtags: ${r4.variations[0].hashtags.slice(0, 3).join(' ')}`)
    console.log('      OK (visual check only)')

    // ─── 5. DB: ai_generation row ─────────────────────────────────────
    console.log('\n[5/10] ai_generation row written')
    const gen = await prisma.aiGeneration.findUnique({
      where: { id: r4.generationId },
    })
    assert(gen !== null, 'generation row exists')
    assert(gen!.type === 'CAPTION', 'type = CAPTION')
    assert(gen!.provider === 'gemini', 'provider = gemini')
    assert(gen!.platform === 'INSTAGRAM', 'platform stored')
    assert(gen!.sessionId === sessionId, 'sessionId linked')
    assert(gen!.userId === user.id, 'userId linked')
    assert(gen!.promptVersion === 'v1.0', 'prompt version stored')
    assert(gen!.tokensUsed !== null && gen!.tokensUsed > 0, 'tokensUsed stored')
    console.log('      OK ai_generation row correct')

    // ─── 6. Session cost bumped ───────────────────────────────────────
    console.log('\n[6/10] Session totalCostMillicents accumulated')
    const sessionAfter = await prisma.aiSession.findUnique({
      where: { id: sessionId },
    })
    assert(sessionAfter !== null, 'session still exists')
    assert(
      sessionAfter!.totalCostMillicents >= r4.costMillicents,
      `session cost includes captions (got ${sessionAfter!.totalCostMillicents}, need >= ${r4.costMillicents})`,
    )
    assert(sessionAfter!.status === 'ACTIVE', 'session stays ACTIVE')
    console.log(`      OK total=${sessionAfter!.totalCostMillicents}mc`)

    // ─── 7. Quota counter ─────────────────────────────────────────────
    console.log('\n[7/10] Captions quota counter = 1')
    const yyyymm = new Date(Date.now() + 3600000)
      .toISOString()
      .slice(0, 7)
      .replace('-', '')
    const quotaValue = await redis.get(`ai:quota:${user.id}:captions:${yyyymm}`)
    assert(quotaValue === '1', `quota = 1 (got ${quotaValue})`)
    console.log('      OK quota=1')

    // ─── 8. Input validation: newline in intent rejected ─────────────
    console.log('\n[8/10] Intent with newline → 400')
    const s8 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/captions`, {
      platform: 'INSTAGRAM',
      language: 'derja',
      intent: 'first line\nsecond line',
    })
    assert(s8.statusCode === 400, `expected 400, got ${s8.statusCode}: ${s8.body}`)
    console.log('      OK newline rejected')

    // ─── 9. Captions on session without ANALYZE → 400 ────────────────
    console.log('\n[9/10] Captions without prior ANALYZE → 400')
    const freshSession = await prisma.aiSession.create({
      data: { userId: user.id, status: 'ACTIVE' },
    })
    const s9 = await inject('POST', `/api/v1/ai/sessions/${freshSession.id}/captions`, {
      platform: 'INSTAGRAM',
      language: 'derja',
      intent: 'testing without analyze first',
    })
    assert(s9.statusCode === 400, `expected 400, got ${s9.statusCode}: ${s9.body}`)
    console.log('      OK rejected without prior ANALYZE')

    // ─── 10. Captions on abandoned session → 400 ─────────────────────
    console.log('\n[10/10] Captions on abandoned session → 400')
    await prisma.aiSession.update({
      where: { id: sessionId },
      data: { status: 'ABANDONED', abandonedAt: new Date() },
    })
    const s10 = await inject('POST', `/api/v1/ai/sessions/${sessionId}/captions`, {
      platform: 'INSTAGRAM',
      language: 'derja',
      intent: 'testing on abandoned session',
    })
    assert(s10.statusCode === 400, `expected 400, got ${s10.statusCode}: ${s10.body}`)
    console.log('      OK rejected')

    console.log('\nAll 10 captions smoke checks passed.')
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
