// brevo.sendEmail logs `[DEV EMAIL] To: X | Subject: Y | Body: Z`
// when BREVO_API_KEY is unset. We intercept console.log to capture
// what each helper would have sent.

const captured: string[] = []
const origLog = console.log
console.log = (...args: any[]) => {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')
  captured.push(line)
}

// Force the dev path so brevo.ts hits the early-return.
delete process.env.BREVO_API_KEY

// Force throw mode for assertion (g)
let throwMode = false
const origFetch = globalThis.fetch
;(globalThis as any).fetch = async (...a: any[]) => {
  if (throwMode) throw new Error('brevo-down')
  return origFetch(...(a as Parameters<typeof fetch>))
}

import {
  sendTrialWarningEmail,
  sendSoftLockEmail,
  sendSuspendedEmail,
  sendPaymentReceiptEmail,
  sendRenewalReminderEmail,
} from '../src/lib/subscription-emails'

type Result = { name: string; pass: boolean; detail?: string }
const results: Result[] = []
function assert(name: string, cond: boolean, detail?: string) {
  results.push({ name, pass: cond, detail })
}

function lastDevEmail(): { subject: string; body: string } | null {
  for (let i = captured.length - 1; i >= 0; i--) {
    const m = captured[i].match(/^\[DEV EMAIL\] To: .+? \| Subject: (.+?) \| Body: ([\s\S]+)$/)
    if (m) return { subject: m[1], body: m[2] }
  }
  return null
}

async function run() {
  captured.length = 0
  await sendTrialWarningEmail({
    to: 'a@b.tn',
    fullName: 'Ali',
    daysRemaining: 7,
    trialEndsAt: new Date('2026-05-06'),
  })
  let m = lastDevEmail()
  assert(
    'a) trial warning subject contains "se termine dans"',
    !!m && m.subject.includes('se termine dans'),
    m?.subject,
  )

  captured.length = 0
  await sendSoftLockEmail({
    to: 'a@b.tn',
    fullName: 'Ali',
    gracePeriodEndsAt: new Date('2026-05-13'),
  })
  m = lastDevEmail()
  assert(
    'b) soft lock subject contains "lecture seule"',
    !!m && m.subject.includes('lecture seule'),
    m?.subject,
  )

  captured.length = 0
  await sendSuspendedEmail({ to: 'a@b.tn', fullName: 'Ali' })
  m = lastDevEmail()
  assert(
    'c) suspended subject contains "suspendu"',
    !!m && m.subject.includes('suspendu'),
    m?.subject,
  )

  captured.length = 0
  await sendPaymentReceiptEmail({
    to: 'a@b.tn',
    fullName: 'Ali',
    transactionId: 'TXN-123',
    paidAt: new Date('2026-04-29'),
    amountMillimes: 29000,
    periodStart: new Date('2026-04-29'),
    periodEnd: new Date('2026-05-29'),
    refundDeadline: new Date('2026-05-14'),
  })
  m = lastDevEmail()
  assert(
    'd) payment receipt subject contains "Paiement reçu"',
    !!m && m.subject.includes('Paiement reçu'),
    m?.subject,
  )

  captured.length = 0
  await sendRenewalReminderEmail({
    to: 'a@b.tn',
    fullName: 'Ali',
    periodEnd: new Date('2026-05-29'),
    daysRemaining: 3,
  })
  m = lastDevEmail()
  assert(
    'e) renewal reminder subject contains "se renouvelle dans"',
    !!m && m.subject.includes('se renouvelle dans'),
    m?.subject,
  )

  captured.length = 0
  await sendPaymentReceiptEmail({
    to: 'a@b.tn',
    fullName: 'Ali',
    transactionId: 'TXN-123',
    paidAt: new Date('2026-04-29'),
    amountMillimes: 29000,
    periodStart: new Date('2026-04-29'),
    periodEnd: new Date('2026-05-29'),
    refundDeadline: new Date('2026-05-14'),
  })
  m = lastDevEmail()
  assert(
    'f) payment receipt HTML contains "rembourser"',
    !!m && m.body.toLowerCase().includes('rembourser'),
    m?.body.slice(0, 120),
  )

  // (g) Force a throw inside sendEmail by setting an API key (so it tries to fetch)
  // and stubbing fetch to throw.
  process.env.BREVO_API_KEY = 'test-key'
  throwMode = true
  let didThrow = false
  try {
    await sendSuspendedEmail({ to: 'a@b.tn', fullName: 'Ali' })
  } catch {
    didThrow = true
  }
  throwMode = false
  delete process.env.BREVO_API_KEY
  assert('g) email failure does not propagate (fire-and-forget)', didThrow === false)

  console.log = origLog
  for (const r of results) {
    origLog(`${r.pass ? '✓' : '✗'} ${r.name}${r.pass ? '' : ` — ${r.detail}`}`)
  }
  const passed = results.filter((r) => r.pass).length
  origLog(`\n${passed}/${results.length} passed`)
  process.exit(passed === results.length ? 0 : 1)
}

run()
