# Concurrency & Idempotency Audit — social-commerce-backend

**Scope:** orders, returns, products, subscriptions/payments, goals, customers, ai, stock (confirm), boutiques.
**Method:** read-then-write race detection, idempotency coverage, optimistic-concurrency guards, counter races, multi-row transaction coverage.

Severity legend: 🔴 data corruption / lost update / double side-effect • 🟡 rare race or low blast radius • 🟢 already safe.

---

## Module: orders/returns/

### 🔴 R1. Return approval — orderItem.returnedQuantity double-increment
**File:** `src/modules/orders/returns/returns.service.ts:122–236`

```ts
const returnRecord = await this.prisma.return.findFirst({ where: { id: returnId, orderId } })
if (returnRecord.status !== 'PENDING') {              // read OUTSIDE tx
  throw new BadRequestError(...)
}
if (input.status === 'APPROVED') {
  await this.prisma.$transaction(async tx => {
    /* stock-movement guard exists, prevents on_hand double-restore */
    await tx.orderItem.update({
      where: { id: returnRecord.orderItemId },
      data: { returnedQuantity: { increment: returnRecord.quantityReturned } },  // ← always runs
    })
    await tx.return.update({
      where: { id: returnId },
      data: { status: 'APPROVED', approvedAt: new Date() },
    })
  })
}
```

**Race:** Admin double-taps "Approve" (or two staff approve on different devices). Both pass the `status !== 'PENDING'` check (read is outside the transaction). The stock-movement uniqueness guard at line 165 correctly skips a second `RETURN` movement, BUT `orderItem.returnedQuantity` is `increment`'ed unconditionally on every pass, and `return.status` is set to APPROVED twice. Net result: the OrderItem records `returnedQuantity = 2 × quantityReturned`, which then poisons future returns ("availableToReturn" math at returns.service.ts:48), `total_revenue` net-of-returns reports, and customer return-rate analytics.

**Fix:** Move the PENDING check into the transaction with an atomic guard:
```ts
const updated = await tx.return.updateMany({
  where: { id: returnId, status: 'PENDING' },
  data: { status: 'APPROVED', approvedAt: new Date() },
})
if (updated.count === 0) throw new ConflictError('Return already processed')
```
Then run the orderItem increment + stock-movement work only on success of that updateMany. Same pattern already used for orders.updateStatus.

---

### 🔴 R2. Return creation — no idempotency, double-tap risk on auto-cancel
**File:** `src/modules/orders/returns/returns.service.ts:27–120`

```ts
const returnRecord = await this.prisma.return.create({ data: {...} })
if (order.status === 'SHIPPED') {
  await this.orders.updateStatus(orderId, userId, boutiqueId, 'CANCELLED')
}
```

**Race:** Customer-service rep double-taps "Create return" on a 3G connection. Both requests pass validation (order.status reads outside tx). Both `prisma.return.create` succeed (no unique key on `(orderId, orderItemId, ...)` — two return rows). The first auto-cancel succeeds, the second's `updateStatus(..., 'CANCELLED')` either no-ops (already CANCELLED, returns silently per the `if (currentStatus === newStatus) return` branch) OR throws ConflictError if it loses the race during the SHIPPED→CANCELLED window. After this, `orderItem.returnedQuantity` will eventually be wrong because the validation `quantityReturned > availableToReturn` was checked against a pre-create snapshot.

**Fix:** Either (a) require an `Idempotency-Key` header and dedupe on `Return.idempotencyKey` (add column), or (b) check a unique-constraint on `(orderId, idempotencyKey)`. At minimum, run the validation + create inside `$transaction` and re-check `orderItem.quantity - orderItem.returnedQuantity` with `FOR UPDATE` semantics (use `updateMany WHERE returnedQuantity + qty <= quantity`).

---

### 🟡 R3. Return rejection — same outside-tx PENDING read
**File:** `src/modules/orders/returns/returns.service.ts:237–243`

```ts
} else {
  await this.prisma.return.update({
    where: { id: returnId },
    data: { status: 'REJECTED' },
  })
}
```

**Race:** Two REJECT calls both pass the `returnRecord.status !== 'PENDING'` check; second silently overwrites status (idempotent in this direction), but a concurrent APPROVED + REJECTED race could land either status — order non-deterministic. Lower severity because no stock side effect on REJECT.

