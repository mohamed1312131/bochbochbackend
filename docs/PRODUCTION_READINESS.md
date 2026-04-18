# Production Readiness Gaps

**Version:** 1.0  
**Last Updated:** April 12, 2026  
**Status:** Documented — Fix Before Public Launch  
**Beta Launch (50 users):** Safe to proceed  
**Public Launch:** Fix CRITICAL items first

---

## Module Status Summary

| Module | Beta Ready | Public Ready | Notes |
|---|---|---|---|
| Auth | ✅ | ✅ | InfoBip SMS placeholder only |
| Products | ✅ | ✅ | No critical gaps |
| Orders | ✅ | ✅ | Bon de livraison skipped (documented) |
| Customers | ✅ | ✅ | Fixed before shipping |
| Images | ✅ | ✅ | Only upload endpoint built |
| Profit | ⏳ not built | — | — |
| AI | ⏳ not built | — | — |
| Insights | ⏳ not built | — | — |
| Notifications | ⏳ not built | — | — |
| Subscriptions | ⏳ not built | — | — |
| Admin | ⏳ not built | — | — |
| User | ⏳ not built | — | — |

---

## CRITICAL — Fix Before Public Launch

These gaps represent real security or reliability risks at scale.

---

### 1. No Rate Limiting on Business Endpoints

**Problem:** Rate limiting exists on auth routes only. Business endpoints like `POST /orders`, `POST /ai/captions`, `POST /images/upload` have no per-user rate limiting. A single bad actor or runaway client can hammer the API.

**Fix:** Add per-user rate limiting on:
```
POST /orders              → max 60/hour per user
POST /images/upload       → max 50/hour per user
POST /ai/*                → max 100/hour per user (separate from subscription soft cap)
POST /customers/search    → max 120/hour per user
```

Use existing Redis (Upstash) for rate limit counters — same pattern as auth rate limiting already in place.

**Priority:** HIGH — required before public launch

---

### 2. Global Soft Delete Not Enforced

**Problem:** Prisma 5 deprecated `$use()` middleware. The global soft delete filter was never implemented as a Prisma Client Extension. Every query manually adds `deletedAt: null`. If any developer forgets it on a single query — deleted records leak to the client.

**Fix:** Implement Prisma Client Extension for soft delete:
```typescript
// src/plugins/prisma.ts
const prismaWithExtension = prisma.$extends({
  query: {
    $allModels: {
      async findMany({ args, query }) {
        args.where = { ...args.where, deletedAt: null }
        return query(args)
      },
      async findFirst({ args, query }) {
        args.where = { ...args.where, deletedAt: null }
        return query(args)
      },
    },
  },
})
```

Apply to all models with `deletedAt`: User, Product, ProductVariant, Order, Customer.

**Priority:** HIGH — silent data leak risk

---

### 3. CORS Not Configured for Production

**Problem:** Current config: `origin: env.NODE_ENV === 'development' ? true : false`. In production this blocks ALL origins including the mobile app. Flutter uses HTTP requests — CORS applies.

**Fix:** Add `ALLOWED_ORIGINS` env var and configure explicitly:
```typescript
await app.register(cors, {
  origin: env.NODE_ENV === 'development'
    ? true
    : env.ALLOWED_ORIGINS.split(','),
  credentials: true,
})
```

Add to Railway env vars before production deploy.

**Priority:** HIGH — app won't work in production without this

---

### 4. Health Check Does Not Check Dependencies

**Problem:** `/health` only confirms the server process is running. Railway uses this endpoint to determine if the service is healthy. If PostgreSQL or Redis goes down, Railway thinks the service is healthy and doesn't restart it.

**Fix:**
```typescript
app.get('/health', async (request, reply) => {
  const checks = {
    server: 'ok',
    database: 'unknown',
    redis: 'unknown',
  }

  try {
    await prisma.$queryRaw`SELECT 1`
    checks.database = 'ok'
  } catch {
    checks.database = 'error'
  }

  try {
    await redis.ping()
    checks.redis = 'ok'
  } catch {
    checks.redis = 'error'
  }

  const isHealthy = checks.database === 'ok' && checks.redis === 'ok'
  reply.status(isHealthy ? 200 : 503).send(checks)
})
```

**Priority:** HIGH — affects Railway auto-recovery

---

### 9. Timezone Offset in Profit/Dashboard Period Calculations

**Problem:** Period calculations (startOfDay, startOfMonth, startOfWeek) 
use JavaScript's local time which is UTC on Railway servers. Tunisia is 
UTC+1, so "start of April" computes as March 31 23:00 UTC instead of 
April 1 00:00 Tunis time. This causes:
- Period labels showing wrong dates
- Trend data points off by one day
- Dashboard "today" potentially including yesterday's late orders

