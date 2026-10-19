import cron from 'node-cron'
import * as Sentry from '@sentry/node'
import { prisma } from '../plugins/prisma'
import { sendRenewalReminderEmail } from '../lib/subscription-emails'

export function startRenewalReminderJob() {
  cron.schedule(
    '0 10 * * *',
    async () => {
      console.log('[renewal-reminder] Running renewal reminder job...')
      await runRenewalReminder()
    },
    { timezone: 'Africa/Tunis' },
  )
  console.log('[renewal-reminder] Renewal reminder job scheduled')
}

export async function runRenewalReminder() {
  try {
    // Filter on currentPeriodEnd != null: a corrupted subscription with a
    // reminder set but no period end would crash the helper's non-null
    // assertion. (H37)
    const dueReminders = await prisma.subscription.findMany({
      where: {
        status: 'ACTIVE',
        tier: 'STANDARD',
        currentPeriodEnd: { not: null },
        nextRenewalReminderAt: { lte: new Date() },
      },
      include: {
        user: {
          select: { id: true, email: true, fullName: true, deletedAt: true },
        },
      },
    })

    let processed = 0
    for (const sub of dueReminders) {
      if (sub.user.deletedAt) continue

      try {
        const daysRemaining = sub.currentPeriodEnd
          ? Math.max(
              0,
              Math.ceil((sub.currentPeriodEnd.getTime() - Date.now()) / 86400000),
            )
          : 0

        // Await the send so we only clear the reminder flag on success.
        // Previously fire-and-forget cleared the flag unconditionally —
        // a failed Brevo call meant the user never got reminded again.
        // (H35)
        await sendRenewalReminderEmail({
          to: sub.user.email,
          fullName: sub.user.fullName ?? 'cher utilisateur',
          periodEnd: sub.currentPeriodEnd!,
          daysRemaining,
        })

        await prisma.subscription.update({
          where: { id: sub.id },
          data: { nextRenewalReminderAt: null },
        })
        processed++
      } catch (err) {
        Sentry.captureException(err, {
          tags: { subsystem: 'renewal-reminder-cron', stage: 'per-user' },
          extra: { subscriptionId: sub.id },
        })
      }
    }

    console.log(
      `[renewal-reminder] Processed ${processed} of ${dueReminders.length} reminders`,
    )
  } catch (err) {
    console.error('[renewal-reminder] Cron failed', err)
    Sentry.captureException(err, { tags: { subsystem: 'renewal-reminder-cron' } })
  }
}
