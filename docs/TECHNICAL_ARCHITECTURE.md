# Social Commerce AI App — Technical Architecture

**App Name:** DIDO  
**Version:** 2.1 (status update April 24, 2026)  
**Status:** Production-Grade  
**Priority Order:** UX → Performance → Quality → Security

---

## Current Implementation Status

> Last audited: April 24, 2026. Source: full codebase scan.  
> Statuses: ✅ COMPLETE | 🟡 PARTIAL | 🔴 BROKEN | ⚪ NOT BUILT

### Backend Modules

| Module | Status | Notes |
|---|---|---|
| Auth | ✅ COMPLETE | Google OAuth backend ready; InfoBip/Twilio are 0-byte placeholders — phone OTP logs to console only |
| Products | ✅ COMPLETE | All 12 endpoints wired including variants, images, SKU |
| Orders | ✅ COMPLETE | 11 endpoints — orders + returns + campaigns |
| Customers | ✅ COMPLETE | 5 endpoints including search |
| Images | ✅ COMPLETE | Upload to Cloudinary; resize/bg-removal endpoints not built |
| Dashboard | ✅ COMPLETE | 1 endpoint, production-ready |
| Profit | ✅ COMPLETE | 4 endpoints (summary, by-product, trend, best-day) |
| AI Sessions | ✅ COMPLETE | Session CRUD + photo upload with SHA-256 dedup |
| AI Analyze | ✅ COMPLETE | Real Gemini 2.5 Flash; mock is default — set `AI_TEXT_PROVIDER=gemini` for prod |
| AI Captions | 🟡 PARTIAL | Code complete, mock smoke ✅, live Gemini smoke ⏳ blocked by transient Google outage at commit time — needs one re-run |
| AI Enhance | 🔴 BROKEN | No endpoint; Photoroom/Fal providers throw `not yet implemented` at boot if configured |
| AI WhatsApp Helper | ⚪ NOT BUILT | — |
| AI Ad Creative | ⚪ NOT BUILT | — |
| Insights / Weekly Email | ⚪ NOT BUILT | `weekly-summary.ts` is 0 bytes |
| Notifications | ⚪ NOT BUILT | FCM tokens stored in DB; `firebase-admin` never imported; no dispatch logic |
| Subscriptions | ⚪ NOT BUILT | Schema models exist (Payment, Subscription, PaymentWebhookEvent); no client code, no routes |
| Payments | ⚪ NOT BUILT | Paymee/D17/Konnect — schema only |
| Admin | ⚪ NOT BUILT | Folder exists, files are 0 bytes |
| User Profile | ⚪ NOT BUILT | Endpoints declared in API structure; no handler |
| Cron: Trial Check | ✅ COMPLETE | Runs 09:00 Africa/Tunis — warn → soft-lock → suspend → flag → soft-delete. Notification dispatch is `console.log` TODO ×4 |
| Cron: Weekly Summary | ⚪ NOT BUILT | 0-byte file |

### Flutter Modules

