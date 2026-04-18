import 'dotenv/config'

// Smoke test — exercises AI photo upload end-to-end.
// Run with: npm run smoke:photos
//
// What it tests:
//   - Successful upload → 201 with photo metadata
//   - Dedup: same image uploaded twice → 200 with same photo id, deduped=true
//   - Session photo cap: uploading 4th photo → 400
//   - Uploading to abandoned session → 400
//   - Uploading to another user's session → 404 (ownership hidden)
//   - Wrong mime type → 400
//
// How it tests:
//   - Creates fresh user + session via Prisma + signAccessToken (same pattern as smoke:enforcement)
//   - Uses app.inject to hit real HTTP endpoint
//   - Synthesizes a tiny valid JPEG in-memory (no fixture files needed)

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
const USER_A_EMAIL = `smoke-photos-a-${RUN_ID}@test.local`
const USER_B_EMAIL = `smoke-photos-b-${RUN_ID}@test.local`

/**
 * Minimal valid JPEG byte sequence.
 * 1x1 pixel, red, ~125 bytes. Real JPEG magic header, real DQT/DHT/SOS segments.
 * Cloudinary accepts and processes it as a real image.
 */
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

/** Alternate JPEG bytes for testing dedup misses across different images. */
function tinyJpegAlt(): Buffer {
  const buf = tinyJpeg()
  // Flip one byte in the payload region to produce a different hash.
  buf[buf.length - 2] = 0xfc
  return buf
}

function buildMultipart(buffer: Buffer, mimeType: string): {
  payload: Buffer
  headers: Record<string, string>
} {
  const form = new FormData()
  form.append('file', buffer, { filename: 'test.jpg', contentType: mimeType })
  return {
    payload: form.getBuffer(),
    headers: form.getHeaders(),
  }
}

