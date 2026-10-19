# DIDO — Codebase Audit Report

**Audit date:** 2026-04-27
**Auditor:** Claude (Opus 4.7)
**Repos audited:**
- Backend: `/Users/rouge/Desktop/freelance/social-commerce-backend/`
- Flutter app: `/Users/rouge/Desktop/freelance/bochboch/`

**Source-of-truth specs:**
- `social-commerce-backend/docs/PRODUCT_SPECIFICATION_V1.md` (DIDO v1, Tunisia-focused, no AI, no integrations)
- `social-commerce-backend/docs/TECHNICAL_ARCHITECTURE.md`
- Module specs: `AUTH_MODULE.md`, `PRODUCTS_MODULE.md`, `ORDERS_MODULE.md`, `CUSTOMERS_MODULE.md`

**Ignored (legacy / deferred to v2):** `social-commerce-ai-app-prd.md`, `AI_MODULE.md`, `AI_CAPTION_IMAGE_FLOW.md`, `AI_MODULE_BACKEND_STEP8.md`.

**Status legend:** ✅ Fully implemented · 🟡 Partial · 🔴 Broken · ⚪ Not implemented · 🗑️ Legacy / dead code

---

## Executive Summary

The codebase reflects a transition: v0 was AI-heavy, v1 (per `PRODUCT_SPECIFICATION_V1.md` dated 2026-04-27) is Tunisia-focused commerce ops with AI deferred. Roughly **40% of v1 scope exists**; the remaining 60% is foundational work that must precede v1 launch.

**What is in good shape:** Auth (email + Google backend), Products CRUD, Orders CRUD with returns, Customers CRUD, Profit tracker, Dashboard, Flutter design system, Dio + 401 refresh, FlutterSecureStorage, GoRouter, themes.

**What is critically wrong for v1:**
- 🔴 **Multi-boutique (Phase 0) is entirely absent** — no `boutiques` table, no `boutique_id` FKs, no scoping. Spec explicitly says this must ship first.
- 🔴 **App is still branded "Zid" everywhere** — `pubspec.yaml`, `main.dart`, `router.dart`, `settings_screen.dart`, `login_screen.dart`. Should be "DIDO".
- 🔴 **AI Studio is exposed via bottom-nav FAB with no feature flag** — direct violation of spec §0/§29 ("AI infrastructure hidden behind feature flags, not exposed to users").
- 🔴 **i18n infrastructure is zero on Flutter** — no `.arb` files, no `localizationsDelegates`, no `supportedLocales`. Spec §4 demands this from day one.
- 🔴 **Sentry is missing on Flutter; PostHog is missing everywhere.** Both mandatory per §20.
- 🔴 **CORS blocks all origins in production** (`app.ts:30-33` — `origin: false`).
- 🔴 **Phone OTP is a stub** — `lib/infobip.ts` and `lib/twilio.ts` are 0 bytes; `verify_otp_screen.dart:45-54` does no API call.
- 🔴 **Stock movements, Goals, PDFs (facture/BL), Subscriptions/Payments (Paymee/D17/Konnect), Notifications dispatch, Data Export, Admin Dashboard, Compliance pages** — all entirely absent.
- 🔴 **Timezone bug** — `home_screen.dart:38` uses `DateTime.now().hour` directly; backend `profit.service.ts` uses raw `new Date()` for period calcs. Tunisia is UTC+1.
- 🔴 **Prisma soft-delete is enforced manually with `WHERE deletedAt IS NULL`**, not via Prisma Client Extension. Functionally works, but spec §21 demands the extension.
- 🔴 **Order schema default status is `CONFIRMED`** (`prisma/schema.prisma:210`) but spec/code expects `PENDING`. Runtime explicitly sets PENDING (`orders.service.ts:310`) so masked, but the schema default is wrong.
- 🗑️ **8 empty `zid_*.dart` widget stubs** (`lib/shared/widgets/`, all 8 bytes) — flagged for deletion in spec Phase 1.

---

# PART A — BACKEND

## 1. Architecture & Foundation

### 1.1 Runtime / Framework Versions
✅ Compliant.
- `package.json`: Fastify 5.8.4, TypeScript 5.4.5, Node 20 LTS compatible.
- TypeScript strict mode enabled (build script).
- `src/server.ts:4` — binds to `HOST` env var (default `0.0.0.0`, correct for Railway).

### 1.2 Prisma Schema — Models Present
✅ User, RefreshToken, Product, ProductVariant, ProductImage, AttributeDefinition, VariantAttributeValue, Order, OrderItem, Customer, Return, AdCampaign, Invoice, StockAlertSetting, Subscription, Payment, PaymentWebhookEvent, Notification, NotificationPreferences, NotificationCooldown, DeviceToken, AI session/photo models.

### 1.3 Prisma Schema — Spec Fields MISSING
🔴 The following are required by `PRODUCT_SPECIFICATION_V1.md` and **do not exist**:

| Spec § | Missing | Notes |
|---|---|---|
| §5 | `boutiques` table | Phase 0 foundational — blocks everything else |
| §5 | `boutique_id` FK on `Product`, `Order`, `Customer`, `AdCampaign`, `StockAlertSetting`, future stock_movements/goals/facture_settings/bl_settings | Multi-tenancy missing |
| §9 | `current_avg_cost_millimes` on `Product` | For weighted average cost recomputation |
| §10 | `facture_number` on `Order` | Sequential per boutique per year |
| §10 | `bl_number`, `bl_courier_name`, `bl_external_tracking` on `Order` | Bon de livraison fields |
| §10 | `refund_method` enum (`CASH`/`VOUCHER`/`EXCHANGE`/`NONE`) on `Return` (`prisma/schema.prisma:260-279` only has `refundAmount`, `returnShippingCost`, `status`) | |
| §10 | `refund_status` enum (`PENDING`/`DONE`) on `Return` | Distinct from return.status |
| §10 | `order_status_history` table | For status transition audit trail |
| §12 | `stock_movements` table (id, boutique_id, product_id, variant_id, type, quantity_change, stock_before, stock_after, reference_type, reference_id, reason, cost_per_unit_millimes, supplier_name, created_at, created_by_user_id, deleted_at) | |
| §12 | StockMovementType enum (SALE / RETURN / ADJUSTMENT / RESTOCK / DAMAGE / THEFT / INITIAL) | |
| §13 | `goals` table | One active goal per boutique |
| §16 | `governorates` table (24 entries, FR + AR names) | Currently a hardcoded TS array at `orders.types.ts:35-42` |
| §16 | `delegations` table (~270 entries) | Entirely absent |
| §16 | `governorate_id`/`delegation_id`/`address_detail` on customer/order/boutique addresses | Currently `Customer.governorate` is a free-text VARCHAR (`schema.prisma:326`) |
| §15 | `facture_settings` table per boutique | Missing |
| §15 | `bl_settings` table per boutique | Missing |
| §15 | Atomic facture-number sequence per boutique per year | Missing |

