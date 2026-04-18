import cron from 'node-cron'
import { prisma } from '../plugins/prisma'
import { env } from '../config/env'

export function startTrialCheckJob() {
  // Runs every day at 9 AM Tunis time
  cron.schedule('0 9 * * *', async () => {
    console.log('[trial-check] Running trial check job...')
    await runTrialCheck()
  }, {
    timezone: 'Africa/Tunis'
  })

  console.log('[trial-check] Trial check job scheduled')
}

export async function runTrialCheck() {
  const now = new Date()
  const gracePeriodDays = env.GRACE_PERIOD_DAYS

  // Step 1: Warn users 3 days before trial ends
  const warnDate = new Date(now)
  warnDate.setDate(warnDate.getDate() + 3)

  const usersToWarn = await prisma.user.findMany({
    where: {
      accountStatus: 'ACTIVE',
      subscriptionTier: 'TRIAL',
      trialEndsAt: {
        gte: now,
        lte: warnDate,
      },
      deletedAt: null,
    },
  })

  for (const user of usersToWarn) {
    console.log(`[trial-check] Warning user ${user.email} — trial ending soon`)
    // TODO: send push + email notification when notifications module is ready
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
    const gracePeriodEndsAt = new Date(now)
    gracePeriodEndsAt.setDate(gracePeriodEndsAt.getDate() + gracePeriodDays)

    await prisma.user.update({
      where: { id: user.id },
      data: {
        accountStatus: 'SOFT_LOCKED',
        gracePeriodEndsAt,
      },
    })

    await prisma.subscription.updateMany({
      where: { userId: user.id },
      data: { status: 'GRACE' },
    })

    console.log(`[trial-check] Soft locked user ${user.email}`)
    // TODO: send push + email notification when notifications module is ready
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
    await prisma.user.update({
      where: { id: user.id },
      data: { accountStatus: 'SUSPENDED' },
    })

    await prisma.subscription.updateMany({
      where: { userId: user.id },
      data: { status: 'EXPIRED' },
    })

    console.log(`[trial-check] Suspended user ${user.email}`)
    // TODO: send push + email notification when notifications module is ready
  }

  // Step 4: Flag accounts for deletion (suspended > 90 days)
  const deletionFlagDate = new Date(now)
  deletionFlagDate.setDate(deletionFlagDate.getDate() - 90)

  const usersToFlag = await prisma.user.findMany({
    where: {
      accountStatus: 'SUSPENDED',
      gracePeriodEndsAt: {
        lt: deletionFlagDate,
      },
      deletedAt: null,
    },
  })

  for (const user of usersToFlag) {
    console.log(`[trial-check] User ${user.email} flagged for deletion in 30 days`)
    // TODO: send deletion warning email when notifications module is ready
  }

  // Step 5: Hard delete accounts (suspended > 120 days)
  const hardDeleteDate = new Date(now)
  hardDeleteDate.setDate(hardDeleteDate.getDate() - 120)

  const usersToDelete = await prisma.user.findMany({
    where: {
      accountStatus: 'SUSPENDED',
      gracePeriodEndsAt: {
        lt: hardDeleteDate,
      },
      deletedAt: null,
    },
  })

  for (const user of usersToDelete) {
    await prisma.user.update({
      where: { id: user.id },
      data: { deletedAt: now },
    })

    console.log(`[trial-check] Hard deleted user ${user.email}`)
  }

  console.log(`[trial-check] Done. Warned: ${usersToWarn.length}, Soft locked: ${usersToSoftLock.length}, Suspended: ${usersToSuspend.length}, Flagged: ${usersToFlag.length}, Deleted: ${usersToDelete.length}`)
}