**Fix:** Wrap in `updateMany({ where: { id, status: 'PENDING' } })` and 409 on count=0.

---

## Module: orders/

### 🟢 O1. Order create — atomic stock decrement, movement-idempotency, transaction-scoped
Confirmed safe (lines 360–597). Atomic 4-column `WHERE on_hand_quantity − committed_quantity >= ${qty}`, stock movement dedup on `(referenceType=ORDER, referenceId)` re-entry guard (line 336), customer upsert by phone inside `$transaction`. Reference pattern.

### 🟢 O2. Order status transition — optimistic concurrency on status
Confirmed safe (lines 873, 979, 1000): every UPDATE includes `WHERE status = ${currentStatus}` and throws ConflictError on `result.length === 0`. Cancel/deliver branches are inside `$transaction` and stock-movement idempotency guards exist. Reference pattern.

### 🟡 O3. Order create — no Idempotency-Key on POST `/orders`
**File:** `src/modules/orders/orders.routes.ts:55–67`, service line 216–611

The order itself can be duplicated on a double-tap because:
- Stock-movement idempotency check uses `referenceId = newOrder.id` — but `newOrder.id` is freshly generated each call, so two distinct orders for the same SKU/customer can both be created and both fully decrement stock. `order_sequence` advances both.
- The "first_order_created" PostHog event uses a non-transactional `count + 1` check (line 602) — irrelevant for data, but it does a redundant COUNT every order.

**Race:** Seller taps "Confirmer" twice on 3G. Two orders created; stock decremented twice; customer wonders why their flash-sale item shows out of stock when only one order shipped. The atomic stock guard prevents oversell, but they DO get two real orders.

**Fix:** Accept `Idempotency-Key` header on POST `/orders`, dedupe via a unique constraint on `(boutiqueId, idempotencyKey)` and return the prior order on collision. The stock module already has the pattern (stock.routes.ts:83–87, 106–110).

### 🟡 O4. Campaign update/delete — non-atomic ownership read then write
**File:** `src/modules/orders/campaigns/campaigns.service.ts:30–48, 50–71`

Read-then-write outside transaction. Low impact since campaigns are user-scoped and `update` lacks status semantics, but a concurrent delete + update will let one operation touch a row that the other thought existed. Fix by using `updateMany({ where: { id, userId, boutiqueId } })`.

---

## Module: products/

### 🔴 P1. Product limit check (counter race) — TRIAL/STANDARD users can blow past the cap
**File:** `src/modules/products/products.service.ts:204–220`

```ts
const limit = PRODUCT_LIMITS[tier]
if (limit !== Infinity) {
  const count = await this.prisma.product.count({...})  // read
  if (count >= limit) throw new BadRequestError(...)
}
// ... no transaction wraps below
const product = await this.prisma.product.create({...})
```

**Race:** TRIAL user (limit=10) at count=9 sends two POST /products simultaneously. Both read count=9, both pass `count >= 10` check, both create. User now has 11 products despite tier cap. Same applies to STANDARD if it has any limit. This is the exact pattern the audit brief named. Note this also impacts revenue (sellers bypassing the upgrade gate).

**Fix:** Move the count + create into `$transaction` and use a SQL-level enforcement, e.g.:
```sql
INSERT INTO products (...)
SELECT ... WHERE (SELECT COUNT(*) FROM products WHERE user_id=$1 AND boutique_id=$2 AND deleted_at IS NULL) < $limit
RETURNING id;
```
Or maintain `productCount` on `subscription` row and increment with `WHERE productCount < limit` guard. A simple `SELECT … FOR UPDATE` on the boutique row (advisory lock) would also serialize creates per boutique.

### 🟡 P2. Product update — no optimistic concurrency
**File:** `src/modules/products/products.service.ts:283–348`

Read on `findFirst`, then `update` without `WHERE updatedAt = ...`. Two admin sessions editing the same product → last-write-wins. Recommended: use `updateMany({ where: { id, updatedAt: clientUpdatedAt } })` and 409 on count=0, mirroring `quickStockUpdate` pattern (lines 412–416 already do this for variant stock — solid reference).

Also note 305–319: when the product has 1 variant, `lowStockThreshold` and `backorderEnabled` are written to the variant in a SEPARATE non-transactional update before the product update. Partial failure leaves variant stale relative to product. Wrap in `$transaction`.