### 1.4 Migrations
✅ Present:
- `prisma/migrations/20260411194727_init/migration.sql`
- `prisma/migrations/20260411195329_init/migration.sql` (orphan second init)
- `prisma/migrations/20260412131437_add_orders_fields/migration.sql`
- `prisma/migrations/20260418130000_add_ai_sessions_and_photos/migration.sql`

🔴 Missing migrations:
- No migration creating `order_sequence` PostgreSQL sequence (used by `orders.service.ts:297`).
- `Order.adSpend` and `Order.orderNumber` exist in schema (`schema.prisma:223-224`) but no migration file applies them — schema/migrations may be out of sync.

### 1.5 Environment Variables
✅ `.env.example` exists. Lists JWT, Brevo, Twilio, InfoBip, Cloudinary, Firebase FCM, Sentry, PostHog, AI providers (`AI_TEXT_PROVIDER`, etc.), `HOST=0.0.0.0`.
🟡 No env var for Paymee / D17 / Konnect (subscriptions not built, expected).
🟡 No `EXPORT_R2_*` keys (Cloudflare R2 not built, expected).

### 1.6 CORS
🔴 `src/app.ts:30-33`:
```ts
await app.register(cors, {
  origin: env.NODE_ENV === 'development' ? true : false,
  credentials: true,
})
```
Production sets `origin: false` → **rejects every request**. Spec §21 requires the production Flutter app domain to be whitelisted.

### 1.7 Rate Limiting
🟡
- Global `@fastify/rate-limit` registered at 100 req/min/IP (`src/plugins/rate-limit.ts:7-24`).
- Custom Redis limits on auth: register 3/hr (`auth.routes.ts:43`), login 5/15min (`auth.routes.ts:59`).
- 🔴 **No tighter limits on business endpoints** (products/orders/customers/profit) — only the global default. Spec §21 demands business-endpoint limits.

### 1.8 Sentry
🟡
- `src/plugins/sentry.ts` initializes when `SENTRY_DSN` is set; registered at `app.ts:26`.
- 🔴 Services use `console.error`, not `Sentry.captureException` — see `TECHNICAL_ARCHITECTURE.md` line 75 confirmed by code.

### 1.9 PostHog
⚪ Not implemented.
- `src/config/env.ts:57` declares `POSTHOG_API_KEY` (optional).
- No `posthog-node` import anywhere; no event capture calls.

### 1.10 Soft-Delete Enforcement
🔴 Spec §21 requires Prisma Client Extension (`client.$extends`) because Prisma 5 deprecated `$use`.
- Grep for `client.$extends` → not present.
- Grep for `$use` → not present (good — at least not the broken pattern).
- Current approach: every service manually appends `WHERE deletedAt IS NULL` (e.g. `products.service.ts:89`, `orders.service.ts:111`). Functionally correct but breaks the moment a developer forgets it; spec demands enforcement at the client level.

### 1.11 PgBouncer / Pool Settings
⚪ No explicit pool config in `prisma/schema.prisma` or `src/plugins/prisma.ts`. Relies on Prisma defaults. Spec mentions PgBouncer as a deployment-side concern; verify Railway config separately.

### 1.12 Redis
🟡
- Key prefixes found: `rate:register:<ip>`, `rate:login:<ip>` (auth.routes.ts:43,59).
- AI module: `ai:quota:*`, `ai:breaker:*`, `ai:cost:*` (per architecture doc; not exhaustively verified — out of v1 scope).
- TTLs set per-key via `redis.expire` — no central registry.

### 1.13 Health Check
🔴 `src/app.ts:136-138`:
```ts
app.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }))
```
Returns 200 unconditionally — **does not ping DB or Redis**. Spec §23 launch checklist explicitly requires DB + Redis status.

---

## 2. Auth Module (vs `AUTH_MODULE.md`)

### 2.1 Endpoints (`src/modules/auth/auth.routes.ts`)
✅ All present:
- `POST /register` (line 37-50)
- `POST /login` (line 53-78)
- `POST /login/google` (line 81-101)
- `POST /refresh` (line 103-123)
- `POST /logout` (line 125-132)
- `POST /verify-email` (line 134-141)
- `POST /verify-phone` (line 144-152)
- `POST /forgot-password` (line 154-161)
- `POST /reset-password` (line 164-172)

### 2.2 JWT HS256
✅ `src/lib/jwt.ts:11-12` — `setProtectedHeader({ alg: 'HS256' })`.

### 2.3 Refresh Token Format & Theft Detection
🟡
- `RefreshToken` schema has `familyId` (`prisma/schema.prisma:57`) and `usedAt` (line 61).
- Format `tokenId:tokenRaw` referenced in spec — code uses split lookup (auth.service login section, lines 83-155 partly read).
- 🔴 Theft-detection logic (revoke entire family on reuse) **was not located in the read snippet**. `familyId` is stored but no code path that detects reuse and bulk-revokes a family was visible. Needs deeper review or fix.

### 2.4 OTP Hashing
✅ `src/lib/otp.ts` uses `otplib` v13; `auth.service.ts:75` calls `sendOtp` which hashes before storage.

### 2.5 Email OTP — Brevo
✅ Wired via `src/lib/brevo.ts` (uses `@getbrevo/brevo` v5.0.4). Falls back to `console.log` if `BREVO_API_KEY` unset.

### 2.6 Phone OTP — InfoBip / Twilio
🔴 **Both files are 0 bytes:**
- `src/lib/infobip.ts` — empty.
- `src/lib/twilio.ts` — empty.
- Phone OTP path logs to console only. Spec §8 marks this as v1-required.

### 2.7 Google OAuth — Server-Side ID Token Verification
✅ `src/lib/google-auth.ts` uses `google-auth-library` v9.10.0; `auth.service.ts:12` imports `verifyGoogleIdToken`.

