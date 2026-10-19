export interface SubscriptionState {
  tier: string
  status: string
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
  lastPaymentAt: Date | null
  daysUntilExpiry: number
  needsRenewal: boolean
  canPay: boolean
}

export interface PaymentHistoryItem {
  id: string
  amountChargedMillimes: number
  amountChargedTndDisplay: string
  status: string
  paidAt: Date | null
}
