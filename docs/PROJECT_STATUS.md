# DIDO — Project Status

**Last updated:** 2026-05-11 (after Backend Waves 1-3 + E2E suite + Flutter Waves 1-3)
**Owner:** Mohamed
**Audience:** Anyone picking up the codebase cold.

This doc supersedes the older audit reports (`CODEBASE_AUDIT_REPORT.md`,
`AUDIT_CONCURRENCY.md`, `AUDIT_FE_BE_CONTRACT.md`, `AUDIT_TENANT_SCOPING.md`,
`STOCK_MODULE_E2E_TESTING.md`, `backend.md`, `flutter.md`, `e2e-findings.md`).
Those remain as historical artefacts; **read this one first**.

---

## 1. What DIDO is

DIDO is an AI-marketing-tool-turned-business-management app for Tunisian
social-commerce sellers (Instagram / Facebook / TikTok merchants). Two
codebases:

| Codebase | Path | Role |
|---|---|---|
| Backend | `social-commerce-backend/` | Multi-tenant Fastify + Postgres + Redis API |
| Flutter app | `bochboch/` | Mobile client (iOS + Android), French-locked v1 |

Each Flutter user owns one or more **boutiques** (multi-tenant by `boutiqueId`).
Every boutique has its own products, variants, stock, orders, customers,
campaigns, goals.

---

## 2. Tech stack

### Backend (`social-commerce-backend/`)
- **Runtime:** Node.js 20+ / TypeScript (`tsx watch` in dev, `tsc → node` in prod)
- **HTTP:** Fastify 4 + `fastify-type-provider-zod`
- **DB:** Postgres 17 via Prisma 5.22 — multi-tenant isolation enforced by a
  Prisma extension (`src/lib/prisma-tenant-guard.ts`) that throws on any
  query against a tenant-scoped model missing `boutiqueId`
- **Cache / rate limiting:** Redis (ioredis) — used for OTP brute-force
  windows, rate limiting, AI quota / cost ceiling (when AI was active)
- **Auth:** JWT (jose) + bcrypt + refresh-token rotation with reuse-detection
- **Email:** Brevo (raw REST, no SDK)
- **SMS:** stubbed (twilio.ts / infobip.ts are 0-byte stubs; phone OTP cut from v1)
- **Image hosting:** Cloudinary
- **Observability:** Sentry (`@sentry/node`) + PostHog (`posthog-node`)
- **Cron:** node-cron (`src/jobs/{trial-check,renewal-reminder,goal-period-check}.ts`)
- **Tests:** vitest 4, real Postgres `social_commerce_test` DB, app.inject HTTP fixtures

### Flutter app (`bochboch/`)
- **SDK:** Dart >=3.11.0 / Flutter >=3.41.0
- **State:** flutter_riverpod 2.5 (mostly `Notifier` / `AsyncNotifier`,
  legacy `StateNotifier` for `authStateProvider`)
- **Routing:** go_router 14
- **HTTP:** dio 5.7 + dio_cookie_manager + sentry_dio
- **Local storage:** flutter_secure_storage (auth tokens), drift 2.21 (onboarding drafts)
- **Observability:** sentry_flutter 9, posthog_flutter 4.4
- **Charts:** fl_chart 0.69
- **Image picker / compress:** image_picker 1.1 + flutter_image_compress
- **Deep links:** app_links 6.3 (currently no schemes mapped — paymee removed)
- **i18n:** flutter_localizations + ARB files (only ~5% coverage; most strings still hardcoded French — see §6)

### Removed in this session (gone, NOT coming back unless explicitly re-added)
- **AI module** — `src/modules/ai/`, all middleware, plugins, env vars, smoke
  scripts, and Prisma models (`AiSession`, `AiSessionPhoto`, `AiGeneration`,
  `BrandVoiceProfile`, `ProcessedImage`). Flutter `lib/features/ai_studio/`
  also gone (12 files including the dead 1086-line `AiStudioHubScreen`).
- **Paymee gateway** — `src/lib/paymee-*`, `src/modules/payments/`, refund
  columns on `Payment`, `PaymentWebhookEvent` table, all `PAYMEE_*` env vars,
  Flutter deep-link handlers, payment placeholder routes.

