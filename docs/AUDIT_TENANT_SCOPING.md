# Tenant Scoping Audit — `social-commerce-backend`

**Date:** 2026-05-08
**Scope:** every `*.service.ts` and `*.routes.ts` under `src/modules/` except `auth/`, `subscriptions/`, `payments/`.
**Schema reference:** `prisma/schema.prisma`. Tenant-scoped tables (carry `boutique_id`):
`products`, `product_variants`, `attribute_definitions`, `orders`, `customers`, `ad_campaigns`, `ai_generations`, `ai_sessions`, `processed_images`, `weekly_summaries`, `notifications`, `notification_cooldowns`, `brand_voice_profiles`, `stock_alert_settings`, `goals`, `categories`, `boutique_stock_settings`, `stock_movements`.

Non-scoped (cascade through a tenant-scoped parent — must verify parent ownership first):
`product_images` (productId), `variant_attribute_values` (variantId), `order_items` (orderId), `returns` (orderId), `invoices` (orderId), `bundle_components` (bundleId/componentId), `ai_session_photos` (sessionId).

## Defense-in-depth context (important)

`src/lib/prisma-tenant-guard.ts` is a Prisma client extension installed in
`src/plugins/prisma.ts`. For every model in `TENANT_SCOPED_MODELS`:

- `findFirst`, `findFirstOrThrow`, `findMany`, `count`, `aggregate`, `groupBy`, `updateMany`, `deleteMany` — **throw** if `where` does not include `boutiqueId` (top-level or inside `AND`).
- `create`, `createMany`, `upsert` (create branch) — **throw** if `data` does not include `boutiqueId` (or `boutique: { connect: { id } }`).
- `findUnique`, `findUniqueOrThrow`, `update`, `delete`, `upsert` (update branch) — **allowed** without `boutiqueId` because `where` is a unique constraint (typically `{ id }`). Convention is to pre-verify ownership with a `findFirst({ where: { id, boutiqueId } })` before calling these.

`prismaUnsafe` (re-exported as `prismaRaw`) bypasses this guard.

This audit therefore focuses on:
- Raw SQL via `$queryRaw` / `$executeRaw` (guard does not see these).
- `findUnique` / `update` / `delete` calls and whether they sit downstream of an ownership pre-check.
- Use of `prismaUnsafe` / `prismaRaw`.
- `data` shape on `create` / `upsert` — does `boutiqueId` come from `request.boutiqueId` (correct) or the request body (DANGEROUS)?

---

## products/

All callers thread `request.boutiqueId` through the service layer. Every
`findFirst`/`findMany`/`update`/`delete`/`count`/`create` against `Product`,
`ProductVariant`, `AttributeDefinition` carries `boutiqueId` either directly
(reads) or via the canonical pre-check pattern (single-row writes).

### `src/modules/products/products.service.ts`
- 🟢 `list` (94–137), `getById` (175–199), `update` (283–348), `delete` (352–375), `quickStockUpdate` (379–428), `attachImage` (432–485), `removeImage` (487–507), `create` (204–279) — all carry `boutiqueId` in `where` or via parent ownership pre-check.
- 🟢 `productImage.create / .updateMany / .delete` (456–505): `product_images` is not tenant-scoped; parent product ownership pre-verified with `boutiqueId`.

### `src/modules/products/variants.service.ts`
- 🟢 `list` (33–55), `create` (59–170), `update` (174–214), `delete` (218–250) — pre-verify Product ownership with `boutiqueId`, then queries on `productVariant` and `attributeDefinition` carry `boutiqueId`. `variantAttributeValues` cascades via variant → safe.

### `src/modules/products/sku/sku.service.ts`
- 🟢 `generateSku` issues `SELECT nextval('sku_sequence')` — global PostgreSQL sequence, no per-tenant data.

---

## orders/

### `src/modules/orders/orders.service.ts`
- 🟢 `list` (112–178), `getById` (182–212), `updateStatus` (615–1018) — every Prisma read on `Order`, `ProductVariant`, `Product`, `BundleComponent`, `StockMovement` carries `boutiqueId`.
- 🟢 Raw SQL UPDATEs on `product_variants` (lines 415–425, 510–517, 527–537, 742–750, 786–793, 832–841, 937–944, 963–970) — every `WHERE` includes `AND boutique_id = ${boutiqueId}::uuid`.
- 🟢 Raw SQL UPDATE on `orders` (875–882, 979–987, 1000–1008) — `WHERE id = … AND user_id = … AND boutique_id = …`.
- 🟢 `create` (216–611) — `tx.product.findMany`, `tx.productVariant.findMany`, `tx.customer.findFirst/.create`, `tx.order.create`, `tx.bundleComponent.findMany`, `tx.stockMovement.create/.findFirst`, `tx.orderItem.create` all carry `boutiqueId` either directly or through parent (orderItem → order, which was just created with `boutiqueId`). The `boutiqueId` written is `request.boutiqueId`, not body input.
- 🟢 `tx.$queryRaw\`SELECT nextval('order_sequence')\`` (307–309) — global sequence, no leak.