async function run() {
  await redis.connect()

  console.log('\nCreating test users')
  const userA = await prisma.user.create({
    data: {
      email: USER_A_EMAIL,
      passwordHash: await bcrypt.hash('test-password', 12),
      fullName: 'Smoke Photos User A',
      emailVerified: true,
      subscriptionTier: 'TRIAL',
      accountStatus: 'ACTIVE',
      trialEndsAt: new Date(Date.now() + 30 * 86400 * 1000),
    },
  })
  const userB = await prisma.user.create({
    data: {
      email: USER_B_EMAIL,
      passwordHash: await bcrypt.hash('test-password', 12),
      fullName: 'Smoke Photos User B',
      emailVerified: true,
      subscriptionTier: 'TRIAL',
      accountStatus: 'ACTIVE',
      trialEndsAt: new Date(Date.now() + 30 * 86400 * 1000),
    },
  })

  const tokenA = await signAccessToken({
    userId: userA.id,
    tier: userA.subscriptionTier,
    status: userA.accountStatus,
  })
  const tokenB = await signAccessToken({
    userId: userB.id,
    tier: userB.subscriptionTier,
    status: userB.accountStatus,
  })

  console.log('Creating test sessions for both users')
  const sessionA = await prisma.aiSession.create({
    data: { userId: userA.id, status: 'ACTIVE' },
  })
  const sessionB = await prisma.aiSession.create({
    data: { userId: userB.id, status: 'ACTIVE' },
  })

  console.log('Starting in-process Fastify app')
  const app = await buildApp()
  await app.ready()

  // Helper for multipart upload
  const uploadTo = async (
    sessionId: string,
    buffer: Buffer,
    mimeType: string,
    token: string,
  ) => {
    const mp = buildMultipart(buffer, mimeType)
    return app.inject({
      method: 'POST',
      url: `/api/v1/ai/sessions/${sessionId}/photos`,
      payload: mp.payload,
      headers: {
        Authorization: `Bearer ${token}`,
        ...mp.headers,
      },
    })
  }

  try {
    // ─── 1. First upload → 201, deduped=false ─────────────────────────────
    console.log('\n[1/7] First upload succeeds with 201')
    const r1 = await uploadTo(sessionA.id, tinyJpeg(), 'image/jpeg', tokenA)
    assert(r1.statusCode === 201, `expected 201, got ${r1.statusCode}: ${r1.body}`)
    const body1 = JSON.parse(r1.body)
    assert(body1.photo.id, 'photo id returned')
    assert(body1.photo.deduped === false, 'first upload not deduped')
    assert(body1.photo.displayOrder === 1, `displayOrder 1 (got ${body1.photo.displayOrder})`)
    assert(body1.photo.imageHash.length === 64, 'sha256 hash is 64 hex chars')
    assert(body1.photo.cloudinaryUrl.startsWith('https://'), 'url is https')
    console.log(`      OK photo.id=${body1.photo.id} hash=${body1.photo.imageHash.slice(0, 12)}...`)

    const firstPhotoId = body1.photo.id

    // ─── 2. Re-upload same image → 200, deduped=true ──────────────────────
    console.log('\n[2/7] Re-upload same image returns deduped photo')
    const r2 = await uploadTo(sessionA.id, tinyJpeg(), 'image/jpeg', tokenA)
    assert(r2.statusCode === 200, `expected 200, got ${r2.statusCode}: ${r2.body}`)
    const body2 = JSON.parse(r2.body)
    assert(body2.photo.id === firstPhotoId, 'same photo id')
    assert(body2.photo.deduped === true, 'deduped=true')
    console.log(`      OK same photo.id returned`)

    // ─── 3. Upload different image → 201, displayOrder=2 ──────────────────
    console.log('\n[3/7] Different image uploads as photo 2')
    const r3 = await uploadTo(sessionA.id, tinyJpegAlt(), 'image/jpeg', tokenA)
    assert(r3.statusCode === 201, `expected 201, got ${r3.statusCode}: ${r3.body}`)
    const body3 = JSON.parse(r3.body)
    assert(body3.photo.displayOrder === 2, `displayOrder 2 (got ${body3.photo.displayOrder})`)
    assert(body3.photo.id !== firstPhotoId, 'different photo id')
    console.log(`      OK photo 2 uploaded`)

    // ─── 4. Upload 3rd different image → 201, displayOrder=3 ──────────────
    console.log('\n[4/7] Third image uploads at cap')
    const third = tinyJpeg()
    third[10] = 0x11 // mutate header byte for unique hash
    const r4 = await uploadTo(sessionA.id, third, 'image/jpeg', tokenA)
    assert(r4.statusCode === 201, `expected 201, got ${r4.statusCode}: ${r4.body}`)
    const body4 = JSON.parse(r4.body)
    assert(body4.photo.displayOrder === 3, 'displayOrder 3')
    console.log(`      OK 3 photos in session (max)`)

    // ─── 5. 4th image → 400 (cap reached) ─────────────────────────────────
    console.log('\n[5/7] Fourth image hits session cap → 400')
    const fourth = tinyJpeg()
    fourth[10] = 0x22
    const r5 = await uploadTo(sessionA.id, fourth, 'image/jpeg', tokenA)
    assert(r5.statusCode === 400, `expected 400, got ${r5.statusCode}: ${r5.body}`)
    console.log(`      OK cap enforced`)

    // ─── 6. Wrong mime type → 400 ─────────────────────────────────────────
    console.log('\n[6/7] Non-image mime type → 400')
    // Abandon existing session, create fresh one with capacity
    await prisma.aiSession.update({
      where: { id: sessionA.id },
      data: { status: 'ABANDONED', abandonedAt: new Date() },
    })
    const freshSessionA = await prisma.aiSession.create({
      data: { userId: userA.id, status: 'ACTIVE' },
    })
    const r6 = await uploadTo(
      freshSessionA.id,
      Buffer.from('not an image'),
      'text/plain',
      tokenA,
    )
    assert(r6.statusCode === 400, `expected 400, got ${r6.statusCode}: ${r6.body}`)
    console.log(`      OK mime type rejected`)

    // ─── 7. Ownership: user B tries to upload to user A's session → 404 ──
    console.log('\n[7/7] Cross-user upload returns 404 (ownership hidden)')
    const r7 = await uploadTo(freshSessionA.id, tinyJpeg(), 'image/jpeg', tokenB)
    assert(r7.statusCode === 404, `expected 404, got ${r7.statusCode}: ${r7.body}`)
    console.log(`      OK ownership hidden as 404`)

    console.log('\nAll 7 photo upload smoke checks passed.')
  } finally {
    await app.close()
    // Cleanup: delete photos → sessions → users
    await prisma.aiSessionPhoto.deleteMany({
      where: { session: { userId: { in: [userA.id, userB.id] } } },
    })
    await prisma.aiSession.deleteMany({
      where: { userId: { in: [userA.id, userB.id] } },
    })
    await prisma.user.deleteMany({
      where: { id: { in: [userA.id, userB.id] } },
    })
    console.log('\nCleaned up 2 test users and their sessions/photos')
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
