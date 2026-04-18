# Orders Module — Technical Architecture

**Version:** 1.0  
**Status:** Agreed, Ready to Build  
**Last Updated:** April 12, 2026  
**Parent Document:** TECHNICAL_ARCHITECTURE.md  
**Priority Order:** UX → Performance → Quality → Security

---

## Table of Contents

1. [Design Decisions](#1-design-decisions)
2. [Data Model Changes](#2-data-model-changes)
3. [Tunisia Governorates](#3-tunisia-governorates)
4. [Order Status Flow](#4-order-status-flow)
5. [Profit Calculation](#5-profit-calculation)
6. [Customer Deduplication](#6-customer-deduplication)
7. [API Surface](#7-api-surface)
8. [Endpoint Contracts](#8-endpoint-contracts)
9. [Service Layer Rules](#9-service-layer-rules)
10. [Performance Strategy](#10-performance-strategy)
11. [Security Rules](#11-security-rules)
12. [Error Contracts](#12-error-contracts)
13. [File Structure](#13-file-structure)
14. [Required Migrations](#14-required-migrations)
15. [Known Limitations](#15-known-limitations)

---

## 1. Design Decisions

All decisions below were explicitly agreed. Do not revisit without a documented reason.

### 1.1 Order Status Flow

```
PENDING → CONFIRMED → SHIPPED → DELIVERED
PENDING → CANCELLED
CONFIRMED → CANCELLED
SHIPPED → CANCELLED (rare, before pickup confirmed)
DELIVERED → (terminal, no status change)
CANCELLED → (terminal, no status change)
```

Default status on creation: `PENDING`. Seller calls customer to confirm before changing to `CONFIRMED`.

### 1.2 Stock Decrement Timing

```
PENDING created   → stock DECREMENTED immediately (prevents overselling)
CANCELLED         → stock RESTORED (all items, minus already returned quantity)
All other transitions → no stock change
```

Stock decrement is ATOMIC inside the transaction using:
```sql
UPDATE product_variants
SET stock_quantity = stock_quantity - $qty
WHERE id = $variantId AND stock_quantity >= $qty
RETURNING id
```
If RETURNING returns no rows → insufficient stock → transaction rolled back.
No separate validation step before the transaction (eliminates TOCTOU race condition).

### 1.3 Ad Spend Per Order

Ad spend is tracked TWO ways:
- `ad_campaign_id` — links order to a campaign for campaign-level analytics
- `ad_spend` — direct amount (millimes) entered by seller for this specific order

Both are optional. Seller can use either, both, or neither. Profit calculation uses `ad_spend` field directly. Campaign analytics are separate in the profit tracker.

### 1.4 No Order Deletion

Orders are financial data. No DELETE endpoint. CANCELLED is the terminal "this didn't happen" state. Audit trail always preserved. If seller made a test order during onboarding — CANCEL it. Post-MVP: add `is_test` flag to hide test orders from normal views without deleting them.

### 1.5 Custom Price Per Item

Client sends `unitPrice` per order item — intentional for price negotiation. Example: product listed at 85 TND, customer negotiates 70 TND, seller agrees.

`unitCost` is NEVER accepted from client — always fetched server-side from variant/product at time of order creation. Prevents profit manipulation.

### 1.6 Returns Allowed on SHIPPED and DELIVERED

Customer can refuse package at the door (before DELIVERED). This is common in Tunisian social commerce — delivery company brings it back. Returns are allowed on both `SHIPPED` and `DELIVERED` orders.

On return created against a `SHIPPED` order: order status automatically moves to `CANCELLED` and stock is restored.

### 1.7 Discount Amount

`discount_amount` field on orders (millimes, default 0). Seller manually enters discount given to customer. Affects `net_revenue` and `order_profit` calculation. No promotion engine for MVP.

### 1.8 Status Update Idempotency

`PATCH /orders/:id/status` with the same status as current → returns 200 silently. Only invalid transitions (e.g. DELIVERED → PENDING) return 400.

Concurrent status update protection: UPDATE uses `WHERE status = $currentStatus`. If 0 rows updated → 409 Conflict. No optimistic lock field needed.

### 1.9 Customer Phone is Required and Normalized

Phone is required on every order. Customer is deduplicated by phone.

Normalization rule — always store as `+216XXXXXXXX`:
```
"12345678"        → "+21612345678"
"0012345678"      → "+21612345678"  (strip leading zero)
"+21612345678"    → "+21612345678"  (already normalized)
"21612345678"     → "+21612345678"  (add +)
```

Strip all spaces, dashes, parentheses before normalization. Validate result is exactly 12 chars starting with `+216`.

### 1.10 Return Validations

```
quantityReturned <= (original quantity - already returned quantity)
refundAmount <= unitPrice × quantityReturned  (cannot refund more than charged)
returnShippingCost <= 50000 millimes (50 TND max — data entry guard)
orderItem.orderId must equal the orderId in the URL (ownership)
```

### 1.11 Invoice / Bon de Livraison

Skipped for MVP. Requires deep research into Tunisian bon de livraison format and real-world examples. Will be added as a separate module post-MVP.

---

## 2. Data Model Changes

### Schema additions (already migrated)

```sql
-- customers table
ALTER TABLE customers ADD COLUMN address TEXT;
ALTER TABLE customers ADD COLUMN city VARCHAR(100);
ALTER TABLE customers ADD COLUMN governorate VARCHAR(100);

-- orders table
ALTER TABLE orders ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN ad_spend INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN order_number VARCHAR(50) UNIQUE;

-- returns table
ALTER TABLE returns ADD COLUMN return_shipping_cost INTEGER NOT NULL DEFAULT 0;
```

### New sequences

```sql
CREATE SEQUENCE order_sequence START 1 INCREMENT 1;
-- Format: CMD-{YEAR}-{4-digit-sequence}
-- Example: CMD-2026-0001
-- Gaps are acceptable and expected (sequences don't rollback on failure)
```

### New indexes

```sql
-- Compound index for customer deduplication per seller
CREATE INDEX idx_customers_user_phone ON customers(user_id, phone);

-- Campaign list by user
CREATE INDEX idx_campaigns_user ON ad_campaigns(user_id);

-- Order number lookup
CREATE UNIQUE INDEX idx_orders_number ON orders(order_number);
```

### Full order data model summary

```
orders
  id                  UUID PK
  user_id             UUID FK → users
  customer_id         UUID FK → customers (nullable)
  order_number        VARCHAR(50) UNIQUE   -- CMD-2026-0001
  status              VARCHAR(20)          -- PENDING|CONFIRMED|SHIPPED|DELIVERED|CANCELLED
  source              VARCHAR(20)          -- MANUAL|WHATSAPP_BOT
  total_revenue       INTEGER              -- SUM(unit_price × quantity), millimes
  total_cost          INTEGER              -- SUM(unit_cost × quantity), millimes
  shipping_cost       INTEGER DEFAULT 0    -- seller pays, even on "free delivery"
  discount_amount     INTEGER DEFAULT 0    -- manual discount given to customer
  ad_spend            INTEGER DEFAULT 0    -- direct ad spend for this order
  ad_campaign_id      UUID FK → ad_campaigns (nullable)
  notes               TEXT
  created_at          TIMESTAMP
  updated_at          TIMESTAMP
  deleted_at          TIMESTAMP            -- soft delete (CANCELLED only)

order_items
  id                  UUID PK
  order_id            UUID FK → orders
  product_id          UUID FK → products (SET NULL if deleted)
  variant_id          UUID FK → product_variants (nullable)
  product_name        VARCHAR(255)         -- snapshot at time of order
  variant_attributes  JSONB                -- snapshot {color: "blue", size: "m"}
  quantity            INTEGER
  unit_price          INTEGER              -- millimes, overridable by seller
  unit_cost           INTEGER              -- millimes, ALWAYS fetched server-side
  returned_quantity   INTEGER DEFAULT 0
  created_at          TIMESTAMP

returns
  id                    UUID PK
  order_id              UUID FK → orders
  order_item_id         UUID FK → order_items
  quantity_returned     INTEGER
  reason                VARCHAR(50)        -- DEFECTIVE|WRONG_ITEM|CHANGED_MIND|REFUSED|OTHER
  refund_amount         INTEGER            -- millimes, max = unit_price × quantity_returned
  return_shipping_cost  INTEGER DEFAULT 0  -- millimes, max 50000 (50 TND)
  status                VARCHAR(20)        -- PENDING|APPROVED|REJECTED
  approved_at           TIMESTAMP NULL
  notes                 TEXT
  created_at            TIMESTAMP
  updated_at            TIMESTAMP

customers
  id                  UUID PK
  user_id             UUID FK → users
  name                VARCHAR(255)
  phone               VARCHAR(20)          -- normalized: +216XXXXXXXX
  address             TEXT NULL            -- free text street address
  city                VARCHAR(100) NULL
  governorate         VARCHAR(100) NULL    -- validated against 24 Tunisian governorates
  notes               TEXT
  tags                TEXT[]
  segment             VARCHAR(20) NULL
  segment_updated_at  TIMESTAMP NULL
  created_at          TIMESTAMP
  updated_at          TIMESTAMP
  deleted_at          TIMESTAMP NULL

ad_campaigns
  id            UUID PK
  user_id       UUID FK → users
  name          VARCHAR(255)
  platform      VARCHAR(20)              -- FACEBOOK|INSTAGRAM|TIKTOK
  total_spend   INTEGER                  -- millimes
  start_date    DATE
  end_date      DATE NULL
  created_at    TIMESTAMP
  updated_at    TIMESTAMP
```

---

## 3. Tunisia Governorates

Fixed enum of all 24 governorates. Validated server-side on customer create/update.

```typescript
export const TUNISIA_GOVERNORATES = [
  'Tunis', 'Ariana', 'Ben Arous', 'Manouba',
  'Nabeul', 'Zaghouan', 'Bizerte', 'Béja',
  'Jendouba', 'Kef', 'Siliana', 'Sousse',
  'Monastir', 'Mahdia', 'Sfax', 'Kairouan',
  'Kasserine', 'Sidi Bouzid', 'Gabes', 'Mednine',
  'Tataouine', 'Gafsa', 'Tozeur', 'Kebili',
] as const

export type TunisiaGovernorate = typeof TUNISIA_GOVERNORATES[number]
```

---

## 4. Order Status Flow

```
┌─────────┐
│ PENDING │  ← default on creation, stock decremented here
└────┬────┘
     │
     ├──────────────────────────────┐
     ▼                              ▼
┌───────────┐                 ┌───────────┐
│ CONFIRMED │                 │ CANCELLED │ ← stock restored
└─────┬─────┘                 └───────────┘
      │
      ├──────────────────────────────┐
      ▼                              ▼
 ┌──────────┐                 ┌───────────┐
 │ SHIPPED  │                 │ CANCELLED │ ← stock restored
 └────┬─────┘                 └───────────┘
      │
      ▼
 ┌───────────┐
 │ DELIVERED │ ← terminal, returns handled separately
 └───────────┘
```

### Allowed Transitions Table

| From | To | Side Effect |
|---|---|---|
| PENDING | CONFIRMED | none |
| PENDING | CANCELLED | restore stock |
| CONFIRMED | SHIPPED | none |
| CONFIRMED | CANCELLED | restore stock |
| SHIPPED | DELIVERED | none |
| SHIPPED | CANCELLED | restore stock |
| DELIVERED | — | blocked |
| CANCELLED | — | blocked |
| Any | Same | 200 silent (idempotent) |

### Stock Restoration on Cancel

```typescript
// Restore only non-returned stock
restoreQty = item.quantity - item.returnedQuantity

UPDATE product_variants
SET stock_quantity = stock_quantity + restoreQty
WHERE id = variantId
```

---

## 5. Profit Calculation

### Per Order

```
gross_revenue   = SUM(unit_price × quantity)
discount        = discount_amount
net_revenue     = gross_revenue - discount
product_cost    = SUM(unit_cost × quantity)
shipping_out    = shipping_cost
ad_spend        = ad_spend (direct field)
order_profit    = net_revenue - product_cost - shipping_out - ad_spend
```

### After Approved Returns

```
return_refund     = SUM(approved returns refund_amount)
return_shipping   = SUM(approved returns return_shipping_cost)
real_profit       = order_profit - return_refund - return_shipping
```

### Profit Tracker (campaign level, handled in profit module)

Campaign `total_spend` is NOT divided per order. It appears in profit tracker as a campaign-level cost line, not per-order. This is intentional — proration per order is meaningless when a campaign drives dozens of orders.

---

## 6. Customer Deduplication

```
Phone normalization function:
  1. Strip all non-digit chars except leading +
  2. Strip country code 216 or 00216 if present
  3. Validate remaining digits = 8
  4. Prepend +216
  5. Result: +216XXXXXXXX (12 chars)
  6. If validation fails → 400 "Invalid Tunisian phone number"

Deduplication:
  SELECT * FROM customers
  WHERE user_id = $userId AND phone = $normalizedPhone AND deleted_at IS NULL
  LIMIT 1

  Found → link to order, update name/address/city/governorate if changed
  Not found → create new customer record

Name on customer:
  → Always update to latest order's customer name
  → Sellers may fix typos over time
  → Store display casing as provided, no normalization on name
```

---

## 7. API Surface

```
BASE: /api/v1

ORDERS
  GET    /orders                              lean list, cursor paginated
  POST   /orders                              create order + items + customer
  GET    /orders/:id                          full detail
  PATCH  /orders/:id/status                   status transition
  (no DELETE)

RETURNS
  POST   /orders/:id/returns                  create return (PENDING)
  GET    /orders/:id/returns                  list returns for order
  PATCH  /orders/:id/returns/:returnId        approve or reject

AD CAMPAIGNS
  GET    /campaigns                           list campaigns
  POST   /campaigns                           create campaign
  PUT    /campaigns/:id                       update campaign
  DELETE /campaigns/:id                       soft delete
```

All routes require `authenticate` middleware.
Write routes require `requireActiveSubscription` middleware.

---

## 8. Endpoint Contracts

### POST /orders

**Body:**
```json
{
  "customer": {
    "name": "Fatima Ben Ali",
    "phone": "21612345678",
    "address": "12 Rue de la Liberté",
    "city": "Tunis",
    "governorate": "Tunis"
  },
  "items": [
    {
      "productId": "uuid",
      "variantId": "uuid",
      "quantity": 2,
      "unitPrice": 80000
    },
    {
      "productId": "uuid",
      "variantId": "uuid",
      "quantity": 1,
      "unitPrice": 45000
    }
  ],
  "shippingCost": 8000,
  "discountAmount": 0,
  "adSpend": 5000,
  "adCampaignId": null,
  "notes": null
}
```

**Internal flow:**
```
1. Normalize + validate customer phone
2. Validate ALL productIds belong to this user (single query)
3. Fetch unit_cost for each variant server-side (NEVER from client)
4. Begin transaction:
   a. Find or create customer by normalized phone
   b. Generate order number via order_sequence
   c. Create order row
   d. For each item:
      - Atomic stock decrement:
        UPDATE product_variants
        SET stock_quantity = stock_quantity - $qty
        WHERE id = $variantId AND stock_quantity >= $qty
        RETURNING id
      - If RETURNING empty → ROLLBACK → 400 insufficient stock
      - Create order_item row (snapshot unit_price + unit_cost)
   e. COMMIT
5. Return full order
```

**Response:**
```json
{
  "id": "uuid",
  "orderNumber": "CMD-2026-0001",
  "status": "PENDING",
  "customer": {
    "id": "uuid",
    "name": "Fatima Ben Ali",
    "phone": "+21612345678",
    "address": "12 Rue de la Liberté",
    "city": "Tunis",
    "governorate": "Tunis"
  },
  "items": [
    {
      "id": "uuid",
      "productName": "Blue Summer Dress",
      "variantAttributes": { "color": "blue", "size": "m" },
      "quantity": 2,
      "unitPrice": 80000,
      "unitCost": 45000,
      "subtotal": 160000,
      "returnedQuantity": 0
    }
  ],
  "grossRevenue": 205000,
  "discountAmount": 0,
  "netRevenue": 205000,
  "totalCost": 90000,
  "shippingCost": 8000,
  "adSpend": 5000,
  "orderProfit": 102000,
  "adCampaignId": null,
  "notes": null,
  "createdAt": "2026-04-12T10:00:00Z",
  "updatedAt": "2026-04-12T10:00:00Z"
}
```

---

### GET /orders

**Query params:**
```
cursor?:   string (base64 encoded created_at)
limit?:    number (default 20, max 50)
status?:   PENDING | CONFIRMED | SHIPPED | DELIVERED | CANCELLED
from?:     ISO date (created_at >=)
to?:       ISO date (created_at <=)
```

**Response item (lean):**
```json
{
  "id": "uuid",
  "orderNumber": "CMD-2026-0001",
  "status": "PENDING",
  "customerName": "Fatima Ben Ali",
  "customerPhone": "+21612345678",
  "itemCount": 2,
  "grossRevenue": 205000,
  "discountAmount": 0,
  "netRevenue": 205000,
  "shippingCost": 8000,
  "adSpend": 5000,
  "orderProfit": 102000,
  "createdAt": "2026-04-12T10:00:00Z"
}
```

Single query with joins — no N+1. Customer joined inline, item count via `_count`.

---

### GET /orders/:id

Full detail including items, customer, returns, campaign.

All fields from POST response plus:
```json
{
  "returns": [
    {
      "id": "uuid",
      "orderItemId": "uuid",
      "quantityReturned": 1,
      "reason": "CHANGED_MIND",
      "refundAmount": 80000,
      "returnShippingCost": 5000,
      "status": "APPROVED",
      "approvedAt": "2026-04-13T10:00:00Z",
      "notes": null
    }
  ],
  "realProfit": 17000,
  "adCampaign": {
    "id": "uuid",
    "name": "April Facebook Campaign",
    "platform": "FACEBOOK"
  }
}
```

`realProfit` is computed from `orderProfit - approvedReturns(refund + returnShipping)`.

---

### PATCH /orders/:id/status

**Body:**
```json
{ "status": "CONFIRMED" }
```

**Implementation:**
```sql
UPDATE orders
SET status = $newStatus, updated_at = NOW()
WHERE id = $orderId AND user_id = $userId AND status = $currentStatus
RETURNING id
```

If 0 rows updated:
- Fetch current status
- If current === requested → 200 (idempotent)
- If invalid transition → 400
- If concurrent update → 409

---

### POST /orders/:id/returns

**Body:**
```json
{
  "orderItemId": "uuid",
  "quantityReturned": 1,
  "reason": "REFUSED",
  "refundAmount": 80000,
  "returnShippingCost": 5000,
  "notes": "customer refused at door"
}
```

**Validations:**
```
1. Order belongs to user → 404 if not
2. Order status is SHIPPED or DELIVERED → 400 if not
3. orderItem.orderId === orderId → 404 if not (ownership)
4. quantityReturned <= (item.quantity - item.returnedQuantity) → 400 if exceeded
5. refundAmount <= unitPrice × quantityReturned → 400 if exceeded
6. returnShippingCost <= 50000 → 400 if exceeded
```

**On create (PENDING return):** no stock change yet.

**If order status is SHIPPED:**
→ automatically transition order to CANCELLED
→ restore stock (quantity - returnedQuantity)

---

### PATCH /orders/:id/returns/:returnId

**Body:**
```json
{ "status": "APPROVED" }
```

**On APPROVED:**
```
1. Verify return belongs to order belongs to user
2. Restore stock: variant.stockQuantity += quantityReturned
3. Update orderItem.returnedQuantity += quantityReturned
4. Set return.approvedAt = NOW()
5. All in one transaction
```

**On REJECTED:**
```
1. No stock change
2. Set status = REJECTED
3. approvedAt remains null
```

---

### POST /campaigns

**Body:**
```json
{
  "name": "April Facebook Campaign",
  "platform": "FACEBOOK",
  "totalSpend": 50000,
  "startDate": "2026-04-01",
  "endDate": "2026-04-30"
}
```

**Platforms enum:** `FACEBOOK | INSTAGRAM | TIKTOK`

---

### DELETE /campaigns/:id

Check for linked orders first:
```sql
SELECT COUNT(*) FROM orders WHERE ad_campaign_id = $id AND deleted_at IS NULL
```
If count > 0 → 400 "Campaign has linked orders and cannot be deleted."
Uses `idx_campaigns_user` index. Soft delete on success.

---

## 9. Service Layer Rules

```
orders.service.ts
  list()
    → Single Prisma query with customer join + _count items
    → Compute orderProfit inline from stored fields
    → Cursor pagination on created_at DESC

  getById()
    → Full include: items + customer + returns + adCampaign
    → Compute realProfit from approved returns
    → assertOwnership before returning

  create()
    → normalizePhone()
    → validateAllItemsOwnership() — single query, count check
    → fetchUnitCosts() — server-side, never from client
    → $transaction:
        findOrCreateCustomer()
        generateOrderNumber() via $queryRaw nextval
        createOrder()
        atomicStockDecrement() per item — rollback on failure
        createOrderItems()
    → return formatFullOrder()

  updateStatus()
    → fetch current order
    → assertOwnership()
    → if current === requested → return current order (idempotent)
    → validate transition allowed
    → $queryRaw UPDATE WHERE status = currentStatus
    → if 0 rows → 409
    → if CANCELLED → restoreStock() in same transaction

  restoreStock()
    → for each item: qty = item.quantity - item.returnedQuantity
    → UPDATE variants SET stock += restoreQty WHERE id = variantId

returns.service.ts
  create()
    → fetch order + assertOwnership
    → validate order status (SHIPPED or DELIVERED)
    → fetch orderItem + validate orderItem.orderId === orderId
    → validate quantities + amounts
    → create return (PENDING)
    → if order.status === SHIPPED → auto-cancel order + restore stock

  list()
    → fetch all returns for order
    → assertOwnership via order

  updateStatus()
    → fetch return + order + assertOwnership
    → if APPROVED → $transaction: restore stock + update returnedQuantity + set approvedAt
    → if REJECTED → update status only

campaigns.service.ts
  list()    → findMany by userId, orderBy createdAt DESC
  create()  → simple create
  update()  → assertOwnership + update
  delete()  → assertOwnership + count linked orders + soft delete
```

---

## 10. Performance Strategy

### List Query (no N+1)

```typescript
// Single Prisma query — customer joined, items counted
const orders = await prisma.order.findMany({
  where: { userId, deletedAt: null, ...filters },
  orderBy: { createdAt: 'desc' },
  take: limit + 1,
  select: {
    id: true,
    orderNumber: true,
    status: true,
    totalRevenue: true,
    totalCost: true,
    shippingCost: true,
    discountAmount: true,
    adSpend: true,
    createdAt: true,
    customer: {
      select: { name: true, phone: true }
    },
    _count: { select: { items: true } }
  }
})

// orderProfit computed in application layer:
// netRevenue = totalRevenue - discountAmount
// orderProfit = netRevenue - totalCost - shippingCost - adSpend
```

### Indexes Used

```sql
idx_orders_user_date     ON orders(user_id, created_at DESC)  -- list + date filter
idx_customers_user_phone ON customers(user_id, phone)          -- deduplication
idx_campaigns_user       ON ad_campaigns(user_id)              -- campaign list
idx_orders_campaign      ON orders(ad_campaign_id)             -- campaign delete check
idx_order_items_order    ON order_items(order_id)              -- items per order
idx_returns_order        ON returns(order_id)                   -- returns per order
```

### Atomic Stock Decrement

```typescript
// Inside $transaction — no separate validation step
const result = await tx.$queryRaw<{ id: string }[]>`
  UPDATE product_variants
  SET stock_quantity = stock_quantity - ${qty}
  WHERE id = ${variantId}::uuid
    AND stock_quantity >= ${qty}
    AND deleted_at IS NULL
  RETURNING id
`
if (result.length === 0) {
  throw new BadRequestError(
    `Insufficient stock for ${productName}. Available: ${currentStock}`
  )
}
```

---

## 11. Security Rules

### All Items Ownership Validated in Single Query

```typescript
// Validate ALL productIds belong to this user — one query
const validProducts = await prisma.product.findMany({
  where: {
    id: { in: productIds },
    userId,
    deletedAt: null,
  },
  select: { id: true }
})

if (validProducts.length !== productIds.length) {
  throw new NotFoundError('Product not found.')
}
```

### unitCost Always Server-Side

```typescript
// For each item, fetch effective cost from DB
const variant = await prisma.productVariant.findFirst({
  where: { id: variantId, productId, deletedAt: null },
  include: { product: { select: { baseCostPrice: true } } }
})

const unitCost = variant.costPrice ?? variant.product.baseCostPrice
// Client-provided unitCost is IGNORED if present in request body
```

### Return Amount Bounds

```typescript
// refundAmount cannot exceed what was charged
const maxRefund = orderItem.unitPrice * input.quantityReturned
if (input.refundAmount > maxRefund) {
  throw new BadRequestError(
    `Refund amount cannot exceed ${maxRefund} millimes.`
  )
}

// returnShippingCost realistic upper bound
if (input.returnShippingCost > 50000) {
  throw new BadRequestError(
    'Return shipping cost cannot exceed 50 TND.'
  )
}
```

### Return Item Ownership

```typescript
// Validate orderItem belongs to this order
const orderItem = await prisma.orderItem.findFirst({
  where: { id: input.orderItemId, orderId }
})
if (!orderItem) throw new NotFoundError('Order item not found.')
// orderId in URL is already validated to belong to user
// so this check closes the ownership chain completely
```

### Concurrent Status Update Protection

```typescript
// WHERE status = currentStatus ensures atomicity
const result = await prisma.$queryRaw<{ id: string }[]>`
  UPDATE orders
  SET status = ${newStatus}, updated_at = NOW()
  WHERE id = ${orderId}::uuid
    AND user_id = ${userId}::uuid
    AND status = ${currentStatus}
  RETURNING id
`
if (result.length === 0) {
  // Fetch to distinguish idempotent vs conflict vs not found
  const current = await prisma.order.findFirst({ where: { id: orderId } })
  if (!current) throw new NotFoundError('Order not found.')
  if (current.status === newStatus) return formatOrder(current) // idempotent
  throw new ConflictError('Order status was updated by another request.')
}
```

---

## 12. Error Contracts

| Scenario | Status | Message |
|---|---|---|
| Invalid status transition | 400 | "Cannot transition order from {X} to {Y}." |
| Same status (idempotent) | 200 | Returns current order silently |
| Concurrent status conflict | 409 | "Order status was updated by another request." |
| Insufficient stock | 400 | "Insufficient stock for {name}. Available: {n}" |
| Return quantity exceeded | 400 | "Cannot return more than {n} items for this order item." |
| Refund exceeds charged | 400 | "Refund amount cannot exceed {n} millimes." |
| Return shipping > 50 TND | 400 | "Return shipping cost cannot exceed 50 TND." |
| Return on wrong status | 400 | "Returns only allowed on shipped or delivered orders." |
| orderItem not in order | 404 | "Order item not found." |
| Invalid phone number | 400 | "Invalid Tunisian phone number." |
| Invalid governorate | 400 | "Invalid governorate." |
| Product not owned | 404 | "Product not found." |
| Order not found | 404 | "Order not found." |
| Campaign has linked orders | 400 | "Campaign has linked orders and cannot be deleted." |
| Delete order attempted | 405 | Method not allowed (no DELETE endpoint) |

---

## 13. File Structure

```
src/modules/orders/
  orders.types.ts         ← types, enums, constants
  orders.schema.ts        ← Zod schemas
  orders.service.ts       ← all order business logic
  orders.routes.ts        ← handlers inline, no controller file
  returns/
    returns.schema.ts
    returns.service.ts
  campaigns/
    campaigns.schema.ts
    campaigns.service.ts

src/utils/
  phone.ts                ← Tunisian phone normalization utility (shared)
```

---

## 14. Required Migrations

### Already Applied

```sql
-- customers table
ALTER TABLE customers ADD COLUMN address TEXT;
ALTER TABLE customers ADD COLUMN city VARCHAR(100);
ALTER TABLE customers ADD COLUMN governorate VARCHAR(100);

-- orders table
ALTER TABLE orders ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0;

-- returns table
ALTER TABLE returns ADD COLUMN return_shipping_cost INTEGER NOT NULL DEFAULT 0;
```

### Still Needed (run before coding)

```sql
-- orders table additions
ALTER TABLE orders ADD COLUMN ad_spend INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN order_number VARCHAR(50) UNIQUE;

-- sequences
CREATE SEQUENCE order_sequence START 1 INCREMENT 1;

-- indexes
CREATE INDEX idx_customers_user_phone ON customers(user_id, phone);
CREATE INDEX idx_campaigns_user ON ad_campaigns(user_id);
CREATE UNIQUE INDEX idx_orders_number ON orders(order_number);
```

---

## 15. Known Limitations

| Limitation | Impact | Resolution Trigger |
|---|---|---|
| Order number has gaps (sequence) | Non-sequential CMD numbers | Acceptable, documented |
| Campaign ad spend not prorated per order | Profit tracker shows campaign cost separately | Profit module design |
| Phone normalization validates Tunisia only | Foreign customers blocked | International expansion |
| No order deletion | Test orders during onboarding visible | Add `is_test` flag post-MVP |
| Phone stored plain text | Privacy risk if DB compromised | Hash post-MVP |
| Return shipping max 50 TND hardcoded | May need adjustment | Config table post-MVP |
| Bon de livraison / invoice skipped | Sellers print manually | Deep research + post-MVP |

---

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.0 | 2026-04-12 | Initial — all decisions agreed, roast fixes applied |

---

*This document is the source of truth for the Orders module.*  
*Update when any design decision changes. Never change without team agreement.*  
*Parent: TECHNICAL_ARCHITECTURE.md*