### Empty-stub modules (kept for the upcoming admin dashboard)
- `src/modules/admin/` — all 4 files are 0 bytes
- `src/modules/notifications/` — all 4 files are 0 bytes
- `src/jobs/weekly-summary.ts` — 0 bytes

---

## 3. What we did this session

Five major work blocks. Each block had its own checkpoints; nothing was
committed/applied without your explicit "go".

### Backend
- **Wave 1** — Removed Paymee gateway + entire AI module + disabled `trial-check`
  Step 5 (silent account deletion). Migration applied: `20260510150704_remove_paymee_and_ai_modules`.
- **Wave 2** — Security: tenant guard now refuses `OR`/`NOT` clauses without
  `boutiqueId`; refresh-token rotation atomic with reuse-detection; `/refresh`
  + `/forgot-password` + `/reset-password` + `/verify-email` rate-limited;
  IDOR fixes on `categoryId`, `imageId`, `adCampaignId`; DeviceToken `(userId,
  fingerprint)` compound unique; OTP plaintext gated to non-prod; XFF header
  trust dropped (uses `request.ip`); Redis sliding-window OTP attempt counter
  (survives `/forgot-password`-driven OTP resets). Migration applied:
  `20260511001514_device_token_user_fingerprint_unique`.
- **Wave 3** — Correctness: backorder DELIVERED now decrements `on_hand` (was
  silent stock leak); order `totalCost` uses WAC for parity with stock movements;
  profit "previous period" math compares against last full named period (vs avril,
  vs la semaine dernière) instead of a sliding window; goal `periodEnd` snapped
  to `endOfDayTunisia`; renewal-reminder + goal-period-check email reliability
  (await + per-user try/catch + flag-on-success only); 60 timestamp columns
  migrated to `@db.Timestamptz(6)`. Migration applied: `20260511003050_timestamptz_business_columns`.
- **E2E suite** — Set up `social_commerce_test` DB, vitest globalSetup, Fastify
  `app.inject` helpers, 10 module test files, **103 tests passing** (~20s).
  Found 4 real bugs while writing tests:
  - **E1** Refresh-token reuse-detection unreachable (Wave 2 regression) — fixed
  - **E2** `sku_sequence` + `order_sequence` Postgres sequences existed only on
    dev DB, not in any migration — fixed via `20260511004323_add_manual_sequences`
  - **E3** `customers.default_discount_amount` + 2 indexes drift from migration
    history — fixed via `20260511004553_sync_drift_columns_indexes`
  - **E4** WAC restock undervalues stock when `currentAvgCostMillimes` is null —
    filed only, recommended fix in `e2e-findings.md`

### Flutter
- **Wave 1** — Mirrored backend deletions: `lib/features/ai_studio/` deleted,
  Paymee deep-link routes + placeholder screens deleted, AI Studio FAB +
  `aiEnabled` flag deleted, AI endpoints removed from `ApiEndpoints`.
  `lib/main.dart`'s destructive `storage.deleteAll()` + Drift wipe gated on
  `_devReset && !kReleaseMode`. `baseUrl` switched from hardcoded localhost to
  `String.fromEnvironment('API_BASE_URL')`. Mock stock repository default
  flipped to `false` (production no longer ships fake catalog).
- **Wave 2** — Security: `AuthStateNotifier.logout` now clears all 7 secure-storage
  keys + cookie jar + PostHog identity; `AuthInterceptor` refresh path uses a
  `Completer<String?>` queue (concurrent 401s wait + retry instead of being
  propagated); new `lib/core/api/auth_events.dart` lets the interceptor signal
  the auth-state notifier on terminal logout; `ErrorHandler` propagates the
  backend `code` field + `errors` map; `PostHogService` requires explicit
  `setAnalyticsConsent(true)` before identifying users; OTP double-fire guards
  on verify-email + verify-otp.
- **Wave 3** — Correctness: home_screen + stats_screen mock data replaced with
  real providers (boutique chip, dashboard tiles, recent orders); home FAB now
  navigates to `/orders/add` instead of `Quick Log Sale (TODO)` snackbar;
  `_AttentionStrip` ("4 clients en attente") + "À RELANCER" tile + unread
  notification dot all removed (no providers exist); copyWith null-clearing on
  `AddOrderState` + `AddProductState`; `DioClient.getInstance()` race fixed
  via memoized `_initFuture`; settings Privacy/ToS placeholder rows hidden
  (was shipping "Bientôt disponible" snackbars).