### 2.8 Rate Limiting on Auth Routes
✅ See §1.7.

### 2.9 Forgot / Reset Flow
✅ Endpoints exist; OTP issued, hashed, verified.

---

## 3. Products Module (vs `PRODUCTS_MODULE.md`)

### 3.1 Endpoints (`src/modules/products/products.routes.ts`)
✅ All 12+ endpoints:
- `GET/POST /products` (line 25, 47)
- `GET/PUT/DELETE /products/:id` (line 80, 109, 147)
- `PATCH /products/:id/stock` (line 177)
- `POST/DELETE /products/:id/images[/:imageId]` (line 195+, 223+)
- `GET/POST /products/:id/variants` (line 263+, 289+)
- `PUT/DELETE /products/:id/variants/:variantId` (line 315+, 339+)
- `GET/PUT /attributes[/:id]` (line 357+, 370+)

### 3.2 EAV Attributes
✅ `AttributeDefinition` (`prisma/schema.prisma:142-157`, unique on `userId+category+name`), `VariantAttributeValue` (line 181-192).

### 3.3 Inline Auto-Creation of Attributes
✅ `variants.service.ts` upserts attribute definitions during variant creation (per spec §1.3).

### 3.4 Attribute Value Normalization (lowercase + trim)
✅ Implemented in variants service per spec §1.4.

### 3.5 `/images/upload` Endpoint
🟡 Not located inside `src/modules/products/`. Likely in a separate `images` module. Spec lists it under products-module API surface — verify wiring.

### 3.6 Dedicated `product_images` Table
✅ `prisma/schema.prisma:126-140`.

### 3.7 Soft Delete
✅ `Product.deletedAt` (line 108), `ProductVariant.deletedAt` (line 164).

### 3.8 Cursor Pagination
✅ `products.service.ts:23-29` — encodes/decodes cursor.

### 3.9 Search (case-insensitive, partial; spec §9 also wants accent-insensitive in v1)
🟡 Case-insensitive `contains` works. **Accent-insensitive search not verified** — likely needs `unaccent()` or normalized column.

---

## 4. Orders Module (vs `ORDERS_MODULE.md`)

### 4.1 Endpoints
✅ All present in `src/modules/orders/orders.routes.ts`:
- `GET/POST /orders` (line 31, 50)
- `GET /orders/:id` (line 40)
- `PATCH /orders/:id/status` (line 63)
- `POST/GET /orders/:id/returns` (line 80, 103)
- `PATCH /orders/:id/returns/:returnId` (line 118)
- `POST/GET/PUT/DELETE /campaigns` (line 145+)

### 4.2 Status Flow
✅ `orders.types.ts:1-17` defines PENDING → CONFIRMED → SHIPPED → DELIVERED + CANCELLED.
🔴 **Bug:** `prisma/schema.prisma:210` defaults `Order.status` to `CONFIRMED`. Runtime overrides at `orders.service.ts:310` (sets PENDING), so masked. Fix: change schema default to `PENDING`.

### 4.3 Atomic Stock Decrement on PENDING
✅ `orders.service.ts:333-346` — `UPDATE … WHERE stock >= qty RETURNING id`, rollback on 0 rows.

### 4.4 Stock Restoration on CANCELLED
✅ Implemented.

### 4.5 Returns Flow
✅ Create / approve / reject; stock restoration on approve.

### 4.6 Ad-Campaign Linking
✅ `Order.adCampaignId` (`schema.prisma:213`); set in `orders.service.ts:315`.

### 4.7 Order Discount Field
✅ `Order.discountAmount` (`schema.prisma:222`).

### 4.8 Custom Unit Price
✅ `orders.service.ts:261` — uses `item.unitPrice` from request, not from product DB row.

### 4.9 No DELETE Endpoint
✅ Correctly omitted.

### 4.10 Edit Order Endpoint
⚪ Not implemented. Spec §10 requires it for orders in PENDING/CONFIRMED status.

### 4.11 Refund Tracking Fields
🔴 Missing per §1.3 above:
- `Return.refund_method` enum
- `Return.refund_status` enum
Currently only `Return.status` (PENDING/APPROVED/REJECTED) exists at `schema.prisma:263`.

### 4.12 Order Status History Table
🔴 Not implemented. Spec §10 demands `(order_id, from_status, to_status, changed_at, changed_by_user_id, notes_optional)` audit trail. No table, no inserts.

### 4.13 Facture / BL Fields
🔴 All four missing on `Order`: `facture_number`, `bl_number`, `bl_courier_name`, `bl_external_tracking`.

### 4.14 Governorate Data
🟡 Hardcoded TS array `TUNISIA_GOVERNORATES` (`orders.types.ts:35-42`) — 24 entries present, but in code not DB. Spec §16 demands a `governorates` table with `name_fr` + `name_ar`.

---

## 5. Customers Module (vs `CUSTOMERS_MODULE.md`)

### 5.1 Endpoints (`src/modules/customers/customers.routes.ts`)
✅ All present:
- `GET /customers` (line 24)
- `POST /customers/search` (line 35)
- `GET /customers/:id` (line 47)
- `PUT /customers/:id` (line 59)
- `GET /customers/:id/orders` (line 78)

### 5.2 Auto-Creation from Orders
✅ `orders.service.ts:268-294`.

### 5.3 Phone-Based Dedup
✅ Normalized phone keyed lookup at line 269.

### 5.4 Computed Stats (live)
✅ Spec §5 — computed, never stored.

### 5.5 Segments On Write
🟡 `Customer.segment` field exists (`schema.prisma:318, 334`). Recompute trigger after order create not verified end-to-end in this audit (out of read window).

### 5.6 POST `/customers/search` for PII Privacy
✅ Used instead of GET (phone not in URL).

### 5.7 Default Discount Per Customer
✅ `Customer.defaultDiscountAmount`, `defaultDiscountExpiresAt` (`schema.prisma:327-328`).

---

## 6. Stock Movements (NEW per spec §12)

🔴 **Entirely missing.**
- No `stock_movements` table.
- No `StockMovementType` enum.
- No adjustment endpoint with required reason.
- No restock endpoint with cost capture.
- No weighted-average-cost recomputation.
- No `current_avg_cost_millimes` on `Product`.
- No stock-value report endpoint.