| Module | Status | Notes |
|---|---|---|
| Foundation | ✅ COMPLETE | Theme, Dio client, GoRouter, design system constants |
| Shared Widgets | 🟡 PARTIAL | 8 `zid_*.dart` files exist but are empty stubs — no runtime impact currently |
| Auth | 🟡 PARTIAL | Login/register/OTP/forgot/reset all work; Google OAuth has no UI; resend OTP is TODO; `verify_otp_screen.dart` does not call backend |
| Home Dashboard | ✅ COMPLETE | Today tab + Insights tab with real API calls |
| Products | ✅ COMPLETE | List, add, detail, edit, delete, stock PATCH — all wired |
| Orders | 🟡 PARTIAL | List, add, detail, status transitions wired; no edit-order screen |
| Customers | ✅ COMPLETE | List + detail wired |
| Profit Tracker | ✅ COMPLETE | All 4 profit API endpoints consumed |
| AI Studio Hub | 🟡 PARTIAL | Screen exists; streak/quota/goal are hardcoded (mocked) |
| AI Studio: Quality Gate | ✅ COMPLETE | On-device Dart — blur detection, resolution check, file size check |
| AI Studio: Analyze | ✅ COMPLETE | Upload → analyze → result display wired end to end |
| AI Studio: Captions UI | 🔴 BROKEN | "Skip to captions" button shows SnackBar only; backend endpoint ready |
| AI Studio: Enhance UI | ⚪ NOT BUILT | "Enhance photo" button shows SnackBar only; backend also not built |
| AI Studio: WhatsApp Helper | ⚪ NOT BUILT | — |
| AI Studio: Ad Creative | ⚪ NOT BUILT | — |
| Settings | 🟡 PARTIAL | Theme toggle + logout work; low-stock / weekly-email switches are no-op |
| Subscription Screen | ⚪ NOT BUILT | — |
| Push Notifications | ⚪ NOT BUILT | No FCM SDK integrated on Flutter side |

### External Integrations

| Integration | Status | Notes |
|---|---|---|
| Cloudinary | ✅ WIRED | Working; throws at boot if env missing |
| Gemini | ✅ WIRED | Working when `AI_TEXT_PROVIDER=gemini`; default is mock |
| Claude | 🔴 NOT WIRED | Factory throws `not yet implemented` |
| Brevo | 🟡 PARTIAL | Wired; falls back to `console.log` if `BREVO_API_KEY` missing |
| InfoBip | ⚪ NOT BUILT | File is 0 bytes |
| Twilio | ⚪ NOT BUILT | File is 0 bytes; phone OTP logs to console |
| Paymee / D17 / Konnect | ⚪ NOT BUILT | Schema models only; no client code, no routes |
| Sentry | 🟡 PARTIAL | Initialized if `SENTRY_DSN` set; services use `console.error` not `captureException` |
| FCM / Firebase | 🔴 NOT WIRED | Tokens stored in DB; `firebase-admin` never imported anywhere |
| PostHog | ⚪ NOT BUILT | Not integrated on backend or Flutter |

### Known Production Gaps (from PRODUCTION_READINESS.md)

| Gap | Priority | Status |
|---|---|---|
| No rate limiting on business endpoints | HIGH | Not fixed |
| Global soft-delete not enforced via Prisma extension | HIGH | Not fixed |
| CORS blocks all origins in production | HIGH | Not fixed |
| Health check doesn't verify DB/Redis | HIGH | Not fixed |
| Timezone offset in period calculations | MEDIUM | Documented, not fixed |
| Request log sanitization (PII in logs) | MEDIUM | Not fixed |
| Weekly summary cron untested | MEDIUM | File is 0 bytes |
| Sentry not verified with real errors | MEDIUM | Not fixed |
| `_test-enforcement` stub endpoints still live in routes | LOW | Not removed |

---

## Tech Stack

```
Runtime:         Node.js 20 LTS + TypeScript (strict mode)
Framework:       Fastify
ORM:             Prisma + PgBouncer (connection pooling)
Database:        PostgreSQL 15+
Cache:           Redis (Upstash — serverless)
Auth:            JWT HS256 + Google OAuth 2.0 + Firebase FCM
AI Text:         Gemini 2.5 Flash (primary) / Claude fallback (not yet wired)
AI Image:        Photoroom (not yet wired) / Fal.ai (not yet wired)
Storage:         Cloudinary (images only)
Analytics:       PostHog (not yet integrated)
Email:           Brevo (Sendinblue)
Push:            Firebase Cloud Messaging (tokens stored; dispatch not built)
SMS/OTP:         InfoBip (primary, 0 bytes) + Twilio (fallback, 0 bytes)
Payments:        Paymee + D17 + Konnect (schema only)
Monitoring:      Sentry (partial)
Hosting:         Railway
CI/CD:           GitHub Actions
Flutter:         3.41.2 / Dart 3.11.0
State Mgmt:      Riverpod
Routing:         GoRouter
HTTP Client:     Dio + PersistCookieJar + dio_cookie_manager
Local DB:        Drift
Image CDN:       cached_network_image
Auth Storage:    FlutterSecureStorage (Keychain/Keystore)
```