`flutter analyze` clean throughout.

---

## 4. Migrations to apply on a fresh DB (in order)

All five new migrations are in `prisma/migrations/`. `npx prisma migrate deploy`
applies them in timestamp order. They are idempotent (use `IF NOT EXISTS`)
and safe to re-run.

```
20260510150704_remove_paymee_and_ai_modules    -- DROP TABLE × 6 + DROP COLUMN × 9
20260511001514_device_token_user_fingerprint_unique
20260511003050_timestamptz_business_columns    -- ALTER COLUMN × 60
20260511004323_add_manual_sequences            -- catches up dev-only sequences
20260511004553_sync_drift_columns_indexes      -- catches up dev-only column + 2 indexes
```

⚠️ The first migration drops 6 tables and 9 columns (Paymee + AI). Back up
production data before applying.

---

## 5. What we deliberately skipped (per your decisions)

You explicitly told me to leave these alone:

- **Silent-account-deletion (C3)** — `trial-check.ts` Step 5 is now disabled
  entirely. The 30 → soft-lock → suspend lifecycle still runs. **Manual deletion
  via the future admin dashboard.**
- **Admin-dashboard endpoints (C4)** — `src/modules/admin/` files stay 0-byte;
  you'll work on the dashboard once the rest is stable.
- **Notifications API (C4)** — `src/modules/notifications/` files stay 0-byte.
  Cron jobs still write rows to `Notification` table for future API exposure.
- **AI module re-add (per "no more AI features")** — gone for v1. Schema +
  Flutter feature directory + env vars + middleware all removed.
- **Payment gateway (per "remove paymee")** — admin sets `Payment` rows
  manually; provider defaults to `'MANUAL'`. Subscription emails reference
  `SUPPORT_CONTACT_URL` instead of CTA-button payment links.
- **WAC undervaluation (E4)** — filed in `e2e-findings.md` but not fixed.
  Recommended approach is documented; pick up when accounting matters.
- **i18n migration** — only ~5% of strings are in ARB. Backlog item.

---

## 6. What's still missing / TODO

Roughly ordered by importance:

### Critical to ship
1. **Real payment gateway** (or a polished admin-dashboard payment flow). Until
   then, `Subscription.canPay = false` and lifecycle emails just say "contact
   support". The user has 6+ months runway on this per your own estimate.
2. **Admin dashboard** — needed to grant subscriptions, mark payments
   `SUCCESS`, suspend / reactivate accounts, hard-delete users. Backend
   `src/modules/admin/` is the empty placeholder.
3. **Privacy policy + Terms of Service** hosted pages. App-store reviewers reject
   without these. Settings screen rows currently hidden — re-add the `_SettingsRow`
   block once you have URLs + add `url_launcher` to pubspec.
4. **Real consent UI** for analytics. PostHog `identify()` is gated on
   `setAnalyticsConsent(true)`; without a UI to call it, **no per-user analytics
   flows**. Anonymous capture still works.
5. **Notifications module API** — nothing exposes `/api/v1/notifications/*` even
   though the table is written by jobs. FCM dispatch also missing.
6. **Goal capability-URL HMAC signing** — the email links `/goals/:id/self-report/yes`
   currently rely on the UUID being unguessable. Sign with `crypto.timingSafeEqual`
   in v1.x.

### Important
7. **Flutter widget / integration tests** — only `flutter analyze` covers the
   client side right now. Mirror the backend e2e setup with `flutter test` for
   the auth + orders + stock flows.
8. **i18n** — register / forgot-password / OTP / new-password / settings /
   onboarding screens are all hardcoded French. ARB has ~16 keys; need ~300+.
9. **Backorder fulfillment workflow** — the DELIVERED branch now decrements
   stock correctly (Wave 3 C10), but there's still no explicit
   "convert backorder to confirmed sale on restock" endpoint. Today the
   conversion happens implicitly when the seller marks the order DELIVERED.