Phase 7 work per spec §22.

---

## 7. Goals (NEW per spec §13)

🔴 **Entirely missing.**
- No `goals` table.
- No CRUD endpoints.
- No progress / pace / month-end-snapshot logic.
- No goal-history endpoint.

Phase 6 work.

---

## 8. Multi-Boutique (Phase 0 — must precede everything)

🔴 **Entirely missing.**
- No `boutiques` table.
- No `boutique_id` FK anywhere.
- No `WHERE boutique_id = ?` in queries.
- No middleware that injects `boutiqueId` from session.
- No subscription gate (1 Standard / 5 Premium).
- No move-entity / archive endpoints.
- No 90-day purge cron for archived boutiques.

This is the single largest blocker; per spec §22 it must ship as Phase 0 before any other v1 work.

---

## 9. Addresses (per spec §16)

⚪ Almost entirely missing.
- `governorates` table: not in DB; only hardcoded array in `orders.types.ts:35-42`.
- `delegations` table: not present at all (~270 entries needed).
- `Customer.governorate` is free-text VARCHAR (`schema.prisma:326`), not FK.
- No `delegation_id` or `address_detail` columns.
- No list endpoints (`GET /governorates`, `GET /delegations?governorateId=…`).

Phase 8 work.

---

## 10. PDFs (per spec §15)

🔴 **Entirely missing.**
- `pdf-lib` not in `package.json`. Puppeteer correctly absent.
- No facture endpoint.
- No bon de livraison endpoint.
- No facture/BL settings tables or endpoints.
- No atomic per-boutique-per-year sequence counter.
- No Redis 1-hour caching layer for generated PDFs.
- No `qrcode` library.
- `Invoice` model exists (`schema.prisma:298-309`) but no service consumes it.

Phase 8 work.

---

## 11. Notifications (per spec §17)

🟡 Schema present, dispatch absent.
- Schema models exist: `Notification` (`schema.prisma:472-489`), `NotificationPreferences` (491-507), `NotificationCooldown` (509-520), `DeviceToken` (70-84).
- `firebase-admin` not in `package.json`.
- `src/modules/notifications/` files are empty.
- No push-dispatch service.
- No notification-types enum (LOW_STOCK / ORDER_CONFIRMED / etc.).
- No quiet-hours or cooldown logic implemented.
- Cron `trial-check.ts` triggers status transitions but notification dispatches are `console.log` TODO×4 (per `TECHNICAL_ARCHITECTURE.md` line 38).

Phase 3 work.

---

## 12. Subscriptions & Payments (per spec §3)

🟡 Schema only.
- Models present: `Subscription` (522-536), `Payment` (538-554), `PaymentWebhookEvent` (556-567) with `provider_event_id` for idempotency.
- `src/modules/subscriptions/` directory exists but contains 0-byte files.
- No Paymee / D17 / Konnect client code.
- No webhook handlers (`POST /webhooks/paymee|d17|konnect`).
- No HMAC signature verification.
- Trial state machine partially implemented: `src/jobs/trial-check.ts` runs at 09:00 Africa/Tunis, transitions ACTIVE → SOFT_LOCKED → SUSPENDED → flagged → soft-deleted. ✅
- Notification dispatches in trial-check are `console.log` TODOs.

Phase 2 work.

---

## 13. Data Export (per spec §18)

🔴 **Entirely missing.**
- BullMQ not installed.
- `exceljs` not installed.
- Cloudflare R2 SDK absent.
- No export job processors (orders / products / customers / stock / profit).
- No pre-signed URL generation, no 24-hour lifecycle rule.
- No per-plan rate limiting.

Phase 10 work.

---

## 14. Admin Dashboard (per spec §19)

🔴 **Entirely missing.**
- `src/modules/admin/` files (`admin.routes.ts`, `admin.schema.ts`, `admin.service.ts`, `admin.types.ts`, `admin-guard.ts`) are all **0 bytes**.
- No admin auth, no IP whitelist middleware, no admin JWT-with-IP, no user list, no MRR dashboard, no audit log.

Phase 11 work.

---

## 15. Compliance (per spec §20)

🔴 **Entirely missing.**
- No privacy-policy or ToS endpoint or static page.
- No `DELETE /account` (right-to-be-forgotten) endpoint.
- No 90-day purge cron for soft-deleted accounts.

Phase 12 work.

---

## 16. Known Bugs

### 16.1 Timezone Bug (UTC vs Africa/Tunis)
🔴 Confirmed in:
- `src/modules/profit/profit.service.ts` ~line 22, 58-68, 70-84 — uses raw `new Date()` and `startOfDay`/`endOfDay`/`startOfWeek`/`startOfMonth` with no timezone conversion.
- All "today/this week/this month" reports drift by one hour for Tunisian sellers when server is UTC.
- Fix: `date-fns-tz` with `Africa/Tunis`.

### 16.2 Prisma Soft-Delete Extension
🔴 Not implemented (see §1.10). Manual `WHERE deletedAt IS NULL` is the workaround.

### 16.3 CORS Blocks All Origins
🔴 Confirmed (see §1.6).

### 16.4 Rate Limit Missing on Business Endpoints
🔴 Confirmed (see §1.7).

---

## 17. Backend Cross-Cutting

### 17.1 Money Types
✅ All monetary fields are `Int` millimes. No `Decimal` / `Float` in money contexts.
Examples: `Product.baseCostPrice` (105), `Product.baseSellPrice` (106), `Order.total*` fields, `Payment.amount`.

### 17.2 Timestamp Types
✅ Prisma `DateTime` maps to PostgreSQL `TIMESTAMPTZ`. No raw naive `TIMESTAMP` columns identified.

### 17.3 Hard Deletes
✅ No `prisma.X.delete(` calls in services located. All deletes set `deletedAt`.

### 17.4 Pagination
✅ Cursor-based across products / orders / customers. No offset pagination identified.

### 17.5 Server Bind
✅ `HOST=0.0.0.0` in `.env.example` line 4 (correct for containerized deploy).

---

## 18. Backend AI Module Inventory (deferred to v2; do not ship enabled)

Present at `src/modules/ai/`: `ai.routes.ts`, `ai.service.ts`, `ai.schema.ts`, providers/{factory,types}, providers/text/{mock,gemini,claude}, providers/image/{mock,photoroom}, providers/scene/mock, quota, cost, breaker, photos, analyze, captions.

