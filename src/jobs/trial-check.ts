import cron from 'node-cron'
import * as Sentry from '@sentry/node'
import { prisma } from '../plugins/prisma'
import { env } from '../config/env'
import {
  sendTrialWarningEmail,
  sendSoftLockEmail,
  sendSuspendedEmail,
} from '../lib/subscription-emails'

export function startTrialCheckJob() {
  // Runs every day at 9 AM Tunis time
  cron.schedule('0 9 * * *', async () => {
    console.log('[trial-check] Running trial check job...')
    try {
      await runTrialCheck()
    } catch (err) {
      Sentry.captureException(err, { tags: { subsystem: 'trial-check' } })
      console.error('[trial-check] Job failed:', err)
    }
  }, {
    timezone: 'Africa/Tunis'
  })

  console.log('[trial-check] Trial check job scheduled')
}

export async function runTrialCheck() {
  const now = new Date()
  const gracePeriodDays = env.GRACE_PERIOD_DAYS

  // Step 1: Warn users 7 days before trial ends (one-shot via trialWarningEmailSentAt).
  // Per-user try/catch + await email so a failed send doesn't burn the
  // one-shot flag (set only on success).
  const warnDate = new Date(now)
  warnDate.setDate(warnDate.getDate() + 7)

  const usersToWarn = await prisma.user.findMany({
    where: {
      accountStatus: 'ACTIVE',
      subscriptionTier: 'TRIAL',
      trialEndsAt: {
        gte: now,
        lte: warnDate,
      },
      trialWarningEmailSentAt: null,
      deletedAt: null,
    },
  })

  for (const user of usersToWarn) {
    try {
      const daysRemaining = Math.max(
        1,
        Math.ceil((user.trialEndsAt!.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)),
      )
      console.log(`[trial-check] Warning user ${user.email} — trial ending in ${daysRemaining} days`)
      await sendTrialWarningEmail({
        to: user.email,
        fullName: user.fullName ?? user.email,
        daysRemaining,
        trialEndsAt: user.trialEndsAt!,
      })
      // Only set the one-shot flag once the email actually sent — failed
      // sends will be retried on the next cron run.
      await prisma.user.update({
        where: { id: user.id },
        data: { trialWarningEmailSentAt: new Date() },
      })
    } catch (err) {
      Sentry.captureException(err, {
        tags: { subsystem: 'trial-check', stage: 'warn' },
        extra: { userId: user.id },
      })
    }
  }

  // Step 2: ACTIVE → SOFT_LOCKED (trial ended, grace period starts)
  const usersToSoftLock = await prisma.user.findMany({
    where: {
      accountStatus: 'ACTIVE',
      subscriptionTier: 'TRIAL',
      trialEndsAt: {
        lt: now,
      },
      deletedAt: null,
    },
  })

  for (const user of usersToSoftLock) {
    try {
      const gracePeriodEndsAt = new Date(now)
      gracePeriodEndsAt.setDate(gracePeriodEndsAt.getDate() + gracePeriodDays)

      // Subscription may not exist for legacy users — upsert keeps the job
      // moving instead of stalling forever on data integrity.
      await prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: {
            accountStatus: 'SOFT_LOCKED',
            gracePeriodEndsAt,
          },
        }),
        prisma.subscription.upsert({
          where: { userId: user.id },
          create: {
            userId: user.id,
            tier: 'TRIAL',
            status: 'GRACE',
          },
          update: { status: 'GRACE' },
        }),
      ])

      console.log(`[trial-check] Soft locked user ${user.email}`)
      await sendSoftLockEmail({
        to: user.email,
        fullName: user.fullName ?? user.email,
        gracePeriodEndsAt,
      })
    } catch (err) {
      Sentry.captureException(err, {
        tags: { subsystem: 'trial-check', stage: 'soft-lock' },
        extra: { userId: user.id },
      })
    }
  }

  // Step 3: SOFT_LOCKED → SUSPENDED (grace period ended)
  const usersToSuspend = await prisma.user.findMany({
    where: {
      accountStatus: 'SOFT_LOCKED',
      gracePeriodEndsAt: {
        lt: now,
      },
      deletedAt: null,
    },
  })

  for (const user of usersToSuspend) {
    try {
      await prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: { accountStatus: 'SUSPENDED' },
        }),
        prisma.subscription.upsert({
          where: { userId: user.id },
          create: {
            userId: user.id,
            tier: 'TRIAL',
            status: 'EXPIRED',
          },
          update: { status: 'EXPIRED' },
        }),
      ])

      console.log(`[trial-check] Suspended user ${user.email}`)
      await sendSuspendedEmail({
        to: user.email,
        fullName: user.fullName ?? user.email,
      })
    } catch (err) {
      Sentry.captureException(err, {
        tags: { subsystem: 'trial-check', stage: 'suspend' },
        extra: { userId: user.id },
      })
    }
  }

  // Auto-deletion of suspended accounts is intentionally NOT implemented in
  // v1. Admin dashboard handles deletion manually so users always get an
  // explicit notice + an opportunity to recover their data.

  console.log(`[trial-check] Done. Warned: ${usersToWarn.length}, Soft locked: ${usersToSoftLock.length}, Suspended: ${usersToSuspend.length}`)
}
