import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import * as bcrypt from 'bcryptjs'

const prisma = new PrismaClient()
const BASE = 'http://localhost:3000'

type Result = { name: string; pass: boolean; detail?: string }
const results: Result[] = []
function assert(name: string, cond: boolean, detail?: string) {
  results.push({ name, pass: cond, detail })
}

async function setup() {
  const email = `smoke-brand-${Date.now()}@dido.test`
  const password = 'TestPass1234!'
  const hash = await bcrypt.hash(password, 12)
  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        email,
        passwordHash: hash,
        subscriptionTier: 'TRIAL',
        accountStatus: 'ACTIVE',
        emailVerified: true,
        trialEndsAt: new Date(Date.now() + 30 * 86400 * 1000),
      },
    })
    await tx.subscription.create({
      data: {
        userId: u.id,
        tier: 'TRIAL',
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 86400 * 1000),
      },
    })
    await tx.boutique.create({ data: { userId: u.id, name: 'Boutique principale' } })
    return u
  })
  const loginRes = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const loginJson: any = await loginRes.json()
  return { user, token: loginJson.accessToken as string }
}

async function teardown(userId: string) {
  await prisma.boutique.deleteMany({ where: { userId } })
  await prisma.subscription.deleteMany({ where: { userId } })
  await prisma.user.delete({ where: { id: userId } })
}

async function authed(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
  })
  let body: any = null
  try { body = await res.json() } catch { /* empty */ }
  return { status: res.status, body }
}

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6260000000000020001e221bc330000000049454e44ae426082',
  'hex',
)

async function uploadLogo(token: string, body: Buffer): Promise<{ status: number; body: any }> {
  const boundary = '----DidoSmoke' + Date.now()
  const head =
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n`
  const tail = `\r\n--${boundary}--\r\n`
  const payload = Buffer.concat([Buffer.from(head, 'utf8'), body, Buffer.from(tail, 'utf8')])
  const res = await fetch(`${BASE}/api/v1/boutiques/current/logo`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': String(payload.length),
    },
    body: payload,
  })
  let json: any = null
  try { json = await res.json() } catch { /* empty */ }
  return { status: res.status, body: json }
}

async function run() {
  const ctx = await setup()
  try {
    // (a) GET / current includes new fields
    {
      const r = await authed(ctx.token, '/api/v1/boutiques/current')
      const ok =
        r.status === 200 &&
        'category' in r.body && 'city' in r.body && 'logoUrl' in r.body &&
        'brandColor' in r.body && 'address' in r.body && 'email' in r.body && 'mf' in r.body
      assert('a) GET /current exposes new fields', ok,
        `status=${r.status} keys=${Object.keys(r.body ?? {}).join(',')}`)
    }

    // (b) PATCH name+category+city
    {
      const r = await authed(ctx.token, '/api/v1/boutiques/current', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Test Shop', category: 'Vêtements', city: 'Tunis' }),
      })
      assert('b) PATCH name/category/city → 200',
        r.status === 200 &&
          r.body?.name === 'Test Shop' &&
          r.body?.category === 'Vêtements' &&
          r.body?.city === 'Tunis',
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (c) GET / current shows updates
    {
      const r = await authed(ctx.token, '/api/v1/boutiques/current')
      assert('c) GET /current after PATCH shows fields populated',
        r.status === 200 && r.body?.category === 'Vêtements' && r.body?.city === 'Tunis',
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (d) invalid brandColor
    {
      const r = await authed(ctx.token, '/api/v1/boutiques/current', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ brandColor: '#GGGGGG' }),
      })
      assert('d) PATCH invalid brandColor → 400', r.status === 400,
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (e) invalid category
    {
      const r = await authed(ctx.token, '/api/v1/boutiques/current', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ category: 'InvalidCategory' }),
      })
      assert('e) PATCH invalid category → 400', r.status === 400,
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (f) valid brandColor
    {
      const r = await authed(ctx.token, '/api/v1/boutiques/current', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ brandColor: '#FF5733' }),
      })
      assert('f) PATCH valid brandColor → 200',
        r.status === 200 && r.body?.brandColor === '#FF5733',
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (g) optional fields
    {
      const r = await authed(ctx.token, '/api/v1/boutiques/current', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          address: '12 Rue de la Liberté, Tunis',
          email: 'shop@example.tn',
          mf: '1234567A/M/B/000',
        }),
      })
      assert('g) PATCH optional address/email/mf → 200',
        r.status === 200 &&
          r.body?.address === '12 Rue de la Liberté, Tunis' &&
          r.body?.email === 'shop@example.tn' &&
          r.body?.mf === '1234567A/M/B/000',
        `status=${r.status} body=${JSON.stringify(r.body)}`)
    }

    // (h) logo upload (Cloudinary-dependent)
    if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY) {
      const r = await uploadLogo(ctx.token, PNG_1X1)
      const ok =
        r.status === 200 &&
        typeof r.body?.logoUrl === 'string' &&
        r.body.logoUrl.startsWith('https://res.cloudinary.com')
      assert('h) POST /current/logo → 200 with cloudinary URL', ok,
        `status=${r.status} body=${JSON.stringify(r.body)}`)

      // (i) GET /current shows logo
      if (ok) {
        const after = await authed(ctx.token, '/api/v1/boutiques/current')
        assert('i) GET /current after upload shows logoUrl',
          after.status === 200 && typeof after.body?.logoUrl === 'string',
          `body=${JSON.stringify(after.body)}`)
      } else {
        assert('i) GET /current after upload shows logoUrl', false, 'skipped (h failed)')
      }
    } else {
      assert('h) POST /current/logo → 200 with cloudinary URL', true,
        '⚠ skipped — CLOUDINARY_CLOUD_NAME/API_KEY not set')
      assert('i) GET /current after upload shows logoUrl', true,
        '⚠ skipped — depends on (h)')
    }
  } finally {
    await teardown(ctx.user.id)
  }

  for (const r of results) {
    console.log(`${r.pass ? '✓' : '✗'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`)
  }
  const passed = results.filter((r) => r.pass).length
  console.log(`\n${passed}/${results.length} passed`)
  await prisma.$disconnect()
  process.exit(passed === results.length ? 0 : 1)
}

run().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