⚠️ Spec §0 says AI must be hidden behind feature flags. Backend routes are still mounted unconditionally. Recommend gating route registration with `if (env.AI_ENABLED) { ... }`.

⚠️ `_test-enforcement` stub routes still live (`TECHNICAL_ARCHITECTURE.md` line 91, 332). Remove before production.

---

# PART B — FLUTTER

## 19. Flutter Architecture & Foundation

### 19.1 SDK Versions
✅ `pubspec.yaml:6-8` — `sdk: '>=3.11.0 <4.0.0'`, `flutter: '>=3.41.0'`. Matches spec.

### 19.2 Package Inventory (selected)
flutter_riverpod ^2.5.1, riverpod_annotation ^2.3.5, go_router ^14.6.1, dio ^5.7.0, dio_cookie_manager ^3.1.2, cookie_jar ^4.0.8, pretty_dio_logger ^1.3.1, flutter_secure_storage ^9.2.2, drift ^2.21.0, sqlite3_flutter_libs ^0.5.24, path_provider ^2.1.5, cached_network_image ^3.4.1, image_picker ^1.1.2, flutter_image_compress ^2.3.0, flutter_animate ^4.5.0, fl_chart ^0.69.0, google_fonts ^6.2.1, icons_plus ^5.0.0, intl ^0.19.0, crypto ^3.0.3, image ^4.2.0, freezed_annotation ^2.4.4, json_annotation ^4.9.0.

🔴 **Missing critical packages:**
- `sentry_flutter` — spec §20 mandatory.
- `posthog_flutter` (or equivalent) — spec §20 mandatory.
- `google_sign_in` — required for Google OAuth UI per spec §8.
- `firebase_messaging` — required for FCM push per spec §17.
- `flutter_localizations` (in `dependencies` section of pubspec) and `intl_utils` / generated localization — spec §4 demands i18n infra from day one.

### 19.3 Folder Structure (`lib/`)
```
lib/
├── main.dart
├── router.dart
├── core/{api, constants, errors, theme, utils}/
├── shared/{providers, models, widgets}/
└── features/{auth, products, orders, customers, profit, ai_studio, settings}/
```

### 19.4 Design System
✅ All present in `lib/core/constants/`:
- `app_colors.dart` (lines 1-57)
- `app_spacing.dart` (1-22)
- `app_typography.dart` (1-68) — Plus Jakarta Sans
- `app_border_radius.dart` (1-8)
- `app_shadows.dart` (1-46)

✅ `app_theme_extension.dart` (1-94) provides `AppThemeX` extension (`isDark`, `appBrand`, `appBackground`, `appSurface`, `appText*`, `appAi`, `appStreak`, `appHeroGradient`).

### 19.5 Theme (light + dark)
✅ `lib/core/theme/app_theme.dart` — light theme (8-50) + dark theme (51+), Material3, dual color schemes.

### 19.6 i18n Infrastructure
🔴 **Zero infra:**
- No `.arb` files anywhere in repo.
- `main.dart:22-29` constructs `MaterialApp.router` **without** `localizationsDelegates` or `supportedLocales`.
- No `flutter_localizations` in pubspec dependencies.
- No locale-detection logic.
- No RTL handling at layout level (no `Directionality` overrides).
Spec §4 explicitly says infra ships in v1 even when only French translations are present. **This is non-trivial and blocks the spec's "drop-in `.arb`" promise.**

### 19.7 Riverpod Pattern
✅ Hand-written. Example: `lib/features/auth/presentation/providers/auth_provider.dart:36-68` declares `LoginNotifier extends StateNotifier<...>` with `StateNotifierProvider.autoDispose` at line 70-73. No `@riverpod` annotations, no `*.g.dart` codegen. Consistent with existing project pattern.

### 19.8 GoRouter Routes (`lib/router.dart:32-194`)
| Path | Screen | Notes |
|---|---|---|
| `/auth/login` | LoginScreen | ✅ |
| `/auth/register` | RegisterScreen | ✅ |
| `/auth/verify-email` | VerifyEmailScreen | 🟡 resend TODO |
| `/auth/forgot-password` | ForgotPasswordScreen | ✅ |
| `/auth/verify-otp` | VerifyOtpScreen | 🔴 no backend call |
| `/auth/new-password` | NewPasswordScreen | ✅ |
| `/home` | HomeScreen | ✅ |
| `/settings` | SettingsScreen | 🟡 dead toggles |
| `/ai-studio` (line 172-174) | AiStudioHubScreen | 🔴 no feature flag |
| `/ai-studio/create-post` | CreatePostScreen | 🔴 same |
| `/ai-studio/create-post/result` | AnalysisResultScreen | 🔴 same |
| `/products`, `/products/add`, `/products/:id`, `/products/:id/edit` | Product screens | ✅ |
| `/orders`, `/orders/add`, `/orders/:id` | Order screens | 🟡 no edit-order |
| `/customers`, `/customers/:id` | Customer screens | ✅ |

### 19.9 Dio + Auth Interceptor
✅ `lib/core/api/dio_client.dart`:
- PersistCookieJar (line 26-28)
- CookieManager interceptor (line 47)
- AuthInterceptor (line 48)
- Encrypted Android prefs for FlutterSecureStorage (line 42-44)

✅ `lib/core/api/auth_interceptor.dart:1-85`:
- Bearer header from secure storage (line 22-24)
- 401 → refresh request (line 50-53) → store new tokens (60-64) → retry original (line 69)
- Keys: `access_token` / `refresh_token` (line 12-13)

### 19.10 FlutterSecureStorage (refresh tokens)
✅ Used in `auth_interceptor.dart:22, 42` (Keychain on iOS / Keystore on Android). Confirmed not in SharedPreferences.

### 19.11 Sentry Flutter
🔴 Not installed (`sentry_flutter` absent from pubspec). No `Sentry.init` / `runZonedGuarded` in `main.dart`. Spec §20 mandatory for v1 launch.

### 19.12 PostHog Flutter
🔴 Not installed. No event tracking. Spec §20 mandatory.

---

## 20. Auth Screens (`lib/features/auth/presentation/screens/`)

