import * as Sentry from '@sentry/node'
import { sendEmail } from './brevo'
import { env } from '../config/env'

const BRAND_TEAL = '#05687B'
const FONT_STACK =
  "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"

function htmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function ctaButton(label: string): string {
  // No payment gateway in v1 — admin grants subscriptions manually after the
  // user contacts support. CTAs link to SUPPORT_CONTACT_URL when configured;
  // otherwise we render a label-only badge so users still see the call to
  // action without a dead "#" anchor.
  const href = env.SUPPORT_CONTACT_URL
  if (!href) {
    return `<span style="display:inline-block;padding:14px 24px;background:${BRAND_TEAL};color:#ffffff;border-radius:6px;font-weight:600;">${label}</span>`
  }
  return `<a href="${href}" style="display:inline-block;padding:14px 24px;background:${BRAND_TEAL};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">${label}</a>`
}

function shell(body: string): string {
  return `<div style="font-family:${FONT_STACK};max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a;line-height:1.5;">${body}<p style="margin-top:32px;color:#666;">L'équipe DIDO</p></div>`
}

function fmtDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

async function safeSend(
  template: string,
  to: string,
  subject: string,
  html: string,
): Promise<void> {
  // Brevo errors propagate (brevo.ts no longer swallows them) so safeSend is
  // the single Sentry capture point — see brevo.ts.
  try {
    await sendEmail(to, subject, html)
  } catch (err) {
    Sentry.captureException(err, {
      tags: { subsystem: 'subscription-emails', template },
    })
    throw err
  }
}

export async function sendTrialWarningEmail(params: {
  to: string
  fullName: string
  daysRemaining: number
  trialEndsAt: Date
}): Promise<void> {
  const name = htmlEscape(params.fullName)
  const subject = `Votre essai DIDO se termine dans ${params.daysRemaining} jours`
  const html = shell(
    `<p>Bonjour ${name},</p>
     <p>Votre essai gratuit se termine dans <strong>${params.daysRemaining} jours</strong>, le <strong>${fmtDate(params.trialEndsAt)}</strong>.</p>
     <p>Pour continuer à utiliser DIDO sans interruption, contactez-nous pour activer l'abonnement Standard.</p>
     <p style="margin:24px 0;">${ctaButton('Contacter le support — 29 TND/mois')}</p>`,
  )
  await safeSend('trial_warning', params.to, subject, html)
}

export async function sendSoftLockEmail(params: {
  to: string
  fullName: string
  gracePeriodEndsAt: Date
}): Promise<void> {
  const name = htmlEscape(params.fullName)
  const subject = `Votre compte DIDO est en lecture seule`
  const html = shell(
    `<p>Bonjour ${name},</p>
     <p>Votre essai est terminé. Votre compte est en <strong>lecture seule</strong> : vous pouvez consulter vos données mais plus les modifier.</p>
     <p>Vous avez jusqu'au <strong>${fmtDate(params.gracePeriodEndsAt)}</strong> pour réactiver votre compte avant suspension.</p>
     <p style="margin:24px 0;">${ctaButton('Contacter le support pour réactiver')}</p>`,
  )
  await safeSend('soft_lock', params.to, subject, html)
}

export async function sendSuspendedEmail(params: {
  to: string
  fullName: string
}): Promise<void> {
  const name = htmlEscape(params.fullName)
  const subject = `Votre compte DIDO est suspendu`
  const html = shell(
    `<p>Bonjour ${name},</p>
     <p>Votre compte DIDO est <strong>suspendu</strong>. Vos données (produits, commandes, clients) sont conservées en sécurité pendant 90 jours.</p>
     <p>Vous pouvez réactiver votre compte à tout moment pendant cette période.</p>
     <p style="margin:24px 0;">${ctaButton('Contacter le support pour réactiver')}</p>`,
  )
  await safeSend('suspended', params.to, subject, html)
}

export async function sendRenewalReminderEmail(params: {
  to: string
  fullName: string
  periodEnd: Date
  daysRemaining: number
}): Promise<void> {
  const name = htmlEscape(params.fullName)
  const subject = `Votre abonnement DIDO se renouvelle dans ${params.daysRemaining} jours`
  const html = shell(
    `<p>Bonjour ${name},</p>
     <p>Votre abonnement DIDO se termine le <strong>${fmtDate(params.periodEnd)}</strong>.</p>
     <p>Pour continuer sans interruption, contactez-nous pour renouveler.</p>
     <p style="margin:24px 0;">${ctaButton('Contacter le support — 29 TND')}</p>`,
  )
  await safeSend('renewal_reminder', params.to, subject, html)
}

export async function sendGoalPeriodEndEmail(params: {
  to: string
  fullName: string
  goalLabel: string
  targetValue: number | null
  goalId: string
}): Promise<void> {
  const name = htmlEscape(params.fullName)
  const goalLabel = htmlEscape(params.goalLabel)
  const origin = new URL(env.API_BASE_URL).origin
  const yesUrl = `${origin}/api/v1/goals/${params.goalId}/self-report/yes`
  const noUrl = `${origin}/api/v1/goals/${params.goalId}/self-report/no`
  const subject = `Ton objectif DIDO — as-tu réussi ?`
  const targetLine = params.targetValue != null
    ? `<p style="color:#666;">Cible&nbsp;: <strong>${params.targetValue}</strong></p>`
    : ''
  const yesBtn = `<a href="${yesUrl}" style="display:inline-block;padding:14px 24px;background:#22C55E;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;margin-right:12px;">✅ Oui, j'ai réussi !</a>`
  const noBtn = `<a href="${noUrl}" style="display:inline-block;padding:14px 24px;background:#6B7280;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">❌ Non, pas cette fois</a>`
  const html = shell(
    `<p>Bonjour ${name},</p>
     <p>Ton objectif de ce mois était&nbsp;:</p>
     <p style="font-size:18px;font-weight:600;color:#05687B;">${goalLabel}</p>
     ${targetLine}
     <p style="margin-top:24px;">As-tu atteint cet objectif&nbsp;?</p>
     <p style="margin:24px 0;">${yesBtn}${noBtn}</p>`,
  )
  await safeSend('goal_period_end', params.to, subject, html)
}
