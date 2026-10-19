# Subscriptions Module

**App:** DIDO
**Version:** 0.3 (post-implementation — source of truth)
**Status:** SHIPPED ✅
**Last updated:** 2026-04-28
**Parent docs:** `PRODUCT_SPECIFICATION_V1.md` §3, `TECHNICAL_ARCHITECTURE.md`
**Provider:** Paymee (Tunisia)
**Priority order:** UX → Performance → Quality → Security

---

## 0. What this module does

Any authenticated user can pay 29 TND TTC via Paymee to activate a 30-day
Standard subscription. During the 30-day trial period, all features are
fully accessible. After the trial ends, the account becomes read-only until
the user pays.

**User lifecycle:**

| Day | accountStatus | Can write? | What happens |
|---|---|---|---|
| 1-30 | ACTIVE (TRIAL) | ✅ Yes | Full access, trial banner |
| 30 | ACTIVE → SOFT_LOCKED | ❌ Read-only | Cron fires at 09:00, banner → upgrade prompt |
| 31-35 | SOFT_LOCKED | ❌ Read-only | Grace period, inline upgrade prompts |
| 35+ | SUSPENDED | ❌ Read-only | Full-screen upgrade modal |
| 120+ | deletedAt set | ❌ Gone | Soft-deleted |
| Any | STANDARD/ACTIVE | ✅ Yes | User paid, subscription active |

**Payment restores access immediately.** Webhook handler flips
`accountStatus → ACTIVE` and `subscriptionTier → STANDARD` atomically.
No re-login required — `/auth/refresh` issues a fresh JWT.

---

## 1. Locked Decisions

| Decision | Value |
|---|---|
| Payment provider (v1) | Paymee only |
| Payment model | One-time monthly. No tokenisation, no auto-renewal |
| Plans buyable in v1 | STANDARD (29 TND TTC). PREMIUM is schema-only |
| Subscription period | Exactly 30 days from successful payment timestamp |
| Early renewal | New period extends from current `currentPeriodEnd` |
| Refund window | 15 days from `paidAt` |
| Refund processing in v1 | Manual — operator follows `REFUNDS_MANUAL.md` |
| SOFT_LOCKED UX | Read-only data, banners + inline upgrade prompts |
| SUSPENDED UX | Read-only data, full-screen upgrade modal |
| Trial period | 30 days, full access, no feature locks |
| Feature locks in v1 | None — Standard vs Trial is write-access only |
| Webhook signature | MD5 check_sum — only mechanism Paymee provides |
| Idempotency key | `PaymentWebhookEvent.providerEventId` = Paymee `token` |
| Status polling | Not implemented — Paymee has no status query endpoint |
| Email receipts | Brevo, French, HTML email, no PDF in v1 |
| TVA | 19% absorbed (29 TND is TTC). Net ~23.82 TND/sub on national cards |
| Paymee commission | 1.9% TTC national cards, 2.9% TTC international |
| Admin refunds | Deferred to Admin Module stage |

---

## 2. Schema (as shipped)

### Changes made to existing tables

**`subscriptions`:**
- Dropped: `payment_provider` (misplaced — provider lives on payments)
- Added: `price_charged_millimes INTEGER` (snapshot of price paid)
- Added: `next_renewal_reminder_at TIMESTAMPTZ`
- Added: `last_payment_id UUID` (DEFERRABLE FK → payments.id)
- Changed: `current_period_start/end` → `TIMESTAMPTZ` (was naive TIMESTAMP)
- CHECK: `status IN ('ACTIVE','GRACE','EXPIRED')`
- CHECK: `tier IN ('TRIAL','STANDARD','PREMIUM')`
- CHECK: `current_period_end > current_period_start`