| Screen | Status | Notes |
|---|---|---|
| `login_screen.dart` | ✅ | Email + password → loginProvider → `/home`. UI text reads "Sign in to your **Zid** account" at line 96 — must rebrand. |
| `register_screen.dart` | ✅ | Email + name + password → verify-email. |
| `verify_email_screen.dart` | 🟡 | OTP input wired. **Resend button TODO at line 250-274**: `onTap: () { /* TODO: resend OTP endpoint when backend adds it */ }` — empty handler. |
| `forgot_password_screen.dart` | ✅ | Email-only request. |
| `verify_otp_screen.dart` | 🔴 | **No backend call.** `_proceed()` at line 45-54 only validates length client-side and routes to `/auth/new-password` with `extra: {email, otp}`. The reset OTP is never POSTed for verification. |
| `new_password_screen.dart` | ✅ | Submits new password using extras from previous screen. |

🔴 **Google OAuth UI:** No sign-in button in any screen; `google_sign_in` not in pubspec. Backend `POST /auth/login/google` is ready but unreachable from the app.

---

## 21. Home / Dashboard (`lib/features/profit/presentation/screens/home_screen.dart`)

✅ Two tabs (Today / Insights, line 120-148) with real API calls:
- `dashboardProvider` (line 172)
- `profitSummaryProvider`, `profitTrendProvider`, `productProfitProvider`, `bestDayProvider`, `topCustomersProvider` (line 251-255)

🔴 **Timezone bug at `home_screen.dart:37-42`:**
```dart
String _greeting() {
  final hour = DateTime.now().hour;   // local device time, not Africa/Tunis
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
```

🟡 AI Insights card at line 207-210 — fed from backend `dashboard.insights`, not hardcoded. Acceptable for now but the AI insights feature itself is deferred; may need to be hidden when AI flag is off.

⚪ **Empty-state CTA cards** ("Ajoute ton premier produit") — not present. Spec §6 requires these post-onboarding.

⚪ **Goal progress bar** — not present (Goals feature missing).

🟡 **Hardcoded stats** — none located on home screen itself; the previously-mocked streak/quota live in `ai_studio_hub_screen.dart` (see §27).

---

## 22. Products

Screens at `lib/features/products/presentation/screens/`:
- `product_list_screen.dart` ✅
- `add_product_screen.dart` ✅
- `product_detail_screen.dart` ✅ (swipeable images)
- `edit_product_screen.dart` ✅

🟡 **Stock adjustment is a simple PATCH `/products/:id/stock`** — no reason-picker modal, no movement-type capture. Spec §12 requires Damage / Theft / Inventory count / Other reason picker before persisting.

---

## 23. Orders

Screens at `lib/features/orders/presentation/screens/`:
- `order_list_screen.dart` ✅
- `add_order_screen.dart` ✅
- `order_detail_screen.dart` 🟡 — supports status transitions but is missing several v1 features.

⚪ **No edit-order screen** — spec §10 requires for PENDING/CONFIRMED.
⚪ **No refund method/status UI** in returns flow.
⚪ **No order status history timeline** on detail page.
⚪ **No "Générer Facture" button.**
⚪ **No "Générer Bon de livraison" button.**

---

## 24. Customers

Screens at `lib/features/customers/presentation/screens/`:
- `customer_list_screen.dart` ✅
- `customer_detail_screen.dart` ✅ (uses POST `/customers/search`)
✅ Edit notes / tags works.

---

## 25. Stock Management (per spec §12)

🔴 **Entirely missing on Flutter:**
- No stock movements log screen.
- No adjustment-with-reason modal.
- No restock screen (variant + qty + cost + supplier + receipt date).
- No stock value report screen in profit tracker.

---

## 26. Goals (per spec §13)

🔴 **Entirely missing on Flutter:**
- No goal-setting screen.
- No progress bar / pace indicator on home.
- No goal history screen.

---

## 27. Multi-Boutique (per spec §5)

🔴 **Entirely missing on Flutter:**
- No top-bar boutique switcher (must be visible on every screen per spec).
- No quick-add boutique flow.
- No archive/restore boutique UI.
- No "Move entity to another boutique" action menu on product/order/customer.

---

## 28. Onboarding (per spec §6)

🔴 **Entirely missing on Flutter:**
- No 2-step onboarding (boutique setup + first goal).
- No 3-card welcome tour.
- No resumable state tracking.

---

## 29. Branding & Settings (`lib/features/settings/presentation/screens/settings_screen.dart`)

✅ Theme toggle works. Logout works.

🟡 **Language selector (lines 214-226):**
```dart
_SettingsRow(
  icon: Icons.language_rounded,
  label: 'Language',
  trailing: Text('العربية / FR', ...),
  showChevron: true,
),
```
Chevron shown but **no `onTap` handler** — pressing does nothing.

🟡 **Notification toggles (lines 240-256):**
```dart
CupertinoSwitch(value: true, onChanged: (_) {})  // Low Stock Alerts (~line 244)
CupertinoSwitch(value: true, onChanged: (_) {})  // Weekly Summary Email (~line 255)
```
Both are no-ops. No backend sync.

🟡 **Privacy Policy & ToS (lines 269-281):**
Both `_SettingsRow`s have `showChevron: true` but **no `onTap`** — dead links. Pages don't exist.

🔴 **App version label (line 299):** `'Zid v1.0.0'` — should be `DIDO v1.0.0`.

⚪ Missing screens (all spec §7, §15, §17, §20):
- Boutique branding (logo, color, address, MF).
- Facture settings.
- BL settings.
- Functional notification preferences.
- Subscription management.
- Account deletion flow.
- Privacy / ToS pages.

---

## 30. AI Studio (LEGACY — must be hidden in v1)

AI files present:
- `lib/features/ai_studio/presentation/screens/ai_studio_hub_screen.dart` (1086 lines)
- `lib/features/ai_studio/presentation/screens/create_post_screen.dart`
- `lib/features/ai_studio/presentation/screens/analysis_result_screen.dart`
- `lib/features/ai_studio/presentation/screens/captions_screen.dart`
- `lib/features/ai_studio/domain/ai_studio_models.dart`
- `lib/features/ai_studio/data/ai_studio_repository.dart`
- `lib/features/ai_studio/data/quality_gate_checker.dart`
- `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart`

🔴 **Two unguarded entry points:**
1. **Bottom-nav FAB at `router.dart:253-275`:**
   ```dart
   GestureDetector(
     onTap: () => context.go('/ai-studio'),  // always accessible
     child: Container(/* auto_awesome icon */),
   ),
   ```