### 🟡 P3. Variant stock quick-update — solid OCC
**File:** `src/modules/products/products.service.ts:379–428`. 🟢 Optimistic concurrency on `variant.updatedAt` is correctly enforced before the update. (Note: an interleaved restock that bumps `updatedAt` between read and check will safely 409 the user.) Confirmed green.

### 🟡 P4. Product attachImage — count race
**File:** `src/modules/products/products.service.ts:432–485`

```ts
if (product._count.images >= MAX_IMAGES_PER_PRODUCT) throw ...
// ... non-transactional
this.prisma.productImage.create({...})
```

Two parallel image uploads at images=9 both pass the cap check (max=10), both create. Result: 11 images. Same `count + 1` race pattern. Lower severity than P1 (no money), but the schema cap is meant to bound page load.

**Fix:** Move count + create into transaction with a `WHERE (SELECT COUNT...) < 10` guard, OR maintain a `imageCount` field on Product with a CHECK constraint.

### 🟡 P5. Variant create — promotion update + create not in single SQL
**File:** `src/modules/products/variants.service.ts:59–170`

The `attributeDefinition.upsert` loop runs OUTSIDE the variant-creation `$transaction` (lines 91–110). Concurrent variant creates can both upsert the same definition (race resolved by the unique index on `(boutiqueId, category, name)` — Prisma upsert handles P2002), so this is correct. The `isFirstPromotion` flag is computed from a stale read (variants count snapshot from line 64); two parallel "first promotion" creates could both think they are first → double SKU regeneration. Net effect is a wrong default-variant SKU; not a corruption, but observable. 🟡

### 🟡 P6. Variant update — no OCC
**File:** `src/modules/products/variants.service.ts:174–214`. Read-then-write on findFirst → update. No `updatedAt` guard. Last-write-wins for cost/sell/imageId. Same fix as P2.

### 🟡 P7. Variant delete — last-variant guard race
**File:** `src/modules/products/variants.service.ts:218–250`

```ts
if (product.variants.length <= 1) throw BadRequestError('Cannot delete the only variant')
await this.prisma.productVariant.update({ where: { id: variantId }, data: { deletedAt, isActive: false } })
```

Two concurrent deletes on a 2-variant product: both read count=2, both pass guard, both soft-delete → product has 0 active variants. Subsequent orders that reference this product will fail.

**Fix:** Inside `$transaction`, compute remaining-active count atomically:
```sql
UPDATE product_variants SET deleted_at=NOW()
WHERE id=$1 AND (SELECT COUNT(*) FROM product_variants
  WHERE product_id=$2 AND deleted_at IS NULL AND is_active=true) > 1
```

---

## Module: subscriptions/ + payments/

### 🟢 S1. Paymee webhook — `FOR UPDATE` lock + status guard + dedup table
Confirmed safe (`payments.service.ts:27–153`). The `paymentWebhookEvent` insert + `SELECT … FOR UPDATE` on payments table + `payment.status !== 'PENDING'` guard + signature dedup form a clean pattern. 🟢 Reference example.

### 🟡 S2. createCheckout — no idempotency on POST checkout
**File:** `src/modules/subscriptions/subscriptions.service.ts:108–172`

```ts
const payment = await prisma.payment.create({ data: {...} })
result = await createPaymeePayment({...})    // outbound HTTP, can timeout
await prisma.payment.update({ where: { id: payment.id }, data: { providerToken: result.token } })
```

**Race:** User taps "Subscribe" twice. Two PENDING payment rows are created with two different Paymee tokens; both webhooks may arrive and the user's subscription period is renewed once (the FOR UPDATE handles the second), but the user is potentially charged twice. Even if Paymee dedupes, you have orphan PENDING rows.

Also notable: line 162's `payment.update({ providerToken })` is done OUTSIDE a transaction with the Paymee call. If the upstream returns successfully but the DB update is interrupted, the webhook arrives with a `providerToken` we can't look up → orphan webhook (the code at line 58 does Sentry log; non-fatal but lossy).

**Fix:** Accept `Idempotency-Key` header and dedupe — return the existing PENDING payment + Paymee URL when seen. Wrap providerToken update in retry/transaction.

---

## Module: goals/

### 🔴 G1. Active-goal uniqueness — race lets two ACTIVE goals coexist
**File:** `src/modules/goals/goals.service.ts:155–198`

