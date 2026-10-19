# REFUNDS_MANUAL.md

**Purpose:** Operator runbook for processing refunds in DIDO v1.
**Audience:** Mechergui (sole operator until Admin Module ships).
**Trigger:** A user emails to request a refund within 15 days of payment.
**Replaces:** The future admin refund endpoint that ships in the Admin Module stage.

---

## 0. Why this is a manual process in v1

The admin module — including authenticated admin endpoints, IP whitelisting,
and the `POST /admin/payments/:id/refund` endpoint — is a separate stage of
work. Building it inside the Subscriptions stage would balloon scope and
rush the admin auth design.

In v1, you process refunds by hand using:
- `psql` with the documented one-liners below
- Paymee's dashboard "Rembourser" button
- Brevo dashboard or Gmail to send the confirmation email

When the Admin Module ships, this whole runbook is replaced by an authenticated
admin UI that does all of the below in one click. Until then, the steps are
explicit and audit-friendly.

---

## 1. When to honor a refund request

**Honor the refund if all of these are true:**
- The user requests it within 15 days of `paidAt` (check `refund_deadline`)
- The user identifies the payment unambiguously (transaction ID, email, or date)
- The user gives any reason (we don't gatekeep on reason quality in v1)
- The payment status is `SUCCESS` or `PARTIAL_REFUND`

**Do NOT honor the refund if:**
- More than 15 days have passed since `paidAt` — politely refuse
- The payment status is `PENDING`, `FAILED`, or `EXPIRED` — there's nothing to refund
- The payment is already `REFUNDED` (full refund already done) — explain
- The request comes from a different email than the user's account — ask them to email from the right address

---

## 2. The full refund procedure (5 steps)

You'll do all five steps in sequence. Skipping any of them creates data
drift between Paymee and DIDO.

### Step 1 — Find the payment in DIDO

```bash
# Open psql
psql $DATABASE_URL

# Find the payment by user email
SELECT
  p.id,
  p.amount_charged_millimes,
  p.status,
  p.paid_at,
  p.refund_deadline,
  p.refunded_amount_millimes,
  p.transaction_id,
  u.email,
  u.full_name
FROM payments p
JOIN users u ON u.id = p.user_id
WHERE u.email = 'user@example.com'
ORDER BY p.created_at DESC
LIMIT 5;
```

**Check before proceeding:**
- `status` is `SUCCESS` or `PARTIAL_REFUND`
- `NOW() <= refund_deadline`
- Note the `id`, `transaction_id`, and `amount_charged_millimes` — you'll need them

### Step 2 — Issue the refund in Paymee dashboard

1. Open `https://app.paymee.tn/panoramix/operations` (production) or the sandbox equivalent
2. Find the transaction by `transaction_id` (e.g., `91443`)
3. Click **"Rembourser"** on that row
4. Choose **"Total"** for full refund or **"Partiel"** with amount in TND
5. Confirm

**Wait for confirmation** that Paymee processed the refund. Take a screenshot
of the confirmation for your records.

### Step 3 — Record the refund in DIDO database

Replace the placeholders with real values from Step 1.

**For a full refund:**

```sql
BEGIN;

-- Update the payment row
UPDATE payments
SET
  refunded_amount_millimes = amount_charged_millimes,
  refunded_at = NOW(),
  refund_reason = 'OPERATOR_REFUND: <copy the user request reason here, min 20 chars>',
  status = 'REFUNDED'
WHERE id = '<payment_id_from_step_1>'
  AND NOW() <= refund_deadline
RETURNING id, status, refunded_amount_millimes;

-- If RETURNING returns 0 rows, the refund_deadline has passed
-- ROLLBACK and inform the user the window has expired

-- Expire the subscription if this was the last successful payment
UPDATE subscriptions
SET
  status = 'EXPIRED',
  current_period_end = NOW()
WHERE last_payment_id = '<payment_id_from_step_1>'
RETURNING id, status;

-- Soft-lock the user
UPDATE users
SET account_status = 'SOFT_LOCKED'
WHERE id = (SELECT user_id FROM payments WHERE id = '<payment_id_from_step_1>')
RETURNING id, account_status;

-- Sanity check the result before COMMIT
-- The three rows above should all have updated as expected
COMMIT;
```

**For a partial refund:**

```sql
BEGIN;

UPDATE payments
SET
  refunded_amount_millimes = refunded_amount_millimes + <partial_amount_millimes>,
  refunded_at = NOW(),
  refund_reason = 'OPERATOR_PARTIAL_REFUND: <reason, min 20 chars>',
  status = 'PARTIAL_REFUND'
WHERE id = '<payment_id_from_step_1>'
  AND NOW() <= refund_deadline
  AND refunded_amount_millimes + <partial_amount_millimes> <= amount_charged_millimes
RETURNING id, status, refunded_amount_millimes, amount_charged_millimes;

-- For partial refunds, do NOT change subscription or user status.
-- The subscription continues until normal expiry.

COMMIT;
```

### Step 4 — Send the confirmation email via Brevo or Gmail

Send to the user's registered email. Subject and body template:

**Subject:** `Remboursement traité — DIDO`

**Body:**
```
Bonjour {fullName},

Votre demande de remboursement a été traitée.

Détails:
- Montant remboursé: {amount} TND
- Date du remboursement: {today}
- Référence transaction Paymee: {transaction_id}
- Délai de réception sur votre compte: 3 à 5 jours ouvrables

Si vous avez des questions, répondez simplement à ce message.

Cordialement,
L'équipe DIDO
```

Replace `{fullName}`, `{amount}`, `{today}`, `{transaction_id}` with the
real values.

### Step 5 — Log the refund in your operator journal

Until the Admin Module ships with proper audit logging, you maintain a
simple text file at a known location. One line per refund:

```
2026-04-28 | payment_id=abc123 | user=user@example.com | amount=29.000 TND | reason=user_changed_mind | paymee_tx=91443
```

This is your reconciliation source when Paymee settles the refund and you
need to cross-check against your own records.

---

## 3. Edge cases

### 3.1 User claims they paid but no payment found

Verify in psql with the wider query:

```sql
SELECT id, status, created_at, provider_token, transaction_id
FROM payments
WHERE user_id = (SELECT id FROM users WHERE email = '<email>')
ORDER BY created_at DESC;
```

- If only PENDING/FAILED/EXPIRED rows exist: payment never completed.
  Reply explaining and offer to help retry payment.
- If you see SUCCESS but they say they didn't pay: this is fraud or shared
  account. Investigate before refunding.

### 3.2 User requests refund after 15 days

Reply with empathy but firmly:

```
Bonjour,

Notre politique de remboursement couvre les 15 jours suivant le paiement.
Votre paiement date du {paidAt}, soit {N} jours.

Je ne peux malheureusement plus traiter ce remboursement, mais je peux
vous offrir [propose alternative — extra trial extension, etc.] si vous
souhaitez continuer à utiliser DIDO.

Cordialement,
```

Do NOT process the refund anyway. The 15-day window is a documented policy.

### 3.3 The Paymee dashboard says "Rembourser" but DIDO says it's already refunded

This means a previous refund was processed in Paymee but never recorded in
DIDO (or vice versa). **Stop. Don't proceed.** Investigate:

```sql
-- Find every refund-relevant row for this user
SELECT id, status, paid_at, refunded_at, refunded_amount_millimes, refund_reason
FROM payments
WHERE user_id = (SELECT id FROM users WHERE email = '<email>')
ORDER BY created_at DESC;
```

Check Paymee dashboard's "Opérations" tab for refund history. Reconcile by hand.
If you cannot resolve, leave the user state alone, email the user that
you're investigating, and contact Paymee support with the transaction ID.

### 3.4 User wants to cancel subscription mid-period without refund

Not a refund — they just want to stop renewing. In v1 there's no
auto-renewal, so this is a no-op. Reply:

```
Bonjour,

Notre abonnement Standard ne se renouvelle pas automatiquement. Vous
n'avez rien à faire — votre accès continue jusqu'au {currentPeriodEnd}
puis votre compte passera en lecture seule.

Si vous souhaitez un remboursement de la période non utilisée, je peux
vous proposer un remboursement au prorata si nous sommes encore dans la
fenêtre de 15 jours.

Cordialement,
```

---

## 4. Reconciliation routine (weekly)

Once a week, spend 10 minutes reconciling DIDO against Paymee.

```sql
-- All refunds we recorded this week
SELECT id, transaction_id, refunded_amount_millimes, refunded_at, refund_reason
FROM payments
WHERE refunded_at >= NOW() - INTERVAL '7 days'
ORDER BY refunded_at DESC;
```

Open Paymee dashboard's Opérations tab, filter the same date range. Confirm:
- Every DIDO refund has a matching Paymee refund operation
- No Paymee refund operation is missing from DIDO

If there's a mismatch, find it and fix it before more drift accumulates.

---

## 5. PAYMEE_API_TOKEN rotation procedure

If you suspect the token has leaked (committed to git, pasted in chat,
left in a screenshot, etc.), rotate immediately.

1. **Sandbox:** Go to sandbox dashboard → Intégration tab → if there's a
   regenerate button, click it. Otherwise email Paymee support.
2. **Production:** Go to production dashboard → Intégration tab → same.
3. **Update `.env`:** Replace the old token with the new one.
4. **Restart the backend:** Railway deploy or local restart.
5. **Important:** All in-flight `PENDING` payments with `provider_token` set
   are now invalid. Mark them as expired:

```sql
UPDATE payments
SET status = 'EXPIRED',
    paymee_raw_payload = jsonb_build_object(
      'expired_by_token_rotation', true,
      'rotated_at', NOW()
    )
WHERE status = 'PENDING'
  AND provider_token IS NOT NULL;
```

6. Affected users will see their checkout link fail. They retry, get a new
   payment session with the new token. No refund needed because money
   never moved.

---

## 6. Migration to admin module (when ready)

When the Admin Module ships:

1. The `POST /admin/payments/:id/refund` endpoint replaces Step 3 of the
   procedure above
2. Email sending is automated — replaces Step 4
3. The refund logs in the audit table — replaces Step 5
4. This document is archived but retained for historical reference

Until then, follow this runbook exactly. Drift between Paymee and DIDO is
harder to clean up than to prevent.

---

*Last updated: 2026-04-28*
*Companion document to `SUBSCRIPTIONS_MODULE.md` v0.2*