10. **Soft-delete via Prisma Client Extension** — currently `deletedAt: null`
    is filtered manually in every query. Easy to forget.
11. **Boutique-switcher UI** — `BoutiqueRepository.list()` exists, no screen.
    The chip in home/stats is currently inert.
12. **Push notifications (FCM)** — `DeviceToken` rows are written on login but
    never used to send a push.
13. **Customer-update partial drops** (per `AUDIT_FE_BE_CONTRACT.md`) — verify
    that `customers.routes.ts` accepts the full update payload now (Wave 2's
    IDOR audit didn't cover this; check whether the destructure-and-rebuild
    pattern was changed).
14. **Order Idempotency-Key header** — backend doesn't accept one yet (the
    existing SALE-idempotency guard inside the create txn is inert — see backend.md
    H21). FE retries can still create duplicate orders.

### Nice-to-have / cleanup
15. **Unused npm deps** — `@getbrevo/brevo`, `otplib`, `twilio` (intentional
    dormant), `zod-to-json-schema`. Run `npm uninstall`.
16. **Unused Flutter deps** — `pretty_dio_logger`, `google_fonts`,
    `json_annotation`, `riverpod_annotation`. Run codegen or remove.
17. **`fast-uri` HIGH npm vuln** — fixed via `npm audit fix`.
18. **53 TODO/FIXME comments** in Flutter code — most are `TODO(extract)`
    refactors. Address in a single dedup pass.
19. **WAC undervaluation (E4)** — when prior `currentAvgCostMillimes` is null,
    restock weighted-average treats existing stock as cost=0. Fix: seed prior
    WAC from `costPrice ?? baseCostPrice` before applying. Backfill SQL also
    needed.
20. **Prisma 5 → 7 upgrade** — currently on 5.22; major-version upgrade pending.

---

## 7. Performance notes (flagged but not fixed)

- `ProfitService.getSummary` runs 6 sequential `$queryRaw` calls. Hot path
  (every dashboard hit). Trivial `Promise.all([...])` win.
- `ai-photos.service.ts` — gone (AI deleted), so the buffer-into-memory upload
  concern is moot.
- `customers.service.ts` per-customer dates query loads ALL of a customer's
  order `createdAt` values into memory. Window function in SQL would fix.
- `OrderService.create` re-runs a full SELECT after commit (`getById`). Doubles
  DB roundtrips on every order create.
- Bundle component fetch inside per-item loop in orders.service (3 places).
  N+1 query.
- Flutter `_ScaleTap` widget reinvented in 8+ files (`DidoScaleTap` in
  `lib/shared/widgets/` is the canonical version).
- Flutter `_BoutiqueChip`, `_UserAvatar`, `_OrderListItem`, `_StatusBadge`
  duplicated between home_screen + stats_screen — extract to shared widgets.

---

## 8. Security posture

### Locked down ✅
- Multi-tenant isolation via Prisma extension (rejects queries missing
  `boutiqueId` on tenant-scoped models). Now also rejects `OR`/`NOT` clauses
  that don't carry `boutiqueId` in every branch (Wave 2 C6).
- Refresh-token rotation: atomic CAS + parent-revoke + reuse-detection +
  family-revoke on replay (Wave 2 C7 + e2e bug E1).
- IDOR closed on `categoryId`, `imageId`, `adCampaignId` (Wave 2 H1-H3).
- Per-route rate limits on `/login`, `/refresh`, `/forgot-password`,
  `/reset-password`, `/verify-email` (Wave 2 H8 + C9).
- Redis sliding-window OTP attempts (10/hour per user+type) — survives
  `/forgot-password`-driven OTP resets (Wave 2 C9).
- DeviceToken `(userId, deviceFingerprint)` compound unique — FCM hijack
  closed (Wave 2 H10).
- Plaintext OTP only printed in non-production envs (Wave 2 H13).
- XFF header no longer trusted in rate-limit keying — uses `request.ip`
  with Fastify's `trustProxy` parsing (Wave 2 H7).
- Flutter logout clears all 7 secure-storage keys + cookie jar (Wave 2 C7+H5).
- Flutter PostHog identify gated on consent (Wave 2 C8).
- `dart_defines/dev.json` is in `.gitignore` since line 4; `dev.json` is
  NOT in git history (verified). `dev.example.json` is the safe template.