### Why This Stack

| Decision | Reason |
|---|---|
| Fastify over Express | 3× faster, built-in schema validation, TypeScript first |
| Prisma | Type-safe queries, clean migrations, PgBouncer compatible |
| HS256 over RS256 | Monolith — no need for asymmetric tokens |
| pdf-lib over Puppeteer | ~5MB memory vs ~400MB — Railway safe |
| PostHog over custom analytics | Zero infrastructure, behavioral funnels out of the box |
| InfoBip over Twilio | Better delivery rates for Tunisian numbers |
| Upstash Redis | Serverless — no Redis instance to manage |
| Amounts in millimes (INTEGER) | No floating point errors on financial data |
| Gemini 2.5 Flash | Free tier for development; ~$0.002/analysis at scale |
| FlutterSecureStorage for refresh tokens | Correct mobile-native pattern (Keychain/Keystore); httpOnly cookies are not appropriate for mobile |

---

## System Overview

```
┌─────────────────────────────────────────────────────────────┐
│                        FLUTTER APP                          │
│           (iOS + Android, mobile-first)                     │
└──────────────────────────┬──────────────────────────────────┘
                           │ HTTPS + JWT Bearer
                           ▼
┌─────────────────────────────────────────────────────────────┐
│                    FASTIFY API SERVER                        │
│                   /api/v1/* endpoints                        │
│                                                             │
│  ✅ Auth    ✅ Products  ✅ Orders   ✅ Customers            │
│  ✅ Profit  ✅ Dashboard ✅ AI/Analyze ✅ AI/Captions        │
│  ⚪ Admin   ⚪ Insights  ⚪ Notifs   ⚪ Subscriptions        │
└──────┬────────────┬────────────┬────────────┬──────────────┘
       │            │            │            │
       ▼            ▼            ▼            ▼
  PostgreSQL      Redis       Cloudinary   Gemini API
  (PgBouncer)  (Upstash)    (images)     (AI text)
```

### Request Lifecycle

```
Client Request
  → TLS termination (Railway)
  → Rate limiter (per IP — auth routes only currently)
  → JWT verification middleware
  → Subscription gate middleware (accountStatus check)
  → Route handler
  → Prisma query (via PgBouncer)
  → Response
```

---

## Authentication

### Auth Methods

```
1. Email + Password     → bcrypt (cost 12) + email OTP verification  ✅ WORKING
2. Google OAuth 2.0     → server-side idToken verification            ✅ Backend ready / ⚪ No Flutter UI
3. Phone OTP            → InfoBip SMS (0 bytes) / Twilio (0 bytes)    ⚪ Logs to console only
4. Biometrics           → Flutter-side only (local_auth)              ⚪ Not integrated
```

### Token Strategy

```
Access Token:
  Algorithm:    HS256
  Expiry:       15 minutes
  Stored:       Flutter memory only
  Payload:      { userId, tier, status, iat, exp }

Refresh Token:
  Algorithm:    HS256
  Expiry:       30 days ABSOLUTE
  Stored:       FlutterSecureStorage (Keychain/Keystore) — mobile-native pattern
  Rotation:     Every use → new token, same family_id
  Lookup:       tokenId:tokenRaw format → O(1) lookup

Refresh Token Family Tracking:
  Token used    → mark used_at, issue new token same family
  Token reused  → revoke ENTIRE family (theft detected)
  Logout        → revoke current token
  Password reset → revoke ALL user tokens
```

### Trial → Grace → Lock Flow