```ts
const existing = await prisma.goal.findFirst({ where: { boutiqueId, status: 'ACTIVE' } })
if (existing) throw new ConflictError('ACTIVE_GOAL_EXISTS')
// ... no transaction
const goal = await prisma.goal.create({ data: { ..., status: 'ACTIVE' } })
```

**Race:** Seller double-taps "Define goal." Both read existing=null. Both `goal.create` succeed. Boutique now has two ACTIVE goals. `getActiveGoal` (line 142) returns whichever createdAt-desc wins, but tracking + completion logic gets confused (computeProgress runs against either; emails may target one and UI another).

**Fix:** Add a partial unique index on `goals (boutique_id) WHERE status='ACTIVE'` (Postgres supports this) and let P2002 surface the conflict, OR run the find + create inside a `$transaction` with a `SERIALIZABLE` advisory lock keyed by boutiqueId. Schema-level partial unique is the cleanest.

### 🟡 G2. answerSelfReport — read-then-write outside tx
**File:** `src/modules/goals/goals.service.ts:260–297`

```ts
const goal = await client.goal.findFirst({ where })
if (goal.selfReportAchieved !== null) throw ConflictError('Goal already answered')
// no tx
await prisma.goal.update({ where: { id: goalId }, data: {...} })
```

**Race:** User clicks "Yes" then "No" capability-URL links rapidly (or refreshes the email). Both pass null check; second overwrites first's `selfReportAchieved`. Since this is a capability URL, no auth, the impact is the goal state being whichever click wins.

**Fix:** `prisma.goal.updateMany({ where: { id, selfReportAchieved: null, status: { in: ['ACTIVE','EXPIRED'] } }, data: {...} })` and treat count=0 as "already answered."

### 🟡 G3. skipGoal — same pattern, lower impact
**File:** `goals.service.ts:200–211`. Read then update without `WHERE status='ACTIVE'`. Two skip presses both write the SKIPPED status; idempotent in practice but trip an audit log. Use updateMany with status guard.

---

## Module: customers/

### 🟡 C1. Customer update — no OCC
**File:** `src/modules/customers/customers.service.ts:352–392`. Read then update without `updatedAt` guard. Last-write-wins for `notes`, `defaultDiscountAmount`, `defaultDiscountExpiresAt`. The discount is money-adjacent: admin sets 5000 millimes expiring tomorrow, support agent simultaneously sets 10000 millimes expiring next month — outcome non-deterministic. Worth tightening.

**Fix:** Use `updateMany({ where: { id, updatedAt: clientUpdatedAt } })` and 409 on count=0.

### 🟢 C2. Customer-during-order create — already safe
The `customer.findFirst → update or create` block in orders.service.ts:277–304 runs inside `$transaction`. Phone is normalized + boutique-scoped. Concurrent creates of the same phone could P2002 (assuming unique constraint on `(boutiqueId, phone, deletedAt IS NULL)`); if the unique index is missing, two customers can coexist. **Verify schema** has `@@unique([boutiqueId, phone])` (partial-unique on `deletedAt IS NULL` ideally).

---

## Module: ai/

### 🔴 A1. Quota check + increment — TOCTOU lets users exceed monthly cap
**File:** `src/modules/ai/quota/quota.service.ts:66–96 (check)` + `106–121 (increment)`

```ts
async check() { const used = await redis.get(key); allowed = used < limit; ... }
// ...later, after AI call...
async increment() { redis.multi().incr(key).expire(...) }
```

Caller flow at AI service (analyze/captions/enhance): `check() → call OpenAI → increment()`. **Race:** STANDARD tier (analyze=2). User on slow link clicks "Analyze" 3 times in 200ms. All three `check()` calls see used=0, all three pass to OpenAI, all three increment afterwards → used=3 with limit=2. User got an extra AI call paid for by Anthropic budget. Costs translate directly to gross margin.

**Fix:** Use atomic `INCR` followed by check-and-decrement-on-overage, OR Lua script:
```lua
local v = redis.call('INCR', KEYS[1])
if v == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
if v > tonumber(ARGV[1]) then redis.call('DECR', KEYS[1]); return 0 end
return v
```
This is exactly the standard rate-limiter pattern. Currently the service is fail-open and racy; given that PREMIUM is 1000/mo and STANDARD is 2/mo, the financial leak is small but real and trivially exploitable.