### Still open
- **JWT verification** doesn't pin algorithm/issuer/audience — `jose` defaults
  could change in a future patch (`backend.md` H11).
- **bcrypt truncation** on 80-char refresh tokens — bcrypt silently truncates
  >72 bytes. Use SHA-256 HMAC instead (`backend.md` H12).
- **Cookie signer secret** = JWT secret. A leak from one context forges the
  other (`backend.md` H11). Add separate `COOKIE_SECRET`.
- **Google login auto-merge** — anyone with a Google account matching an
  unverified-email account can hijack it (`backend.md` H9).
- **Phone normalization on register** — `+216...` and `0...` of the same
  number can both register, defeating uniqueness (`backend.md` H14).
- **Admin endpoints** — file is 0 bytes; when you write the dashboard,
  remember to gate every admin route on `admin-guard.ts` middleware AND
  network-level (`ADMIN_ALLOWED_IPS`).
- **Customer phone search prefix bug (H15)** — search for `+21655...` builds
  query as `+216+21655...%`, never matches.
- **Flutter base URL** — defaults to `http://localhost:3000/api/v1`. Production
  builds MUST pass `--dart-define-from-file=dart_defines/prod.json` with an
  HTTPS URL.
- **Email PII in greetings** — most email templates fall back to `'cher
  utilisateur'` now (Wave 3 H39), but verify newly-added templates do too.

---

## 9. Running the project

### Backend
```bash
cd social-commerce-backend
npm install
npx prisma migrate deploy            # production-safe
# or for dev:
npx prisma generate

# Required .env keys (see src/config/env.ts):
#   DATABASE_URL, JWT_SECRET (>=32 chars), REDIS_URL, API_BASE_URL
# Optional:
#   SENTRY_DSN, POSTHOG_API_KEY, BREVO_API_KEY, GOOGLE_CLIENT_ID,
#   CLOUDINARY_CLOUD_NAME/_API_KEY/_API_SECRET, SUPPORT_CONTACT_URL

npm run dev                          # tsx watch, port 3000
npm run typecheck                    # tsc --noEmit
npm test                             # vitest run (29 unit + 103 e2e = 132 tests)
```

E2E tests need `DATABASE_URL_TEST` set (must contain `_test` in the DB name —
the global setup refuses otherwise) and Postgres running. The test DB
(`social_commerce_test`) was created during the e2e setup; if you blow it
away, recreate with `createdb social_commerce_test && DATABASE_URL=...
npx prisma migrate deploy`.

### Flutter
```bash
cd bochboch
flutter pub get
flutter analyze                      # currently clean
flutter run --dart-define-from-file=dart_defines/dev.json
```

For production builds, add `dart_defines/prod.json` with at minimum:
```json
{
  "API_BASE_URL": "https://api.dido.tn/api/v1",
  "SENTRY_ENABLED": "true",
  "SENTRY_DSN": "...",
  "SENTRY_ENV": "production",
  "POSTHOG_ENABLED": "true",
  "POSTHOG_API_KEY": "..."
}
```

---

## 10. Recommended next steps in order

1. **Apply the 5 new migrations** to staging / production DBs. (Wave 1+2+3 +
   the 2 catch-up migrations.)
2. **Build the admin dashboard** — `src/modules/admin/`. The first 3 endpoints
   you need: `POST /admin/payments/manual` (record a payment + activate
   subscription), `PATCH /admin/users/:id/status` (suspend / reactivate),
   `DELETE /admin/users/:id` (real hard-delete with audit log).
3. **Wire up Privacy + ToS** (hosted pages + add `url_launcher` dep + uncomment
   the `_SettingsCard` block in `settings_screen.dart`).
4. **Build the consent prompt UI** so PostHog identify actually flows.
5. **Pick a payment gateway** (Konnect, D17, or stick with manual). Until
   then the `Payment.provider = 'MANUAL'` flow works.
6. **Order Idempotency-Key header** (closes the duplicate-order class of
   FE-retry bugs).
7. **HMAC-sign goal capability URLs** (replace UUID-as-secret).
8. **Flutter widget tests** for the auth + orders + stock flows.
9. **i18n migration** — biggest backlog item.
10. **WAC undervaluation backfill SQL + code fix** (E4).

