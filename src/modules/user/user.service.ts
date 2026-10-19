import { prisma } from '../../plugins/prisma'
import { nowInTunisia } from '../../utils/datetime'

export async function getMe(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId, deletedAt: null },
    include: {
      subscription: {
        include: {
          lastPayment: { select: { paidAt: true } },
        },
      },
    },
  })

  const now = nowInTunisia()
  const daysUntilExpiry = user.subscription?.currentPeriodEnd
    ? Math.max(
        0,
        Math.ceil(
          (user.subscription.currentPeriodEnd.getTime() - now.getTime()) / 86400000,
        ),
      )
    : 0

  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
    subscriptionTier: user.subscriptionTier,
    accountStatus: user.accountStatus,
    trialEndsAt: user.trialEndsAt,
    gracePeriodEndsAt: user.gracePeriodEndsAt,
    createdAt: user.createdAt,
    subscription: user.subscription
      ? {
          tier: user.subscription.tier,
          status: user.subscription.status,
          currentPeriodStart: user.subscription.currentPeriodStart,
          currentPeriodEnd: user.subscription.currentPeriodEnd,
          lastPaymentAt: user.subscription.lastPayment?.paidAt ?? null,
          priceChargedMillimes: user.subscription.priceChargedMillimes,
          daysUntilExpiry,
        }
      : null,
  }
}