```
Day 0:    Register → TRIAL, accountStatus: ACTIVE (30 days)
Day 27:   Warn — [TODO: notification not built]
Day 30:   accountStatus: SOFT_LOCKED, grace 5 days
Day 35:   accountStatus: SUSPENDED
Day 90:   Flag for deletion
Day 120:  Soft delete (deletedAt set)

Cron: 09:00 Africa/Tunis daily ✅ RUNNING
Notifications on transitions: ⚪ console.log only
```

---

## Products

All per TECHNICAL_ARCHITECTURE v2.0. ✅ Fully implemented.

Key decisions:
- EAV schema for attributes (not JSONB) — queryable, typed
- SKU auto-generated server-side: `{CATEGORY}-{ATTRS}-{SEQUENCE}`
- Soft delete via `deletedAt` on all entities
- All amounts in millimes (INTEGER)
- Multiple images per product via `product_images` table

---

## Orders

✅ Fully implemented. Key decisions:
- No PENDING status — manual orders auto-confirmed
- No RETURNED status — handled by `returns` table only
- `variant_attributes` stored as JSONB snapshot on `order_items` (historical, immutable)
- `ad_campaigns` table for ad spend (not per-order field)
- Invoice PDF generation: pdf-lib (async, push notification when ready)

---

## Customers

✅ Fully implemented. Key decisions:
- Stats always computed from orders (never stored columns — avoids stale data)
- Deduplication: phone number primary, name fallback with user confirmation
- Segments computed relative to seller's own averages (not hardcoded thresholds)
- Segments recomputed on write (not batch)

---

## AI Content Studio

### Provider Abstraction

```typescript
// Selection via env var — swap with zero code change
AI_TEXT_PROVIDER=gemini   // ✅ wired
AI_TEXT_PROVIDER=claude   // 🔴 throws not yet implemented
AI_TEXT_PROVIDER=mock     // default (dev safety)

AI_IMAGE_PROVIDER=photoroom  // 🔴 throws not yet implemented
AI_IMAGE_PROVIDER=fal        // 🔴 throws not yet implemented
AI_IMAGE_PROVIDER=mock       // default
```

### Session Lifecycle

```
POST /ai/sessions           → create session (IN_PROGRESS)
POST /ai/sessions/:id/photos → upload photo (Cloudinary + SHA-256 dedup)
POST /ai/sessions/:id/analyze → Gemini vision analysis (✅ real)
POST /ai/sessions/:id/captions → 5 caption variations (✅ backend done)
PATCH /ai/sessions/:id/abandon → mark ABANDONED

Enhance endpoint: ⚪ NOT BUILT
```

### Quota System (Redis)

```
Keys: ai:quota:{feature}:{userId}:{YYYY-MM}
TTL:  end of Africa/Tunis calendar month

Tiers (monthly):
  Feature       | TRIAL | FREE | PRO soft | PRO hard
  Analyze       |  15   |   2  |   500    |  1,000
  Enhance       |  10   |   0  |   300    |    600
  Captions      |  15   |   3  |   500    |  1,000

Circuit breaker: Redis key ai:breaker:gemini:state (TTL 60s)
Cost ceiling: ai:cost:daily:{YYYY-MM-DD} (global, $10/day default)
```

### AI Module Files (as of Step 8)

```
src/modules/ai/
├── ai.routes.ts                    ✅
├── ai.schema.ts                    ✅
├── ai.service.ts                   ✅
├── ai.types.ts                     ✅
├── providers/
│   ├── types.ts                    ✅
│   ├── factory.ts                  ✅
│   ├── text/mock.provider.ts       ✅
│   ├── text/gemini.provider.ts     ✅
│   ├── text/claude.provider.ts     🔴 throws
│   ├── image/mock.provider.ts      ✅
│   ├── image/photoroom.provider.ts 🔴 throws
│   └── scene/mock.provider.ts      ✅
├── quota/quota.service.ts          ✅
├── cost/cost-tracker.service.ts    ✅
├── breaker/circuit-breaker.service.ts ✅
├── photos/ai-photos.service.ts     ✅
├── analyze/analyze.service.ts      ✅
├── analyze/analyze.schema.ts       ✅
├── captions/captions.service.ts    ✅
└── captions/captions.schema.ts     ✅

_test-enforcement routes: ⚠️ still live — must remove before production
```