### 🟡 A2. createSession — read existing then update or create, no tx
**File:** `src/modules/ai/ai.service.ts:88–115`. Two concurrent createSession calls when no session exists → both create. Q3 invariant ("max 1 ACTIVE session per user") violated. No money impact, but the next ListActiveSessions returns 2 entries.

**Fix:** Add a partial unique index on `(userId, boutiqueId) WHERE status='ACTIVE'`, or wrap find+create in `$transaction` with advisory lock keyed by userId.

### 🟡 A3. abandonSession — read then write outside tx
Lines 151–183. Same pattern as G2/R3. Use `updateMany WHERE status='ACTIVE'` with 409 on count=0.

---

## Module: stock/

### 🟢 ST1. Restock + Adjust — atomic UPDATE + idempotency
Confirmed safe (`stock.service.ts:112–177`, `181–247`). Idempotency key check + `$transaction` wrapping the conditional UPDATE and stockMovement.create. Header → body shim in routes (stock.routes.ts:83–87). Reference pattern. 🟢

### 🟡 ST2. Restock WAC computed from stale read
**File:** `src/modules/stock/stock.service.ts:118–175`

```ts
const variant = await this.prisma.productVariant.findFirst({...})
const stockBefore = variant.onHandQuantity                      // stale read
const stockAfter = stockBefore + input.quantity                 // stale-derived
const newWac = computeWac(stockBefore, variant.currentAvgCostMillimes ?? 0, ...)
await $transaction([
  $executeRaw`UPDATE … SET on_hand = on_hand + ${qty}, current_avg_cost = ${newWac}`,  // qty is atomic, but newWac is stale
  stockMovement.create({ stockBefore, stockAfter, ... }),
])
```

**Race:** Two restocks of the same SKU at different unit costs arrive together. Both read existing on_hand=100, WAC=2000. Both compute newWac independently; the LAST commit's WAC overwrites the first. The on_hand `+=` is atomic (correct count), but `current_avg_cost_millimes` reflects only one of the two restocks. Stock-movement rows logged with overlapping `stockBefore`/`stockAfter` ranges (one row claims 100→200, another claims 100→200 instead of 200→300).

**Fix:** Move WAC math into SQL with `RETURNING`, e.g.
```sql
UPDATE product_variants
SET on_hand_quantity = on_hand_quantity + $qty,
    current_avg_cost_millimes =
      ((on_hand_quantity * current_avg_cost_millimes) + ($qty * $unitCost))
      / NULLIF((on_hand_quantity + $qty), 0),
    updated_at = NOW()
WHERE id = $variantId AND boutique_id = $boutiqueId
RETURNING on_hand_quantity, current_avg_cost_millimes
```
Then derive `stockBefore = returned − qty` for the audit row. The idempotency key prevents most double-restock damage in practice (same key collapses), but distinct-key concurrent restocks still race the WAC.

### 🟡 ST3. Adjust — same stale-read on legacyAfter / stockBefore
Lines 211–215. `legacyAfter = variant.stockQuantity + delta` uses a stale `stockQuantity`. If a sale lands between the read and the UPDATE, `legacyAfter` will be wrong (overwrites real value). Fix: compute legacyAfter inside SQL via `stock_quantity + ${delta}`. Lower-priority (legacy column being phased out per comments).

### 🟢 ST4. Bundle setComponents — atomic deleteMany + createMany inside $transaction
Lines 67–98 — confirmed safe. Concurrent setComponents calls will serialize correctly via P2002 on `(bundleId, componentId)` unique (assuming the schema has it). Verify the unique index exists.

### 🟡 ST5. Category create — slug uniqueness race
**File:** `src/modules/stock/categories.service.ts:33–52`. Read existing-by-slug, then create. Two concurrent creates of "T-Shirts" both pass the `existing` null check, both create rows with same slug. Need a DB unique on `(boutiqueId, slug, deletedAt IS NULL)`.

### 🟡 ST6. Category update — slug-conflict race
Lines 54–91. Same read-then-write pattern; rely on unique index for safety.

---

## Module: boutiques/

### 🟡 B1. updateLogo — Cloudinary upload between read and write
**File:** `src/modules/boutiques/boutiques.service.ts:131–191`

