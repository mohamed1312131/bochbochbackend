// Stub global fetch to intercept Brevo API calls. Brevo's wrapper sends
// to https://api.brevo.com/v3/smtp/email — we intercept that exact URL
// and pass through everything else.
const sentEmails: Array<{ to: string; subject: string; html: string }> = []
const origFetch = globalThis.fetch
;(globalThis as any).fetch = async (input: any, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input?.url ?? ''
  if (url.startsWith('https://api.brevo.com/')) {
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    sentEmails.push({
      to: body?.to?.[0]?.email ?? '',
      subject: body?.subject ?? '',
      html: body?.htmlContent ?? '',
    })
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return origFetch(input, init)
}

// Capture summary console.log lines too
const captured: string[] = []
const origLog = console.log
console.log = (...args: any[]) => {
  captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
}

import 'dotenv/config'

import { PrismaClient } from '@prisma/client'
import { runRenewalReminder } from '../src/jobs/renewal-reminder'

const prisma = new PrismaClient()

type Result = { name: string; pass: boolean; detail?: string }
const results: Result[] = []
function assert(name: string, cond: boolean, detail?: string) {
  results.push({ name, pass: cond, detail })
}

async function setup() {
  const email = `smoke-renew-${Date.now()}@dido.test`
  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        email,
        subscriptionTier: 'STANDARD',
        accountStatus: 'ACTIVE',
        emailVerified: true,
      },
    })
    const periodEnd = new Date(Date.now() + 5 * 86400 * 1000)
    const reminderAt = new Date(Date.now() - 60 * 1000) // overdue by 1 min
    await tx.subscription.create({
      data: {
        userId: u.id,
        tier: 'STANDARD',
        status: 'ACTIVE',
        currentPeriodStart: new Date(Date.now() - 25 * 86400 * 1000),
        currentPeriodEnd: periodEnd,
        nextRenewalReminderAt: reminderAt,
      },
    })
    await tx.boutique.create({ data: { userId: u.id, name: 'Boutique principale' } })
    return u
  })
  const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } })
  return { user, sub, originalPeriodEnd: sub.currentPeriodEnd! }
}

async function teardown(userId: string) {
  await prisma.boutique.deleteMany({ where: { userId } })
  await prisma.subscription.deleteMany({ where: { userId } })
  await prisma.user.delete({ where: { id: userId } })
}

async function run() {
  const ctx = await setup()
  try {
    captured.length = 0
    await runRenewalReminder()
    // Drain microtasks: the email is fire-and-forget (void)
    await new Promise((r) => setTimeout(r, 500))

    const sentRenewal = sentEmails.some((e) => e.subject.includes('se renouvelle dans'))
    assert('a) cron logic invoked', captured.some((l) => l.includes('[renewal-reminder]')))
    assert('b) sendRenewalReminderEmail dispatched (subject contains "se renouvelle dans")', sentRenewal)

    // Allow microtask drain for void-promise update
    await new Promise((r) => setTimeout(r, 200))
    const after = await prisma.subscription.findUnique({ where: { id: ctx.sub.id } })
    assert(
      'c) nextRenewalReminderAt cleared to null',
      after?.nextRenewalReminderAt === null,
      `value=${after?.nextRenewalReminderAt}`,
    )
    assert(
      'd) currentPeriodEnd unchanged',
      after?.currentPeriodEnd?.getTime() === ctx.originalPeriodEnd.getTime(),
      `before=${ctx.originalPeriodEnd.toISOString()} after=${after?.currentPeriodEnd?.toISOString()}`,
    )
  } finally {
    await teardown(ctx.user.id)
  }

  console.log = origLog
  for (const r of results) {
    origLog(`${r.pass ? '✓' : '✗'} ${r.name}${r.pass ? '' : ` — ${r.detail ?? ''}`}`)
  }
  const passed = results.filter((r) => r.pass).length
  origLog(`\n${passed}/${results.length} passed`)
  await prisma.$disconnect()
  process.exit(passed === results.length ? 0 : 1)
}

run().catch(async (e) => {
  console.log = origLog
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