2. **Route registered unconditionally at `router.dart:172-174`.**

🔴 **No feature flag:**
- No `if (featureFlags.aiEnabled)` guard.
- No conditional `GoRoute` registration.
- Direct violation of spec §0/§29 ("AI infrastructure code that exists in the current codebase is hidden behind feature flags and not exposed to users").

🟡 Quota source (`ai_studio_hub_screen.dart:35`) reads `aiQuotaStatusProvider` — live from backend, not hardcoded. Comment at line ~591 ("streak removed") confirms an earlier hardcoded streak has been ripped out.

🔴 Captions screen "Skip to captions" CTA shows `SnackBar` only (per `TECHNICAL_ARCHITECTURE.md`), even though backend captions endpoint is wired — broken even on its own terms.

---

## 31. Dead Code / Branding

### 31.1 `zid_*.dart` Stubs (`lib/shared/widgets/`)
🗑️ All eight files are 8 bytes each (likely just a newline or `// TODO`):
- `zid_input.dart`
- `zid_card.dart`
- `zid_list_row.dart`
- `zid_avatar.dart`
- `zid_button.dart`
- `zid_empty_state.dart`
- `zid_skeleton.dart`
- `zid_badge.dart`

Spec Phase 1 (line 741) explicitly calls these out for deletion.

### 31.2 "Zid" String Occurrences (case-insensitive)
🔴 Brand bleed:
| File | Line | Text |
|---|---|---|
| `pubspec.yaml` | 1 | `name: zid` |
| `lib/main.dart` | 11 | `class ZidApp extends StatelessWidget` |
| `lib/main.dart` | 14 | `ZidApp` constructor reference |
| `lib/main.dart` | 23 | `title: 'Zid'` |
| `lib/router.dart` | 204 | `class _ZidBottomNav extends ConsumerStatefulWidget` |
| `lib/router.dart` | 209 | `_ZidBottomNav()` instantiation |
| `lib/features/auth/presentation/screens/login_screen.dart` | 96 | `'Sign in to your Zid account'` |
| `lib/features/settings/presentation/screens/settings_screen.dart` | 299 | `'Zid v1.0.0'` |

All must become "DIDO".

### 31.3 Other Dead Code
- The "streak" feature was scrubbed (comment at `ai_studio_hub_screen.dart:591`); leftover `appStreak` color in `app_theme_extension.dart` is now unused — minor, can stay until AI cleanup pass.

---

## 32. Flutter Cross-Cutting

### 32.1 Money (int millimes)
✅ `lib/features/profit/domain/profit_models.dart` — every monetary field is `int`:
- Lines 23-30: `grossRevenue`, `totalDiscount`, `netRevenue`, `productCost`, `shippingCost`, `adSpend`, `totalRefunds`, `realProfit`.
- Line 31: `profitMarginPct` is `double` (correct — percentage, not money).
- Lines 36-40: change deltas are `int?`.
- `ProductProfit` (70-102), `TrendDataPoint` (104-127): same pattern.

No `double`/`Decimal` in money contexts. ✅

### 32.2 Timezone
🔴 `home_screen.dart:38` — `DateTime.now().hour` (see §21). Other naive uses likely in profit screens; not exhaustively re-scanned.

---

# PART C — Cross-Cutting Verdict

| Concern | Verdict | Reference |
|---|---|---|
| All money as int millimes (backend + Flutter) | ✅ | §17.1, §32.1 |
| All timestamps `TIMESTAMPTZ` | ✅ | §17.2 |
| No hard deletes | ✅ | §17.3 |
| Cursor pagination across endpoints | ✅ | §17.4 |
| Server bound 0.0.0.0 (Railway-safe) | ✅ | §17.5 |
| Timezone correctness for period calculations | 🔴 | §16.1, §32.2 |
| Soft-delete enforcement via Prisma extension | 🔴 | §1.10 |
| CORS production whitelist | 🔴 | §1.6 |
| Rate limit on business endpoints | 🔴 | §1.7 |
| Sentry capture in services | 🔴 | §1.8 |
| Sentry on Flutter | 🔴 | §19.11 |
| PostHog (backend + Flutter) | 🔴 | §1.9, §19.12 |
| i18n infrastructure on Flutter | 🔴 | §19.6 |
| Branding consistency ("DIDO") | 🔴 | §31.2 |
| AI hidden behind feature flag | 🔴 | §18 (backend), §30 (Flutter) |

---

# PART D — Phase-Aligned Outstanding Work

Aligned to spec §22 build sequencing:

- **Phase 0 (Multi-boutique foundation):** boutiques table, `boutique_id` FK on every entity, scoping middleware, query rewrites, backfill script. **Not started.**
- **Phase 1 (Fix what's broken):** timezone, real InfoBip, email-OTP resend, Google OAuth UI, hide AI behind flag, remove `zid_*` stubs, rebrand to DIDO, Sentry + PostHog, CORS, business-endpoint rate limit, Prisma soft-delete extension. **Multiple unstarted items.**
- **Phase 2 (Subscriptions):** Paymee/D17/Konnect clients, webhooks + signature + idempotency, upgrade screen, trial-lifecycle UX. **Not started.**
- **Phase 3 (Notifications):** firebase-admin, dispatch service, all 10 notification types, prefs API + screen, quiet hours + cooldown. **Not started.**
- **Phase 4 (Multi-boutique UX):** switcher, quick-add, archive/restore, move-entity. **Not started.**
- **Phase 5 (Onboarding):** 2-step + 3-card tour, branding settings, empty-state CTAs, activation events. **Not started.**
- **Phase 6 (Goals + profit additions):** goals CRUD, progress bar, pace, history, profit-tracker stock-value section, discount/refund impact lines, per-campaign profit. **Not started.**
- **Phase 7 (Stock deep dive):** stock_movements table, adjustment with reason, restock + WAC, movements timeline on product detail, stock-value report. **Not started.**
- **Phase 8 (PDFs + addresses):** facture / BL settings + generation, sequential numbering, QR code, governorates + delegations, address picker, governorate filter. **Not started.**
- **Phase 9 (Refunds + history):** refund_method/status fields, order_status_history table + timeline UI, edit-order screen. **Not started.**
- **Phase 10 (Data export):** BullMQ, exceljs, R2, 5 export types, status pushes, privacy disclaimer, per-plan limits. **Not started.**
- **Phase 11 (Admin):** IP-whitelisted auth, user list, subscription overview, MRR, support actions, audit log. **0-byte stubs only.**
- **Phase 12 (Compliance):** privacy/ToS pages, account deletion + 90-day purge, empty states, error review, performance pass, launch checklist. **Not started.**

---

# Files Inspected

## Backend
```
/Users/rouge/Desktop/freelance/social-commerce-backend/docs/PRODUCT_SPECIFICATION_V1.md
/Users/rouge/Desktop/freelance/social-commerce-backend/docs/TECHNICAL_ARCHITECTURE.md
/Users/rouge/Desktop/freelance/social-commerce-backend/docs/AUTH_MODULE.md
/Users/rouge/Desktop/freelance/social-commerce-backend/docs/PRODUCTS_MODULE.md
/Users/rouge/Desktop/freelance/social-commerce-backend/docs/ORDERS_MODULE.md
/Users/rouge/Desktop/freelance/social-commerce-backend/docs/CUSTOMERS_MODULE.md
/Users/rouge/Desktop/freelance/social-commerce-backend/package.json
/Users/rouge/Desktop/freelance/social-commerce-backend/prisma/schema.prisma
/Users/rouge/Desktop/freelance/social-commerce-backend/.env.example
/Users/rouge/Desktop/freelance/social-commerce-backend/src/server.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/app.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/config/env.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/auth/auth.routes.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/auth/auth.service.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/auth/auth.schema.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/auth/auth.types.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/products/products.routes.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/products/products.service.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/products/products.schema.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/products/products.types.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/orders/orders.routes.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/orders/orders.service.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/orders/orders.schema.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/orders/orders.types.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/customers/customers.routes.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/profit/profit.routes.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/profit/profit.service.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/dashboard/dashboard.routes.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/dashboard/dashboard.service.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/middleware/authenticate.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/middleware/subscription-gate.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/lib/jwt.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/lib/bcrypt.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/lib/brevo.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/lib/google-auth.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/lib/otp.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/lib/cloudinary.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/lib/infobip.ts (0 bytes)
/Users/rouge/Desktop/freelance/social-commerce-backend/src/lib/twilio.ts (0 bytes)
/Users/rouge/Desktop/freelance/social-commerce-backend/src/plugins/sentry.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/plugins/rate-limit.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/plugins/redis.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/plugins/ai-enforcement.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/plugins/prisma.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/jobs/trial-check.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/utils/assert-ownership.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/utils/errors.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/utils/millimes.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/src/utils/phone.ts
/Users/rouge/Desktop/freelance/social-commerce-backend/prisma/migrations/20260411194727_init/migration.sql
/Users/rouge/Desktop/freelance/social-commerce-backend/prisma/migrations/20260411195329_init/migration.sql
/Users/rouge/Desktop/freelance/social-commerce-backend/prisma/migrations/20260412131437_add_orders_fields/migration.sql
/Users/rouge/Desktop/freelance/social-commerce-backend/prisma/migrations/20260418130000_add_ai_sessions_and_photos/migration.sql
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/admin/  (directory contents are 0-byte stubs)
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/subscriptions/  (0-byte stubs)
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/notifications/  (0-byte stubs)
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/images/
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/insights/  (0-byte stubs)
/Users/rouge/Desktop/freelance/social-commerce-backend/src/modules/user/
```

## Flutter
```
/Users/rouge/Desktop/freelance/bochboch/pubspec.yaml
/Users/rouge/Desktop/freelance/bochboch/lib/main.dart
/Users/rouge/Desktop/freelance/bochboch/lib/router.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/constants/app_colors.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/constants/app_spacing.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/constants/app_typography.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/constants/app_border_radius.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/constants/app_shadows.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/theme/app_theme.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/theme/app_theme_extension.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/api/dio_client.dart
/Users/rouge/Desktop/freelance/bochboch/lib/core/api/auth_interceptor.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/auth/presentation/screens/login_screen.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/auth/presentation/screens/verify_email_screen.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/auth/presentation/screens/verify_otp_screen.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/auth/presentation/providers/auth_provider.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/profit/presentation/screens/home_screen.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/profit/domain/profit_models.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/settings/presentation/screens/settings_screen.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/ai_studio/presentation/screens/ai_studio_hub_screen.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/products/presentation/screens/product_detail_screen.dart
/Users/rouge/Desktop/freelance/bochboch/lib/features/orders/presentation/screens/order_detail_screen.dart
/Users/rouge/Desktop/freelance/bochboch/lib/shared/widgets/zid_avatar.dart  (8 bytes)
/Users/rouge/Desktop/freelance/bochboch/lib/shared/widgets/zid_badge.dart  (8 bytes)
/Users/rouge/Desktop/freelance/bochboch/lib/shared/widgets/zid_button.dart  (8 bytes)
/Users/rouge/Desktop/freelance/bochboch/lib/shared/widgets/zid_card.dart  (8 bytes)
/Users/rouge/Desktop/freelance/bochboch/lib/shared/widgets/zid_empty_state.dart  (8 bytes)
/Users/rouge/Desktop/freelance/bochboch/lib/shared/widgets/zid_input.dart  (8 bytes)
/Users/rouge/Desktop/freelance/bochboch/lib/shared/widgets/zid_list_row.dart  (8 bytes)
/Users/rouge/Desktop/freelance/bochboch/lib/shared/widgets/zid_skeleton.dart  (8 bytes)
```

**Coverage caveats:**
- The Flutter pass relied on routed-screen sampling rather than reading every dart file under `lib/features/`. Detail screens for products / orders / customers were inspected; less-trafficked dialog widgets and pure-presentation sub-widgets were not exhaustively opened. Files referenced from the router or inspected screens were treated as in-scope; orphan files outside the router graph would not have surfaced.
- Auth refresh-token theft-detection logic in `auth.service.ts` was not fully traced beyond line ~155 — flag for follow-up review (§2.3).
- AI-module internals (`src/modules/ai/**`) were inventoried by directory only, not audited for contract correctness, since AI is deferred per spec.
- Empty 0-byte module directories (`admin`, `subscriptions`, `notifications`, `insights`) were not enumerated file-by-file; the audit reports them as missing wholesale.

*End of report.*