```ts
const existing = await this.prisma.boutique.findFirst({ ... })
if (existing.logoCloudinaryPublicId) await cloudinary.uploader.destroy(...)  // network
const uploadResult = await new Promise(...)                                  // network
await this.prisma.boutique.update({ where: { id: boutiqueId }, data: {...} })
```

**Race:** Two simultaneous logo uploads. Both read same existing publicId. Both DESTROY it (second is no-op). Both upload, both DB-update; the loser's Cloudinary asset is orphaned (the row points to one, not the other). Not data corruption, just Cloudinary waste. Comment at line 156 already accepts this ("acceptable waste"). 🟡

### 🟡 B2. update (branding) — no OCC
Line 88–129. Same `findFirst → update` pattern, last-write-wins for brand fields. Low impact.

---

## Summary Table

| ID | Module | Severity | Issue |
|----|--------|----------|-------|
| R1 | returns | 🔴 | orderItem.returnedQuantity double-increment on concurrent approve |
| R2 | returns | 🔴 | No idempotency on POST returns; double rows + auto-cancel race |
| P1 | products | 🔴 | Tier limit `count + 1` race lets users exceed product cap |
| G1 | goals | 🔴 | Active-goal uniqueness violated; two ACTIVE goals coexist |
| A1 | ai/quota | 🔴 | check+increment TOCTOU lets users exceed monthly AI cap |
| O3 | orders | 🟡 | No Idempotency-Key on POST /orders; double-tap → 2 orders |
| P2/P6 | products/variants | 🟡 | No OCC on update; last-write-wins |
| P4 | products | 🟡 | Image cap `count + 1` race |
| P5 | variants | 🟡 | Promotion-flag stale read; SKU regenerates twice |
| P7 | variants | 🟡 | Last-active-variant delete race → 0 active variants |
| S2 | subscriptions | 🟡 | No idempotency on createCheckout; double charge possible |
| G2 | goals | 🟡 | answerSelfReport read-then-write outside tx |
| C1 | customers | 🟡 | No OCC on update; discount last-write-wins |
| A2 | ai | 🟡 | createSession concurrent → two ACTIVE sessions |
| ST2 | stock | 🟡 | Restock WAC computed from stale read |
| ST3 | stock | 🟡 | Adjust legacyAfter computed from stale read |
| ST5/6 | stock/categories | 🟡 | Slug uniqueness depends on missing partial unique index |
| B1 | boutiques | 🟡 | Logo upload races leave orphan Cloudinary asset |
| O1/O2 | orders | 🟢 | Reference: atomic stock + status OCC + tx wrap |
| ST1 | stock | 🟢 | Reference: idempotent restock/adjust |
| S1 | payments | 🟢 | Reference: FOR UPDATE + status guard webhook |
| C2 | customers | 🟢 | Order-create customer upsert is in tx (verify unique index) |
| P3 | products | 🟢 | quickStockUpdate uses OCC on variant.updatedAt |

## Cross-cutting recommendations

1. **Adopt `updateMany WHERE …` as the standard pattern.** For every "read-then-decide-then-write" outside a tx, replace with `updateMany({ where: { …guard }, data })` and a `count === 0 ⇒ 409 ConflictError`. Already used well in orders.updateStatus — promote to a project convention.
2. **Add partial unique indexes** for "at most one X per scope" invariants:
   - `goals (boutiqueId) WHERE status='ACTIVE'`
   - `ai_sessions (userId, boutiqueId) WHERE status='ACTIVE'`
   - `customers (boutiqueId, phone) WHERE deletedAt IS NULL`
   - `categories (boutiqueId, slug) WHERE deletedAt IS NULL`
3. **Idempotency-Key contract** — extend the stock-module pattern (header → body shim, dedup row) to: POST /orders, POST /orders/:id/returns, PATCH /orders/:id/returns/:rid (approval), POST /subscriptions/checkout. Each should accept `Idempotency-Key` header, dedupe via a unique constraint, and return the prior result on collision.
4. **Atomic counters via SQL** — for tier limits, image caps, and AI quota: prefer DB-level guards (`INSERT … WHERE (SELECT COUNT…) < limit`) or Redis Lua, never `read → check → write`.
5. **WAC and audit-row computation in SQL `RETURNING`** — eliminate stale-read derivation for `stockBefore`/`stockAfter`/`current_avg_cost_millimes`.