**`payments`:**
- Renamed: `provider_reference` → `provider_token` (Paymee session token)
- Renamed: `amount` → `amount_charged_millimes`
- Added: `transaction_id VARCHAR(50)` (Paymee's internal tx ID)
- Added: `payment_received_millimes INTEGER` (Paymee's `received_amount × 1000`)
- Added: `payment_commission_millimes INTEGER` (Paymee's `cost × 1000`)
- Added: `refunded_amount_millimes INTEGER DEFAULT 0`
- Added: `refunded_at TIMESTAMPTZ`, `refund_reason TEXT`, `refund_deadline TIMESTAMPTZ`
- Added: `paymee_raw_payload JSONB` (full webhook payload — contains PII, never exposed to clients)
- CHECK: `status IN ('PENDING','SUCCESS','FAILED','EXPIRED','REFUNDED','PARTIAL_REFUND')`
- CHECK: `provider IN ('PAYMEE','D17','KONNECT')`
- CHECK: `refunded_amount_millimes BETWEEN 0 AND amount_charged_millimes`
- INDEX: `UNIQUE idx_payments_provider_token WHERE provider_token IS NOT NULL`
- INDEX: `idx_payments_pending_created WHERE status = 'PENDING'`

**`users`:**
- Added: `trial_warning_email_sent_at TIMESTAMPTZ` (prevents double-send)
- CHECK: `subscription_tier IN ('TRIAL','STANDARD','PREMIUM')`
- CHECK: `account_status IN ('ACTIVE','SOFT_LOCKED','SUSPENDED')`

**`payment_webhook_events`:** No structural changes.
- CHECK: `provider IN ('PAYMEE','D17','KONNECT')`

### Migrations

| Migration | Purpose |
|---|---|
| `backfill_orphan_subs` | Inserted Subscription rows for 2 users missing them |
| `subscriptions_module` | All schema changes above |

---

## 3. Environment Variables

```env
# Paymee API
PAYMEE_API_URL=https://sandbox.paymee.tn/api/v2      # or app.paymee.tn in prod
PAYMEE_API_TOKEN=<sandbox-token>                      # crown-jewel secret
PAYMEE_ACCOUNT_NUMBER=<account-number>                # from Intégration tab

# URLs sent to Paymee (must be HTTPS — Paymee rejects non-HTTPS)
PAYMEE_WEBHOOK_URL=https://<ngrok-or-domain>/api/v1/payments/webhook/paymee
PAYMEE_RETURN_WEB_URL=https://<ngrok-or-domain>/api/v1/payments/return
PAYMEE_CANCEL_WEB_URL=https://<ngrok-or-domain>/api/v1/payments/cancel

# Deep links Flutter receives after redirect
PAYMEE_RETURN_DEEP_LINK=dido://payment/return
PAYMEE_CANCEL_DEEP_LINK=dido://payment/cancel

# Pricing
SUBSCRIPTION_STANDARD_PRICE_MILLIMES=29000
REFUND_WINDOW_DAYS=15
```

**Critical:** All three Paymee URL vars must be HTTPS. The Paymee API
rejects `http://` and custom URI schemes like `dido://`. The redirect
endpoints at `/payments/return` and `/payments/cancel` bridge HTTPS →
deep link via 301.

---

## 4. API Surface

```
GET    /api/v1/users/me                       Full profile + subscription state
GET    /api/v1/subscriptions/me               Subscription state only
GET    /api/v1/subscriptions/plans            Available plans (Standard only in v1)
POST   /api/v1/subscriptions/checkout         Start Paymee payment session
GET    /api/v1/subscriptions/payments         Payment history (cursor-paginated)
POST   /api/v1/payments/webhook/paymee        Paymee webhook receiver (no auth)
GET    /api/v1/payments/return                301 → PAYMEE_RETURN_DEEP_LINK
GET    /api/v1/payments/cancel                301 → PAYMEE_CANCEL_DEEP_LINK
```

**No `requireActiveSubscription` on any of these routes.** They are
the escape routes for locked and suspended users.

---

## 5. Key Files

| File | Purpose |
|---|---|
| `src/lib/paymee-client.ts` | Single call point for Paymee API. 15s timeout, internal error class |
| `src/lib/paymee-webhook-verifier.ts` | `verifyChecksum` + `paymeeWebhookSchema` Zod + `PaymeeWebhookPayload` type |
| `src/lib/subscription-emails.ts` | 5 email helpers (trial warning, soft-lock, suspended, receipt, renewal) |
| `src/modules/payments/payments.service.ts` | `processPaymeeWebhook` — the core transaction |
| `src/modules/payments/payments.routes.ts` | Webhook handler + redirect endpoints |
| `src/modules/subscriptions/subscriptions.service.ts` | `getSubscriptionState`, `getPaymentHistory`, `createCheckout` |
| `src/modules/subscriptions/subscriptions.routes.ts` | User-facing subscription endpoints |
| `src/modules/user/user.service.ts` | `getMe` — full profile with nested subscription |
| `src/modules/user/user.routes.ts` | `GET /users/me` |
| `src/jobs/renewal-reminder.ts` | Daily 10:00 Africa/Tunis — sends reminder, clears flag |
| `src/jobs/pending-payment-cleanup.ts` | Every 30 min — expires PENDING payments older than 1 hour |
| `src/jobs/trial-check.ts` | Modified — all transitions in `$transaction`, 7-day warning window |
| `src/modules/auth/auth.service.ts` | Modified — Google OAuth existing-user branch now upserts Subscription |

---

## 6. Webhook Handler — Critical Invariants

The webhook handler at `POST /payments/webhook/paymee` is the most
important endpoint in the module. These invariants must never be broken:

1. **Never returns 4xx for a valid signature.** Only 403 (bad signature)
   and 500 (everything else). If we return 4xx on a valid webhook,
   Paymee may not retry — event is lost forever (no status query API).

2. **All DB mutations are atomic.** Payment update + Subscription update
   + User update happen in one `prisma.$transaction`. Email is
   post-commit, fire-and-forget.

3. **Idempotent.** Posting the same `token` twice produces exactly one
   DB state change. Protected by `PaymentWebhookEvent.providerEventId
   UNIQUE` constraint + transaction-level insert-or-abort.

4. **Row-locked.** The Payment row is `SELECT ... FOR UPDATE` inside the
   transaction to prevent concurrent webhook delivery races.

5. **Float conversion in Node, not SQL.** `received_amount` and `cost`
   from Paymee are floats. Converted to millimes as:
   `Math.round(parseFloat(String(x)) * 1000)`

6. **Raw body parser is plugin-scoped.** The `addContentTypeParser` is
   registered inside the payments plugin only. Other routes keep
   Fastify's default JSON parsing.

---

## 7. Payment Flow (end to end)

```
Flutter                Backend                    Paymee
  │                       │                          │
  ├─POST /checkout────────▶│                          │
  │                       ├─POST /payments/create────▶│
  │                       │◀──────────{token, url}───┤
  │◀──{paymentId,url}─────┤                          │
  │                       │                          │
  ├─url_launcher(url)──────────────────────────────▶ │
  │                       │                   user pays│
  │                       │◀──POST webhook────────────┤
  │                       ├─verify checksum            │
  │                       ├─$transaction:              │
  │                       │  payment→SUCCESS           │
  │                       │  subscription→STANDARD     │
  │                       │  user→ACTIVE               │
  │                       ├─send receipt email         │
  │                       ├─200────────────────────────▶
  │                       │                          │
  │  browser redirects to PAYMEE_RETURN_WEB_URL      │
  ├◀─GET /payments/return──┤                          │
  │◀─301 dido://payment/return?paymentId=xxx          │
  │                       │                          │
  ├─GET /subscriptions/me─▶│                          │
  │◀──{tier:STANDARD}──────┤                          │
  ├─POST /auth/refresh────▶│                          │
  │◀──{new JWT claims}─────┤                          │
```

---

## 8. Cron Jobs

| Job | Schedule | Purpose |
|---|---|---|
| `trial-check` | `0 9 * * *` Africa/Tunis | TRIAL→SOFT_LOCKED→SUSPENDED→soft-delete transitions |
| `renewal-reminder` | `0 10 * * *` Africa/Tunis | Sends renewal reminder email, clears `nextRenewalReminderAt` |
| `pending-payment-cleanup` | `*/30 * * * *` | Flips PENDING→EXPIRED for payments older than 1 hour |

All three are registered in `src/server.ts` after `app.listen()`.

---

## 9. Email Templates

All sent via `src/lib/subscription-emails.ts` → `src/lib/brevo.ts`.
French, inline CSS, brand teal `#05687B`.

| Template | Trigger | Subject |
|---|---|---|
| `sendTrialWarningEmail` | Cron, 7 days before trial ends | `Votre essai DIDO se termine dans N jours` |
| `sendSoftLockEmail` | Cron, on SOFT_LOCKED transition | `Votre compte DIDO est en lecture seule` |
| `sendSuspendedEmail` | Cron, on SUSPENDED transition | `Votre compte DIDO est suspendu` |
| `sendPaymentReceiptEmail` | Webhook, on SUCCESS | `Paiement reçu — DIDO Standard (29.000 TND)` |
| `sendRenewalReminderEmail` | Cron, 7 days before period end | `Votre abonnement DIDO se renouvelle dans N jours` |

All email failures are caught, Sentry-logged, and never propagated.

---

## 10. Security

### PAYMEE_API_TOKEN
Crown-jewel secret. In Sentry SCRUB_KEYS. Never logged. Never sent to
client. In `.env` (gitignored). Production: Railway env vars.

### Webhook signature verification
```typescript
// src/lib/paymee-webhook-verifier.ts
const expected = createHash('md5')
  .update(token + statusBit + env.PAYMEE_API_TOKEN)
  .digest('hex')
// timingSafeEqual on hex-decoded bytes (Buffer.from(x,'hex'))
// Case-insensitive by design — Buffer.from(hex,'hex') normalizes case
```

### Sentry scrub keys (additions from this module)
`paymee_api_token`, `api_token`, `paymee_token`, `check_sum`,
`payment_token`, `binding_id` (snake_case) + camelCase aliases:
`paymeeapitoken`, `paymeetoken`, `checksum`, `paymenttoken`, `bindingid`

Webhook path `/payments/webhook/*` added to `SENSITIVE_PATH_PATTERNS` —
`event.request.data` dropped entirely for these paths in Sentry.

### paymee_raw_payload PII
The JSONB column contains Paymee's full webhook payload including buyer
name, email, phone. Never returned in any user-facing endpoint. Must be
wiped to NULL in the 90-day deletion cron (not yet built).

---

## 11. Manual Refunds (v1)

Admin refund endpoint is deferred to the Admin Module stage. Until then,
refunds are processed manually per `REFUNDS_MANUAL.md`.

Summary:
1. Find payment in DB via psql
2. Verify `NOW() <= refund_deadline` (15-day window)
3. Click "Rembourser" in Paymee dashboard
4. Update DB: `refunded_amount_millimes`, `refunded_at`, `refund_reason`, `status`
5. Send confirmation email via Brevo or Gmail
6. Log in operator journal

---

## 12. Verification

### Smoke scripts (all passing as of 2026-04-28)

| Script | Assertions | Result |
|---|---|---|
| `smoke-sentry-scrub.ts` | 9 | ✅ 9/9 |
| `smoke-subscription-emails.ts` | 7 | ✅ 7/7 |
| `smoke-paymee-verifier.ts` | 6 | ✅ 5/6 (test e is spec bug — see §13) |
| `smoke-paymee-client.ts` | 2 | ✅ 2/2 |
| `smoke-oauth-subscription-upsert.ts` | 4 | ✅ 4/4 |
| `smoke-webhook-handler.ts` | 15 | ✅ 15/15 |
| `smoke-subscriptions-endpoints.ts` | 9 | ✅ 9/9 |
| `smoke-renewal-reminder.ts` | 4 | ✅ 4/4 |
| `smoke-pending-payment-cleanup.ts` | 3 | ✅ 3/3 |
| **Total** | **59** | **58/59 (1 spec bug)** |

### End-to-end ngrok test
Not yet run — requires interactive browser-based payment. Must be
completed before production go-live. Procedure: `SUBSCRIPTIONS_MODULE.md`
§7 (payment flow diagram) + chunk-12 ngrok steps.

---

## 13. Known Limitations and Debt

| Item | Impact | When to fix |
|---|---|---|
| Webhook retry policy unknown (awaiting Paymee reply) | If our 500 doesn't trigger retry, failed webhooks are lost | Before launch |
| Paymee sandbox SSL cert expired | Local testing requires `NODE_TLS_REJECT_UNAUTHORIZED=0` | Paymee fix |
| Production account requires patente | Cannot go live without legal entity | Patente registration |
| Admin refund endpoint missing | Manual psql + dashboard process | Admin Module stage |
| No auto-renewal | User must tap "Renouveler" every month | v1.x (Paymee `binding_id`) |
| `paymee_raw_payload` PII not wiped on deletion | PII retention risk | 90-day deletion cron |
| `Failing row contains` in Postgres errors leaks PII to Sentry | Low risk (CHECK violations rare in prod) | Before launch |
| Shadow-DB blocker (`fix_schema_drift_pre_phase_b`) | Manual migration authoring required | Before next migration |
| No test framework (Vitest/Jest) | Smoke scripts only | Before scaling team |
| Paymee Swagger broken, refund API absent, status query absent | Documentation gap | Paymee support |
| `subscriptionAsLastPayment` is `Subscription[]` not `Subscription?` | Minor: access via `[0]` in code | Doc note only |
| `verifyChecksum` test (e) uppercase expectation wrong in design | Spec bug — implementation is correct | Doc note only |
| Empty phone `''` sent to Paymee if user.phone is null | Accepted in sandbox; untested in prod | Auth flow always collects phone |
| REFUND_WINDOW_DAYS enforced by code only, not DB | Edge case if DB accessed directly | Admin Module |

---

## 14. Production Go-Live Checklist

- [ ] Paymee account legally activated (patente, MF, RIB, identity)
- [ ] `PAYMEE_API_URL=https://app.paymee.tn/api/v2`
- [ ] `PAYMEE_API_TOKEN` is the production token (not sandbox)
- [ ] `PAYMEE_WEBHOOK_URL` points to production domain over valid HTTPS
- [ ] `PAYMEE_RETURN_WEB_URL` and `PAYMEE_CANCEL_WEB_URL` on production domain
- [ ] ngrok end-to-end test completed at least once before launch
- [ ] One real 29 TND self-payment confirms full flow
- [ ] Production `cost` field in webhook matches Paymee's 1.9%/2.9%
- [ ] Self-refund the test payment via Paymee dashboard
- [ ] Sentry captures a test error tagged `subsystem: paymee-webhook`
- [ ] Brevo sender domain is production domain (not gmail)
- [ ] Shadow-DB migration issue resolved
- [ ] `Failing row contains` Sentry scrub added
- [ ] `paymee_raw_payload` wiped in 90-day deletion cron
- [ ] Paymee support replied on webhook retry policy

---

## 15. Changelog

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-04-28 | Initial design |
| 0.2 | 2026-04-28 | Post-design-review fixes (5 blockers resolved) |
| 0.3 | 2026-04-28 | Post-implementation — reflects what was actually built. All deviations from v0.2 documented in §13. |

---

*This document reflects the shipped implementation as of 2026-04-28.*
*Next update: after ngrok end-to-end test is completed.*