### `src/modules/orders/returns/returns.service.ts`
- 🟢 `list`, `create`, `updateStatus`: every entry pre-verifies the parent `Order` with `findFirst({ where: { id: orderId, boutiqueId, deletedAt: null } })` and only then queries `Return` / `OrderItem` rows that cascade through that order.
- 🟢 `prisma.return.findMany / .findFirst / .create / .update` (21–24, 95–106, 136–138, 232–246) — `Return` is not in `TENANT_SCOPED_MODELS`; parent order ownership is established first.
- 🟢 Raw UPDATE on `product_variants` (185–195) carries `AND boutique_id = ${boutiqueId}::uuid`.

### `src/modules/orders/campaigns/campaigns.service.ts`
- 🟢 `list`, `create`, `update`, `delete` — all use `boutiqueId` in `where`. `delete` (51–71) pre-checks ownership via `findFirst({ where: { id, boutiqueId } })`, then `prisma.adCampaign.delete({ where: { id } })` (allowed by guard for single-row-by-id).
- 🟢 `prisma.order.count({ where: { adCampaignId, boutiqueId, deletedAt: null } })` (59–61) carries `boutiqueId`.

---

## customers/

### `src/modules/customers/customers.service.ts`
- 🟢 `list` (46–149) — `where` carries `userId` + `boutiqueId`. The stats raw query at 91–112 properly filters with `o.boutique_id = ${boutiqueId}::uuid` plus `o.customer_id = ANY(...)` over a list pre-filtered by tenant.
- 🟢 `search` (154–203) — both raw queries on `customers` carry `WHERE user_id = … AND boutique_id = …`.
- 🟢 `getById` (207–348) — Prisma `findFirst` carries both. All four raw queries on `orders` / `order_items` carry `o.user_id = … AND o.boutique_id = …`.
- 🟢 `update` (352–392), `getOrders` (396–465) — both carry `userId` + `boutiqueId` in `where`.

---

## dashboard/

### `src/modules/dashboard/dashboard.service.ts`
- 🟢 `getDashboard` delegates to `ProfitService.getSummary` (boutique-scoped) and `getLowStockProducts` (raw SQL with `p.user_id = ${userId}::uuid AND p.boutique_id = ${boutiqueId}::uuid`).

---

## stock/

### `src/modules/stock/stock.service.ts`
- 🟢 `getStockState`, `restock`, `adjust`, `getMovements` — every Prisma query and every raw `UPDATE product_variants` carries `boutiqueId` (lines 42–58, 118–134, 147–155, 187–243, 256–278).
- 🟢 Reports — `getStockValue`, `getLowStock`, `getDeadStock`, `getShrinkage`, `getOffSaleOutflow`, `getBestSellers`, `getSlowMovers`, `getLowStockMovements` — all raw SQL `WHERE` clauses include `boutique_id = ${boutiqueId}::uuid` on the primary table; joined tables (`stock_alert_settings`, `stock_movements`, `order_items`) inherit scope via the join predicate.
- 🟢 `getStockSettings`, `updateStockSettings` — Prisma `findFirst` + `update` against `boutique_stock_settings` keyed by `boutiqueId`.
- 🟡 `getLowStockMovements` (724–768) — outer `findMany` filters by `boutiqueId`, then raw post-filter at 749–764 uses `pv.id IN (…)` over the variant ids returned. `pv.boutique_id = ${boutiqueId}::uuid` is in the inner WHERE so cross-tenant variants cannot enter the allowlist. Safe, but moderately fragile if the outer query is ever loosened.

### `src/modules/stock/categories.service.ts`
- 🟢 `list`, `create`, `update`, `delete` — `Category` queries all carry `boutiqueId`. Conflict checks include `boutiqueId`.

### `src/modules/stock/bundle.service.ts`
- 🟢 `getComponents` (8–38) — pre-verifies parent product with `boutiqueId`, then queries `bundleComponent` (not tenant-scoped) by `bundleId`.
- 🟢 `setComponents` (40–99) — pre-verifies parent product, validates all candidate `componentId` variants belong to the same `boutiqueId`, plus refuses self-bundling. `bundleComponent.deleteMany / createMany` keyed by `bundleId` is safe because parent and components were both tenant-checked.

### `src/modules/stock/stock.routes.ts`
- 🟢 Routes that take `:boutiqueId` in the URL run `ensureBoutiqueMatch` (39–53), which 403s if `params.boutiqueId !== request.boutiqueId`. Routes that don't take `:boutiqueId` use `request.boutiqueId` directly.