**Fix:** Use a proper timezone library (date-fns-tz or luxon) to compute 
period boundaries in Africa/Tunis timezone explicitly. All period 
computations must pass timezone as a parameter.

**Priority:** MEDIUM — data is correct in aggregate, display is slightly off

## IMPORTANT — Fix Before Scale

These are not blocking for beta but will cause problems at 200+ users.

---

### 5. Request Log Sanitization

**Problem:** Fastify logs full request details including headers and body. Order details, customer phone numbers, and other PII appear in Railway logs. Anyone with Railway log access can see customer data.

**Fix:** Configure Fastify logger to redact sensitive fields:
```typescript
const app = Fastify({
  logger: {
    level: env.NODE_ENV === 'development' ? 'info' : 'warn',
    redact: [
      'req.headers.authorization',
      'req.body.password',
      'req.body.phone',
      'req.body.customer.phone',
    ],
  },
})
```

**Priority:** MEDIUM — PII in logs is a privacy issue

---

### 6. Weekly Summary Job Not Tested

**Problem:** `src/jobs/weekly-summary.ts` exists but was never tested. The weekly email is a core PRO feature — if the job is broken, PRO users don't receive their weekly insights.

**Fix:** Test the job manually by triggering it directly:
```typescript
// Temporary test route (remove after testing)
app.post('/admin/test/weekly-summary', async () => {
  await runWeeklySummary()
  return { ok: true }
})
```

Verify email is received, data is correct, then remove test route.

**Priority:** MEDIUM — PRO feature broken without this

---

### 7. No Database Backup Restore Procedure

**Problem:** Railway provides automatic daily backups but no restore procedure has been documented or tested. If data corruption occurs, recovery time is unknown.

**Fix:** Document and test:
1. How to access Railway backup snapshots
2. How to restore to a point in time
3. Estimated RTO (Recovery Time Objective)
4. Run a test restore on staging before launch

**Priority:** MEDIUM — business continuity risk

---

### 8. Sentry Not Verified with Real Errors

**Problem:** Sentry DSN is configured but never triggered with a real error. Unknown if errors are actually being captured and routed correctly.

**Fix:** Trigger a test error in staging:
```typescript
// Temporary
app.get('/test-sentry', async () => {
  throw new Error('Sentry test error — delete this route')
})
```

Verify it appears in Sentry dashboard, then delete the route.

**Priority:** MEDIUM — blind to production errors without this

---

## LOW — Nice to Have Before Launch

---

### 9. API Versioning Deprecation Headers

**Problem:** `/api/v1` exists but no mechanism to communicate deprecation when `/v2` is introduced. Mobile clients won't know their version is outdated.

**Fix:** Add `Deprecation` and `Sunset` response headers on v1 routes when v2 is introduced:
```typescript
reply.header('Deprecation', 'true')
reply.header('Sunset', 'Sat, 31 Dec 2026 23:59:59 GMT')
```

**Priority:** LOW — only needed when v2 is introduced

---

### 10. No Input Size Limits on Text Fields at DB Level

**Problem:** Zod validates max lengths but there's no DB-level constraint. If Zod is bypassed (direct DB access, future bug), oversized strings can enter the DB.

**Fix:** Add CHECK constraints on critical text columns via migration. Or accept Zod as the single validation layer — acceptable for MVP.

**Priority:** LOW — Zod covers this for normal API usage

---

## Deferred — Post-MVP

These were explicitly documented during module design as post-MVP items.

| Item | Module | Trigger |
|---|---|---|
| Bon de livraison / invoice PDF | Orders | Deep research + real examples |
| InfoBip SMS (replace Twilio placeholder) | Auth | Before SMS-dependent features |
| Phone number hashing | Customers/Orders | Privacy compliance requirement |
| Customer merge feature | Customers | Duplicate customer complaints |
| `is_test` flag for test orders | Orders | Team accounts feature |
| `is_hidden` flag for customers | Customers | User request |
| Redis caching on product/customer lists | Products/Customers | 200+ active users |
| pg_trgm trigram index for name search | Customers | 5000+ customers |
| Promotion engine (BOGO, % off) | Orders | Post-MVP feature request |
| AI video generation | AI | Post-MVP (expensive) |
| WhatsApp bot integration | Orders | Post-MVP |
| Payment gateway (Paymee/D17/Konnect) | Subscriptions | Before charging users |
| Admin dashboard | Admin | Before team growth |
| Push notifications | Notifications | After FCM setup |

---

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.0 | 2026-04-12 | Initial — captured after auth/products/orders/customers complete |

---

*Fix CRITICAL items before public launch.*  
*Fix IMPORTANT items before 200+ users.*  
*Deferred items have explicit triggers — do not build until trigger is reached.*