---

## Profit Tracker

✅ Fully implemented. No stored aggregates — all computed live from orders + returns + ad_campaigns via raw SQL. Correct approach — avoids stale data.

Known issue: Period calculations use UTC (server local time). Tunisia is UTC+1. "Start of today" on Railway = 23:00 previous day Tunisia time. Fix with `date-fns-tz` before public launch.

---

## Smart Insights / Weekly Email

⚪ NOT BUILT. `src/jobs/weekly-summary.ts` is 0 bytes.

Architecture (designed, not built):
- Phase 1: Compute (Sunday 23:00) — aggregate + Gemini recommendations → `weekly_summaries` table
- Phase 2: Send (Monday 09:00) — Brevo email per PRO user
- Why split: AI failure Sunday can be fixed before Monday send

---

## Notifications

⚪ NOT BUILT beyond token storage.

```
FCM tokens:  Stored in device_tokens table ✅
firebase-admin: ⚪ Never imported
Push dispatch: ⚪ Not built
Notification preferences: Schema exists ✅ / No API ⚪
Cooldown table: Schema exists ✅ / No logic ⚪
```

Notification type config (designed, not implemented):
- LOW_STOCK, ORDER_CONFIRMED, INVOICE_READY, PAYMENT_FAILED, TRIAL_ENDING, WEEKLY_SUMMARY, AI_TIP, RESTOCK_REMINDER
- Per-type: bypassQuietHours, cooldownMinutes, channels, proOnly

---

## Subscription & Payments

⚪ NOT BUILT.

```
Schema:  Subscription, Payment, PaymentWebhookEvent — ✅ in Prisma
Client:  ⚪ No Paymee/D17/Konnect integration code
Routes:  ⚪ No /subscription or /webhooks/* handlers
Flutter: ⚪ No upgrade screen
```

Architecture (designed, not built):
- Webhook signature verification before processing
- Idempotency via `provider_event_id` UNIQUE constraint
- Amounts in millimes

---

## Admin Dashboard

⚪ NOT BUILT. Routes and service files are 0 bytes.

Architecture (designed):
- Separate auth endpoint + IP whitelist
- admin JWT with IP embedded (validated per request)
- Behavioral analytics via PostHog (not integrated)
- Business metrics from existing tables (no separate analytics table)

---

## Database Indexes

✅ Applied. Full index strategy per v2.0 architecture — partial indexes on soft-deleted tables, compound indexes on hot query paths.

---

## API Structure

Base: `http://localhost:3000/api/v1` (dev) / `https://api.dido.tn/api/v1` (prod)

### Wired and Working

```
POST   /auth/register
POST   /auth/login
POST   /auth/login/google
POST   /auth/refresh
POST   /auth/logout
POST   /auth/verify-email
POST   /auth/verify-phone
POST   /auth/forgot-password
POST   /auth/reset-password

GET    /products          POST   /products
GET    /products/:id      PUT    /products/:id      DELETE /products/:id
PATCH  /products/:id/stock
POST   /products/:id/images
DELETE /products/:id/images/:imageId
GET    /products/:id/variants
POST   /products/:id/variants
PUT    /products/:id/variants/:variantId
DELETE /products/:id/variants/:variantId

GET    /orders            POST   /orders
GET    /orders/:id        PATCH  /orders/:id/status  DELETE /orders/:id
POST   /orders/:id/returns
GET    /orders/:id/returns
PATCH  /orders/:id/returns/:returnId

GET    /campaigns         POST   /campaigns
PUT    /campaigns/:id     DELETE /campaigns/:id

GET    /customers         POST   /customers/search
GET    /customers/:id     PUT    /customers/:id

GET    /dashboard

GET    /profit/summary    GET    /profit/by-product
GET    /profit/trend      GET    /profit/best-day

POST   /images/upload

GET    /ai/ping
POST   /ai/sessions       GET    /ai/sessions        GET    /ai/sessions/:id
PATCH  /ai/sessions/:id/abandon
POST   /ai/sessions/:sessionId/photos
POST   /ai/sessions/:sessionId/analyze
POST   /ai/sessions/:sessionId/captions
```