---

## ai/

The AI module is in v2-pending state per code comments, but the wiring is fully tenant-scoped today.

### `src/modules/ai/ai.service.ts`
- 🟢 `createSession` (72–116) — Product ownership check uses `userId` + `boutiqueId`; `aiSession.findFirst` filters on `userId`, `boutiqueId`, `status`. Create writes `boutiqueId` from the route argument (not the body).
- 🟢 `getSession`, `listActiveSessions`, `abandonSession` (121–183) — every `findFirst` / `findMany` carries `userId` + `boutiqueId`.
- 🟡 `touchSession` (192–208) — `prisma.aiSession.findUnique({ where: { id: sessionId }, select: { status: true } })`. `findUnique` bypasses the tenant guard. The function only reads/updates `lastActivityAt` and `status`. It is called from route handlers AFTER `getSession`/equivalent has verified ownership for the same `sessionId` (e.g. `ai.routes.ts` 271 after `aiPhotoService.upload` already verified, and 231 inside captions after a verified session). No tenant data is leaked because nothing is returned to the client and the only mutation is a timestamp on a session whose ownership was just verified. Fragile to future refactors that call `touchSession` without a prior ownership check — flag for awareness.

### `src/modules/ai/ai.routes.ts`
- 🟢 `GET /sessions/:id/state` (92–133) — verifies session ownership via `aiService.getSession(...)`, then issues `prisma.aiSessionPhoto.findMany({ where: { sessionId } })`. `ai_session_photos` is not tenant-scoped; ownership of the parent session was just verified, so this is safe.
- 🟡 `GET /quota-status` (141–169) — `prisma.user.findUnique({ where: { id: request.userId } })`. `User` is not tenant-scoped (it sits above the boutique). This is a per-user lookup keyed by the authenticated user id — not a leak. Inline TODO already flags that this bypasses the soft-delete extension.

### `src/modules/ai/photos/ai-photos.service.ts`
- 🟢 `upload` (65–171) — pre-verifies the session via `findFirst({ where: { id: sessionId, userId, boutiqueId } })`. Subsequent `aiSessionPhoto.findFirst` includes `session: { userId, boutiqueId }` (122) for belt-and-suspenders. `aiSessionPhoto.create` (156) only references `sessionId` (not tenant-scoped, parent verified).

### `src/modules/ai/analyze/analyze.service.ts`
- 🟢 `analyze` (49–208) — session pre-check carries `userId` + `boutiqueId`; the inner `tx.aiGeneration.create` writes `userId` + `boutiqueId`; `tx.aiSessionPhoto.updateMany` is keyed by `sessionId` (parent verified); `tx.aiSession.update` by id (ownership verified upstream).
- 🟢 `findLatestAnalysisForSession` (222–255) — `aiGeneration.findFirst` carries `boutiqueId`. The follow-up `prisma.aiSessionPhoto.count({ where: { sessionId, analyzeGenerationId } })` is parent-scoped to a session that was just tenant-checked by callers (analyze service or `/sessions/:id/state` route).

### `src/modules/ai/captions/captions.service.ts`
- 🟢 `generate` (74–267) — session pre-check uses `userId` + `boutiqueId`. `aiGeneration.findFirst` for the analyze record (97–101) includes `boutiqueId`. `tx.aiGeneration.create` writes both. `tx.aiSession.update` is keyed by id after ownership verification.

### `src/modules/ai/quota/quota.service.ts`, `cost-tracker.service.ts`, `breaker/circuit-breaker.service.ts`
- 🟢 Redis-only; no Prisma queries. Keys are user/global/provider scoped; not a tenant concern.

---

## profit/

### `src/modules/profit/profit.service.ts`
- 🟢 Every raw SQL query (`getSummary`, `getByProduct`, `getTrend`, `getBestDay`) carries `o.user_id = ${userId}::uuid AND o.boutique_id = ${boutiqueId}::uuid` on `orders`, plus `c.user_id` + `c.boutique_id` on `ad_campaigns` and equivalent on `returns` joined through orders. No raw query is missing tenant scope.

---

## goals/