---

## 11. File tour for a new dev

```
freelance/
├── PROJECT_STATUS.md              ← you are here
├── backend.md                     ← detailed backend audit (still useful as reference)
├── flutter.md                     ← detailed flutter audit (still useful as reference)
├── e2e-findings.md                ← 4 bugs found during e2e testing
├── (older audits — historical)
├── social-commerce-backend/
│   ├── src/
│   │   ├── app.ts                 ← Fastify bootstrap + plugin order + skip-list
│   │   ├── server.ts              ← entry, starts cron jobs
│   │   ├── config/env.ts          ← Zod-validated env (read this first)
│   │   ├── lib/
│   │   │   ├── prisma-tenant-guard.ts  ← MULTI-TENANT GUARD (read this!)
│   │   │   ├── jwt.ts, bcrypt.ts, otp.ts, brevo.ts, cloudinary.ts
│   │   │   └── subscription-emails.ts  ← Brevo email templates
│   │   ├── middleware/            ← authenticate, boutique-context, subscription-gate, admin-guard
│   │   ├── plugins/               ← prisma, redis, sentry, rate-limit
│   │   ├── modules/               ← auth, orders, products, stock, customers, goals, profit,
│   │   │                              dashboard, boutiques, subscriptions, images, user
│   │   │                              (admin/* and notifications/* are intentionally empty)
│   │   ├── jobs/                  ← trial-check, renewal-reminder, goal-period-check
│   │   ├── test-helpers/          ← e2e infrastructure (global-setup, e2e-helpers, db-fixtures)
│   │   └── modules/**/__tests__/  ← e2e test suites (10 files, 103 tests)
│   ├── prisma/
│   │   ├── schema.prisma          ← single source of truth for the data model
│   │   └── migrations/
│   └── .env / .env.example        ← .env is gitignored
└── bochboch/
    ├── lib/
    │   ├── main.dart              ← entry; gates dev-reset behind DIDO_DEV_RESET
    │   ├── router.dart            ← go_router config + ShellRoute + bottom nav
    │   ├── core/
    │   │   ├── api/               ← dio_client, auth_interceptor, auth_events, api_endpoints
    │   │   ├── errors/            ← AppException + ErrorHandler (now propagates code+errors)
    │   │   ├── observability/     ← sentry_bootstrap, posthog_service (consent-gated)
    │   │   ├── theme/             ← AppTheme + AppColors
    │   │   ├── i18n/ + ../l10n/   ← ARB files (~5% complete)
    │   │   ├── deep_links/        ← deep_link_service (no schemes mapped after Paymee removal)
    │   │   └── db/                ← Drift app_database (onboarding drafts only)
    │   ├── shared/providers/      ← authStateProvider, themeProvider, userNameProvider
    │   ├── features/
    │   │   ├── auth/              ← register, login, verify-email, forgot, reset
    │   │   ├── boutiques/         ← currentBoutiqueProvider lives here
    │   │   ├── orders/, products/, customers/, goals/, profit/, stats/, stock/, settings/
    │   │   ├── insights/          ← empty scaffolding (delete or implement)
    │   │   └── onboarding/
    │   └── shared/widgets/        ← DidoButton, DidoScaleTap (canonical)
    ├── dart_defines/
    │   ├── dev.json               ← gitignored; your local secrets live here
    │   └── dev.example.json       ← committed template with empty placeholders
    └── pubspec.yaml
```

---

## 12. Test status

| Suite | Where | Tests | Status |
|---|---|---|---|
| Backend unit | `src/lib/__tests__/prisma-tenant-guard.test.ts` | 13 | ✅ Pass |
| Backend integration | `src/modules/orders/__tests__/order-stock-integration.test.ts` | 16 | ✅ Pass |
| Backend e2e | `src/**/__tests__/*.e2e.test.ts` (10 files) | 103 | ✅ Pass |
| **Backend total** | — | **132** | ✅ Pass |
| Flutter analyze | `flutter analyze` | — | ✅ Clean |
| Flutter widget tests | `test/` | 0 | ⚠️ Not yet written |

---

End of document.