### Declared But Not Built

```
GET/PUT  /user/profile
GET/PUT  /notifications/preferences
POST/DELETE /notifications/token
GET      /subscription
POST     /subscription/upgrade
POST     /webhooks/paymee|d17|konnect
POST     /admin/auth/login
GET      /admin/users
GET      /admin/analytics/*
```

---

## Security Checklist

```
AUTH
  ✅ bcrypt cost 12
  ✅ OTP stored hashed
  ✅ Google idToken verified server-side
  ✅ HS256 JWT
  ✅ Refresh token family tracking (theft detection)
  ✅ Absolute token expiry
  ✅ FlutterSecureStorage for refresh tokens (mobile-native)
  ✅ Rate limiting on auth routes
  ⚪ Admin separate auth + IP whitelist (not built)

PAYMENTS
  ⚪ Webhook signature verification (not built)
  ⚪ Webhook idempotency (schema ready, no code)

DATA
  ✅ Soft delete (deletedAt) on all entities
  ✅ Prisma parameterized queries
  ✅ HTTPS enforced (Railway)
  ✅ Env vars for all secrets
  ✅ Cloudinary signed uploads
  🔴 Prisma soft-delete extension not implemented ($use deprecated in Prisma 5)

API
  ✅ URL versioning (/v1/)
  ✅ Input validation (Fastify schema + Zod)
  ✅ Rate limiting on auth routes
  ⚪ Rate limiting on business endpoints (not done)
  ⚪ CORS not configured for production (blocks all origins)
```

---

## Infrastructure

```
Railway:          Fastify API server + PostgreSQL 15 + PgBouncer
Upstash Redis:    Quota counters, rate limits, circuit breaker, cost tracking
Cloudinary:       Image storage + transformations
Gemini:           AI text (Vertex / AI Studio)
Brevo:            Transactional email (partial)
Sentry:           Error tracking (partial — no captureException in services)
```

---

## Architecture Decisions Log

| Decision | Wrong | Correct | Status |
|---|---|---|---|
| Product attributes | JSONB | EAV typed schema | ✅ Implemented |
| JWT algorithm | RS256 | HS256 (monolith) | ✅ Implemented |
| Connection pooling | None | PgBouncer | ✅ Implemented |
| Customer segments | Weekly batch | Recompute on write | ✅ Implemented |
| Invoice generation | Puppeteer | pdf-lib | ⚪ Not built yet |
| Analytics storage | PostgreSQL | PostHog + computed queries | ⚪ Not integrated |
| Admin auth | Single boolean | Separate secret + IP whitelist | ⚪ Not built |
| FCM token mgmt | Register once | Upsert on every app launch | ✅ Implemented |
| Trial end | Hard lock | Grace period → soft lock | ✅ Implemented |
| Product images | TEXT[] column | Dedicated table | ✅ Implemented |
| Soft delete | is_active only | deletedAt TIMESTAMP | ✅ Implemented |
| Soft delete enforcement | $use middleware | Prisma Client Extension | 🔴 Not done (Prisma 5 broke $use) |
| Amounts storage | DECIMAL | INTEGER millimes | ✅ Implemented |
| API versioning | Not defined | URL versioning /v1/ | ✅ Implemented |
| AI provider | Hardcoded | Abstraction layer | ✅ Implemented |
| Refresh token storage | httpOnly cookie | FlutterSecureStorage | ✅ Implemented (mobile-native correct) |

---

*This document is the technical source of truth.*
*Update when architecture decisions change.*
*Implementation status section updated: April 24, 2026.*