### `src/modules/goals/goals.service.ts`
- 🟢 `getActiveGoal`, `createGoal`, `skipGoal`, `getGoalHistory` — every Prisma query includes `boutiqueId`. `computeProgress` raw SQL (REVENUE/PROFIT/ORDERS/NEW_CUSTOMERS branches at 31–88) all include `boutique_id = ${boutiqueId}::uuid` on the primary table; join-through-orders for refunds at 60–63 is correctly anchored.
- 🟡 `answerSelfReport(goalId, achieved, boutiqueId?)` (260–297) — when called with `boutiqueId` (the authenticated POST route, `goals.routes.ts` 91–104), the lookup uses the tenant-guarded `prisma` client and includes `boutiqueId`. When called without (`/goals/:goalId/self-report/yes` and `/no`, `goals.routes.ts` 110–146), it intentionally falls back to `prismaUnsafe` and looks up purely by `goalId`. The unauthenticated branches are documented as a capability-URL pattern: "possession of the goal id is the capability." A user who guesses or steals another tenant's goal UUID can answer their goal yes/no via the email-link path. The follow-up `prisma.goal.update({ where: { id: goalId }, data: ... })` (288–297) uses the guarded client; `update` by `id` is allowed by the guard. **Severity:** depends on threat model — UUIDs are 122-bit random, so practical guessability is zero. Calling this out explicitly so the design intent is reviewed if the email-link surface changes (e.g., shorter tokens).

### `src/modules/goals/goals.routes.ts`
- 🟢 Authenticated branch (29–105) passes `request.boutiqueId` into every service call.
- 🟡 Unauthenticated capability links (109–147) by design — see `answerSelfReport` finding above.

---

## boutiques/

### `src/modules/boutiques/boutiques.service.ts`
- 🟢 `listForUser` (57–63) — `Boutique` is not tenant-scoped (it IS the tenant). Filters by `userId` + `archivedAt is null` + `deletedAt is null`. Correct.
- 🟢 `getById` (65–72) — `findFirst({ where: { id, userId, ... } })`. Correctly bound to the authenticated user.
- 🟢 `getCurrent`, `update`, `updateLogo` (74–192) — all read first with `findFirst({ where: { id: boutiqueId, userId, deletedAt: null } })`, then `update({ where: { id: boutiqueId } })`. Single-row update by id, ownership pre-verified.

### `src/modules/boutiques/boutiques.routes.ts`
- 🟢 Routes thread `request.userId` (and `request.boutiqueId` for `/current` endpoints) into the service.

---

## user/

### `src/modules/user/user.service.ts`
- 🟢 `getMe(userId)` — `prisma.user.findUniqueOrThrow({ where: { id: userId, deletedAt: null } })`. `User` is not tenant-scoped; lookup is keyed by the authenticated user id.

---

## images/

### `src/modules/images/images.service.ts`
- 🟢 `upload` (14–110) — `processedImage.create` writes both `user.connect.id` and `boutique.connect.id` from the `userId` and `boutiqueId` parameters threaded from `request`. The tenant-guard accepts `boutique.connect.id` as the boutiqueId source. `boutiqueId` is never sourced from the request body.

---

## notifications/, insights/, admin/

- 🟢 `notifications.service.ts`, `notifications.routes.ts`, `insights.service.ts`, `insights.routes.ts`, `admin.service.ts`, `admin.routes.ts` — all empty (zero bytes). No code path, no findings.

---

## dashboard/, profit/ (routes)

- 🟢 Both register `authenticate` and pass `request.userId` + `request.boutiqueId` into the services. No additional Prisma calls in the route layer.

---

## Summary

**No 🔴 findings.** The combination of (a) the `tenantGuardExtension` Prisma client extension and (b) consistent `request.boutiqueId` threading from `authenticate` middleware → routes → services produces a defense-in-depth posture. Every Prisma read against a tenant-scoped model in the audited modules carries `boutiqueId`, and every tenant-scoped raw SQL query carries `boutique_id = ${boutiqueId}::uuid` in its `WHERE`.

Three 🟡 items worth tracking, none of which leak data today:

1. **`AiService.touchSession` (`ai/ai.service.ts:192–208`)** uses `findUnique` and `update` keyed only by `sessionId`, relying on every caller having pre-verified ownership. Today every caller does. A future refactor that calls `touchSession` from a path that has not run `getSession` first would silently bypass tenant scope on the `lastActivityAt` write. Consider taking `boutiqueId` and asserting it via a `findFirst`.
2. **`answerSelfReport` capability-URL path (`goals/goals.service.ts:260–297`)** intentionally bypasses the tenant guard via `prismaUnsafe` for unauthenticated email links. Possession of the UUID is the capability. Practically secure against guessing; flagged so the design choice is reconsidered if the link surface ever changes (shorter tokens, log exposure, etc.).
3. **`StockService.getLowStockMovements` (`stock/stock.service.ts:724–768`)** uses a two-step pattern: outer Prisma `findMany` scoped by `boutiqueId`, then a raw SQL post-filter `IN (...)` over the returned variant ids. The raw filter does include `pv.boutique_id = ${boutiqueId}::uuid` so cross-tenant data cannot enter, but the construction is fragile to refactors.

No tenant scope changes required at this time.
