# Customers Module — Technical Architecture

**Version:** 1.0  
**Status:** Agreed, Ready to Build  
**Last Updated:** April 12, 2026  
**Parent Document:** TECHNICAL_ARCHITECTURE.md  
**Priority Order:** UX → Performance → Quality → Security

---

## Table of Contents

1. [Design Decisions](#1-design-decisions)
2. [Data Model Changes](#2-data-model-changes)
3. [API Surface](#3-api-surface)
4. [Endpoint Contracts](#4-endpoint-contracts)
5. [Customer Card — Smart Stats](#5-customer-card--smart-stats)
6. [Service Layer Rules](#6-service-layer-rules)
7. [Performance Strategy](#7-performance-strategy)
8. [Security Rules](#8-security-rules)
9. [Error Contracts](#9-error-contracts)
10. [File Structure](#10-file-structure)
11. [Known Limitations](#11-known-limitations)

---

## 1. Design Decisions

All decisions below were explicitly agreed. Do not revisit without a documented reason.

### 1.1 Customers Are Auto-Generated — No Create Endpoint

Customers are created automatically when orders are created (orders module handles this). The customers module is read + manage only. No `POST /customers` endpoint exists.

### 1.2 No Delete

Customers are permanent records tied to order history. Deleting a customer breaks the seller's order history view. No soft delete, no hard delete.

If a seller wants to hide a customer — add a note. Post-MVP: add `is_hidden` flag.

### 1.3 Default Discount Per Customer

Sellers can set a default discount amount (millimes) per loyal customer. When creating an order for that customer, the Flutter app pre-fills the discount field automatically using the value from the search/autofill response. Seller can override at order time.

Rules:
```
default_discount_amount:      INTEGER DEFAULT 0, max 100000 (100 TND)
default_discount_expires_at:  TIMESTAMP NULL — if NULL: permanent, if set: auto-clears after date
```

### 1.4 Auto-fill Search — POST with Body (Privacy)

Search is `POST /customers/search` with body `{ query: string }` — NOT a query param. Reason: phone numbers in query strings are logged by Fastify, Railway, and reverse proxies. Request bodies are not logged by default. Customer phone numbers are PII and must not appear in logs.

Search matches:
- Phone: prefix match using `idx_customers_user_phone` index (fast, indexed)
- Name: ILIKE `%query%` (acceptable at MVP scale with LIMIT 5 hard cap)

Returns max 5 results. Response is lean — only fields needed for order auto-fill.

Sub-100ms response time is a hard requirement for this endpoint. Flutter debounces at 300ms on the client side.

### 1.5 Customer List Has Search

`GET /customers` accepts optional `q` query param. Same search logic as auto-fill but returns full list items with pagination. No separate search endpoint needed.

### 1.6 Computed Stats — Rules

Stats are always computed live from orders — never stored as columns (stale data risk).

**Thresholds before computing:**
```
predicted_next_order_date:  only when customer has 4+ orders
return_rate_flag:           only when customer has 5+ orders
avg_days_between_orders:    only when customer has 4+ orders
```

Below these thresholds — return `null` for these fields. Never show noisy stats based on insufficient data.

### 1.7 Customer List Sort

Default sort: `last_order_date DESC` — most recently active customers first. Seller's daily question is "who ordered recently?" not "who spent the most?"

Optional sort params: `totalSpent` | `totalOrders` | `lastOrderDate`

### 1.8 Customer Orders Pagination

`GET /customers/:id/orders` is cursor-paginated. Default page size: 10 (smaller than global 20 — nested list context). Same cursor pattern as `GET /orders`.

### 1.9 userId Filter is Mandatory

Every single query in the customers module MUST include `userId` in the WHERE clause. No exceptions. A missing `userId` filter would expose one seller's customers to another seller. This is the most critical security rule in this module — enforced at service layer, not just middleware.

---

## 2. Data Model Changes

### Schema additions needed

```sql
-- customers table
ALTER TABLE customers ADD COLUMN default_discount_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN default_discount_expires_at TIMESTAMP NULL;
```

### Prisma schema additions (Customer model)

```prisma
defaultDiscountAmount     Int       @default(0) @map("default_discount_amount")
defaultDiscountExpiresAt  DateTime? @map("default_discount_expires_at")
```

### No new indexes needed

Existing indexes cover all access patterns:
```sql
idx_customers_user         ON customers(user_id) WHERE deleted_at IS NULL
idx_customers_user_phone   ON customers(user_id, phone)
idx_customers_segment      ON customers(user_id, segment)
idx_orders_customer        ON orders(customer_id)
```

---

## 3. API Surface

```
BASE: /api/v1

CUSTOMERS
  GET    /customers                    lean list, cursor paginated, optional search
  POST   /customers/search             auto-fill search (POST for PII privacy)
  GET    /customers/:id                full customer card with smart stats
  PUT    /customers/:id                update notes + default discount
  GET    /customers/:id/orders         purchase history, cursor paginated
```

All routes require `authenticate` middleware.
`PUT /customers/:id` requires `requireActiveSubscription`.
Read routes (`GET`) do NOT require active subscription — seller can always see their customer data even in SOFT_LOCKED state.

---

## 4. Endpoint Contracts

### GET /customers

**Query params:**
```
cursor?:    string (base64 encoded last_order_date)
limit?:     number (default 20, max 50)
q?:         string (search by name or phone)
sortBy?:    lastOrderDate | totalSpent | totalOrders (default: lastOrderDate)
```

**Response item (lean):**
```json
{
  "id": "uuid",
  "name": "Fatima Ben Ali",
  "phone": "+21612345678",
  "city": "Tunis",
  "governorate": "Tunis",
  "totalOrders": 12,
  "totalSpent": 1450000,
  "lastOrderDate": "2026-04-10T10:00:00Z",
  "defaultDiscountAmount": 10000,
  "defaultDiscountExpiresAt": null,
  "segment": "VIP",
  "hasHighReturnRate": false,
  "createdAt": "2026-01-01T10:00:00Z"
}
```

`hasHighReturnRate`: true only if customer has 5+ orders AND return rate > 30%.
`segment`: from DB (computed by orders module on write).

Single query with lateral join for totalOrders + totalSpent — no N+1.

---

### POST /customers/search

**Body:**
```json
{ "query": "+21612345678" }
```

or

```json
{ "query": "Fatima" }
```

**Response (max 5 items, lean for auto-fill):**
```json
[
  {
    "id": "uuid",
    "name": "Fatima Ben Ali",
    "phone": "+21612345678",
    "address": "12 Rue de la Liberté",
    "city": "Tunis",
    "governorate": "Tunis",
    "defaultDiscountAmount": 10000,
    "defaultDiscountExpiresAt": null
  }
]
```

**Search logic:**
```
1. Normalize query — if looks like phone (digits only after stripping +/spaces):
   → search by phone prefix: WHERE phone LIKE '+216' || $query || '%'
   → use idx_customers_user_phone (indexed, fast)

2. Otherwise — name search:
   → WHERE name ILIKE '%' || $query || '%'
   → LIMIT 5 hard cap (stops scan early)

3. Always filter: WHERE user_id = $userId AND deleted_at IS NULL
```

Sub-100ms requirement: enforced by LIMIT 5 + index on phone search.

---

### GET /customers/:id

**Response (full customer card):**
```json
{
  "id": "uuid",
  "name": "Fatima Ben Ali",
  "phone": "+21612345678",
  "address": "12 Rue de la Liberté",
  "city": "Tunis",
  "governorate": "Tunis",
  "notes": "Prefers blue colors, size M",
  "tags": [],
  "segment": "VIP",
  "defaultDiscountAmount": 10000,
  "defaultDiscountExpiresAt": null,
  "createdAt": "2026-01-01T10:00:00Z",

  "stats": {
    "totalOrders": 12,
    "totalSpent": 1450000,
    "avgOrderValue": 120833,
    "firstOrderDate": "2026-01-01T10:00:00Z",
    "lastOrderDate": "2026-04-10T10:00:00Z",
    "returnRate": 0.08,
    "hasHighReturnRate": false,
    "avgDaysBetweenOrders": 14,
    "predictedNextOrderDate": "2026-04-24T10:00:00Z",
    "daysSinceLastOrder": 2
  },

  "lastProducts": [
    {
      "productId": "uuid",
      "productName": "Blue Summer Dress",
      "variantAttributes": { "color": "blue", "size": "m" },
      "lastOrderedAt": "2026-04-10T10:00:00Z",
      "inStock": true
    }
  ]
}
```

**`lastProducts`:** last 3 distinct products ordered by this customer. Used for reorder suggestion feature. `inStock: true` if any active variant has stock > 0.

**Null fields when insufficient data:**
```
predictedNextOrderDate:  null if totalOrders < 4
avgDaysBetweenOrders:    null if totalOrders < 4
hasHighReturnRate:       false if totalOrders < 5 (never flag with insufficient data)
returnRate:              null if totalOrders < 5
```

---

### PUT /customers/:id

**Body (all optional):**
```json
{
  "notes": "Prefers blue colors, size M. Lives near Lac.",
  "defaultDiscountAmount": 10000,
  "defaultDiscountExpiresAt": "2026-06-30T23:59:59Z"
}
```

**Validation:**
```
defaultDiscountAmount:      0 <= value <= 100000 (max 100 TND)
defaultDiscountExpiresAt:   must be future date if provided
notes:                      max 1000 chars
```

Cannot update: name, phone, address, city, governorate via this endpoint. Those update automatically when a new order is placed with updated customer info.

---

### GET /customers/:id/orders

**Query params:**
```
cursor?:  string
limit?:   number (default 10, max 20)
```

**Response item:**
```json
{
  "id": "uuid",
  "orderNumber": "CMD-2026-0001",
  "status": "DELIVERED",
  "grossRevenue": 85000,
  "discountAmount": 10000,
  "netRevenue": 75000,
  "orderProfit": 23000,
  "itemCount": 1,
  "createdAt": "2026-04-10T10:00:00Z"
}
```

---

## 5. Customer Card — Smart Stats

All stats computed live from orders. Never stored as columns.

### Stat Computation

```typescript
async function getCustomerStats(customerId: string, userId: string) {
  // Single raw query for all aggregations
  const stats = await prisma.$queryRaw`
    SELECT
      COUNT(DISTINCT o.id)                                    AS total_orders,
      COALESCE(SUM(o.total_revenue - o.discount_amount), 0)  AS total_spent,
      ROUND(
        COALESCE(SUM(o.total_revenue - o.discount_amount), 0)::NUMERIC
        / NULLIF(COUNT(DISTINCT o.id), 0), 0
      )                                                       AS avg_order_value,
      MAX(o.created_at)                                       AS last_order_date,
      MIN(o.created_at)                                       AS first_order_date,
      COALESCE(
        SUM(ret.quantity_returned)::FLOAT
        / NULLIF(SUM(oi.quantity), 0), 0
      )                                                       AS return_rate
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    LEFT JOIN returns ret
      ON ret.order_item_id = oi.id AND ret.status = 'APPROVED'
    WHERE o.customer_id = ${customerId}
      AND o.user_id = ${userId}
      AND o.status != 'CANCELLED'
      AND o.deleted_at IS NULL
  `

  // Avg days between orders (requires ordered date list)
  // Only computed if total_orders >= 4
  const avgDays = totalOrders >= 4
    ? await computeAvgDaysBetweenOrders(customerId, userId)
    : null

  return { ...stats, avgDays }
}

async function computeAvgDaysBetweenOrders(
  customerId: string,
  userId: string
): Promise<number | null> {
  const dates = await prisma.$queryRaw<{ created_at: Date }[]>`
    SELECT created_at FROM orders
    WHERE customer_id = ${customerId}
      AND user_id = ${userId}
      AND status != 'CANCELLED'
      AND deleted_at IS NULL
    ORDER BY created_at ASC
  `

  if (dates.length < 4) return null

  const gaps: number[] = []
  for (let i = 1; i < dates.length; i++) {
    const diffMs = dates[i].created_at.getTime() - dates[i-1].created_at.getTime()
    gaps.push(diffMs / (1000 * 60 * 60 * 24))
  }

  return Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)
}
```

### Predicted Next Order Date

```typescript
function predictNextOrderDate(
  lastOrderDate: Date,
  avgDaysBetweenOrders: number | null,
  totalOrders: number
): Date | null {
  // Only predict with sufficient data
  if (totalOrders < 4 || avgDaysBetweenOrders === null) return null

  const predicted = new Date(lastOrderDate)
  predicted.setDate(predicted.getDate() + avgDaysBetweenOrders)
  return predicted
}
```

### Last Products (Reorder Suggestion)

```typescript
// Last 3 distinct products ordered by this customer
// With stock check for reorder button
const lastProducts = await prisma.$queryRaw`
  SELECT DISTINCT ON (oi.product_id)
    oi.product_id,
    oi.product_name,
    oi.variant_attributes,
    o.created_at AS last_ordered_at,
    EXISTS(
      SELECT 1 FROM product_variants pv
      WHERE pv.product_id = oi.product_id
        AND pv.stock_quantity > 0
        AND pv.is_active = true
        AND pv.deleted_at IS NULL
    ) AS in_stock
  FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  WHERE o.customer_id = ${customerId}
    AND o.user_id = ${userId}
    AND o.status != 'CANCELLED'
    AND o.deleted_at IS NULL
  ORDER BY oi.product_id, o.created_at DESC
  LIMIT 3
`
```

---

## 6. Service Layer Rules

```
customers.service.ts
  list()
    → Single query with lateral join for totalOrders + totalSpent
    → Apply userId filter always
    → Optional q param: phone prefix (indexed) or name ILIKE
    → Compute hasHighReturnRate only if totalOrders >= 5
    → Cursor on last_order_date DESC

  search()
    → Detect if query looks like phone (digits after stripping +/spaces)
    → Phone: prefix match using idx_customers_user_phone
    → Name: ILIKE with LIMIT 5 hard cap
    → Always filter by userId
    → Return lean auto-fill response only
    → Check defaultDiscountExpiresAt — if expired, return 0 for discount

  getById()
    → assertOwnership via userId filter (not assertOwnership util — userId in WHERE)
    → Compute all stats in single raw query
    → Apply data threshold rules (4+ orders for predictions, 5+ for return flag)
    → Fetch lastProducts with stock check
    → Return full customer card

  update()
    → assertOwnership via userId filter
    → Validate defaultDiscountAmount <= 100000
    → Validate defaultDiscountExpiresAt is future if provided
    → Only update: notes, defaultDiscountAmount, defaultDiscountExpiresAt
    → Never update: name, phone, address, city, governorate (orders module owns these)

  getOrders()
    → assertOwnership via userId filter on customer
    → Cursor-paginated order list for this customer
    → Compute orderProfit per order inline
    → Default page size: 10
```

### Default Discount Expiry Check

```typescript
function resolveDefaultDiscount(customer: {
  defaultDiscountAmount: number
  defaultDiscountExpiresAt: Date | null
}): number {
  if (customer.defaultDiscountExpiresAt === null) {
    return customer.defaultDiscountAmount
  }
  if (new Date() > customer.defaultDiscountExpiresAt) {
    return 0  // Expired — return 0, do not auto-delete
  }
  return customer.defaultDiscountAmount
}
```

Expired discounts return 0 but are NOT deleted automatically. Seller sees "Expired" label in the app and can clear manually. No background job needed.

---

## 7. Performance Strategy

### List Query (no N+1)

```typescript
// Single query — lateral join for stats
const customers = await prisma.$queryRaw`
  SELECT
    c.id, c.name, c.phone, c.city, c.governorate,
    c.default_discount_amount, c.default_discount_expires_at,
    c.segment, c.created_at,
    stats.total_orders,
    stats.total_spent,
    stats.last_order_date,
    CASE
      WHEN stats.total_orders >= 5
       AND stats.return_rate > 0.3 THEN true
      ELSE false
    END AS has_high_return_rate
  FROM customers c
  LEFT JOIN LATERAL (
    SELECT
      COUNT(DISTINCT o.id)                                   AS total_orders,
      COALESCE(SUM(o.total_revenue - o.discount_amount), 0) AS total_spent,
      MAX(o.created_at)                                      AS last_order_date,
      COALESCE(
        SUM(ret.qty)::FLOAT / NULLIF(SUM(oi.quantity), 0), 0
      )                                                      AS return_rate
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    LEFT JOIN (
      SELECT r.order_item_id, SUM(r.quantity_returned) AS qty
      FROM returns r WHERE r.status = 'APPROVED'
      GROUP BY r.order_item_id
    ) ret ON ret.order_item_id = oi.id
    WHERE o.customer_id = c.id
      AND o.status != 'CANCELLED'
      AND o.deleted_at IS NULL
  ) stats ON true
  WHERE c.user_id = ${userId}
    AND c.deleted_at IS NULL
    ${searchClause}
    ${cursorClause}
  ORDER BY ${sortClause}
  LIMIT ${limit + 1}
`
```

### Search Performance

```
Phone search:  idx_customers_user_phone → O(log n) — fast
Name search:   sequential scan within user's rows + LIMIT 5 → acceptable at MVP scale
               Flag for pg_trgm trigram index post-MVP at 5000+ customers
```

### Indexes Used

```sql
idx_customers_user         ON customers(user_id) WHERE deleted_at IS NULL
idx_customers_user_phone   ON customers(user_id, phone)
idx_orders_customer        ON orders(customer_id)
idx_order_items_order      ON order_items(order_id)
idx_returns_order          ON returns(order_id)
```

No new indexes needed for this module.

---

## 8. Security Rules

### userId Filter is Mandatory on Every Query

```typescript
// CORRECT — userId always in WHERE
WHERE c.user_id = ${userId} AND c.deleted_at IS NULL

// WRONG — never do this
WHERE c.id = ${customerId}  // missing userId check exposes cross-seller data
```

This is enforced at service layer. Every Prisma query and every `$queryRaw` in this module includes `userId` in the WHERE clause. No exceptions.

### PII in Logs — Search Uses POST Body

```
GET /customers/search?phone=+21612345678  ← WRONG — phone in logs
POST /customers/search { query: "..." }   ← CORRECT — body not logged
```

### Default Discount Upper Bound

```typescript
if (input.defaultDiscountAmount > 100_000) {
  throw new BadRequestError(
    'Default discount cannot exceed 100 TND.'
  )
}
```

### Ownership via userId Filter (not assertOwnership util)

For customers, ownership is enforced by including `userId` in the WHERE clause directly — not by fetching the record and calling `assertOwnership()`. This is more efficient (one query instead of two) and equally secure since the record simply won't be found if it doesn't belong to the user.

---

## 9. Error Contracts

| Scenario | Status | Message |
|---|---|---|
| Customer not found | 404 | "Customer not found." |
| Default discount > 100 TND | 400 | "Default discount cannot exceed 100 TND." |
| Discount expiry in the past | 400 | "Discount expiry date must be in the future." |
| Notes too long | 400 | Zod validation error |
| Search query empty | 400 | "Search query is required." |
| Attempt to update phone/name via PUT | 400 | Not in schema — Zod strips unknown fields |

---

## 10. File Structure

```
src/modules/customers/
  customers.types.ts      ← types and constants
  customers.schema.ts     ← Zod schemas
  customers.service.ts    ← all business logic + stat computation
  customers.routes.ts     ← handlers inline
```

No subdirectories needed — module is small enough to be flat.

---

## 11. Known Limitations

| Limitation | Impact | Resolution Trigger |
|---|---|---|
| Name search uses ILIKE (no trigram index) | Slow at 5000+ customers | Add pg_trgm index post-MVP |
| Stats computed on every request | DB load at scale | Redis cache post-MVP |
| No customer merge | Duplicate customers possible if phone changes | Customer merge feature post-MVP |
| No is_hidden flag | Test/junk customers always visible | Post-MVP |
| Segment computation lives in orders module | Segment may lag | Acceptable — updates on every order write |
| Predicted next order based on avg only | Ignores seasonality | Post-MVP ML improvement |
| Phone normalization Tunisia only | Foreign customers blocked | International expansion |

---

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.0 | 2026-04-12 | Initial — all decisions agreed, 12 roast fixes applied |

---

*This document is the source of truth for the Customers module.*  
*Update when any design decision changes. Never change without team agreement.*  
*Parent: TECHNICAL_ARCHITECTURE.md*
