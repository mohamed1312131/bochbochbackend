# Products Module — Technical Architecture

**Version:** 1.0  
**Status:** Agreed, Ready to Build  
**Last Updated:** April 12, 2026  
**Parent Document:** TECHNICAL_ARCHITECTURE.md  
**Priority Order:** UX → Performance → Quality → Security

---

## Table of Contents

1. [Design Decisions](#1-design-decisions)
2. [Data Model](#2-data-model)
3. [SKU Generation](#3-sku-generation)
4. [API Surface](#4-api-surface)
5. [Endpoint Contracts](#5-endpoint-contracts)
6. [Service Layer Rules](#6-service-layer-rules)
7. [Performance Strategy](#7-performance-strategy)
8. [Error Contracts](#8-error-contracts)
9. [File Structure](#9-file-structure)
10. [Known Limitations](#10-known-limitations)

---

## 1. Design Decisions

All decisions below were explicitly agreed — do not revisit without a documented reason.

### 1.1 Simple Products Are Single-Variant Internally

Every product always has at least one variant in the DB. A "simple product" (no size/color/etc.) is a product with exactly one auto-created default variant. The client never sees "variant" language for simple products — they see stock + price directly.

```
Simple product (client view):     name, price, cost, stock, image
Simple product (DB):              product row + 1 default variant row
```

### 1.2 Multi-Variant Promotion

Promotion is implicit — no explicit promote endpoint.

```
POST /products/:id/variants   (adding a second variant)
  → auto-promotes product
  → default variant SKU regenerated (removes implicit default naming)
  → client detects multi-variant by checking variants.length > 1
```

### 1.3 Attribute Definitions — Inline Auto-Creation (EAV)

No pre-creation step. Attribute definitions are upserted inline during variant creation.

```
Seller creates variant with { color: "Blue", size: "M" }
  → upsert attribute_definition (user_id, category, "color", type: "text")
  → upsert attribute_definition (user_id, category, "size", type: "text")
  → create variant_attribute_values
```

- Default type on auto-creation: `text`
- Seller can promote to `select` with fixed options later via settings (future)
- Unique constraint: `(user_id, category, name)` — enforced at DB level

### 1.4 Attribute Value Normalization

Applied at write time, always. No exceptions.

```
Attribute definition name:  toLowerCase().trim()
Attribute value:            toLowerCase().trim()
Display formatting:         client responsibility
```

Rationale: AI caption generation and brand voice learning depend on product data quality. "Blue", "BLUE", " blue " being three separate values breaks downstream features.

### 1.5 Image Handling

Products module stores references only. It never touches Cloudinary directly.

```
Flow:
  1. Client uploads file → POST /images/upload → gets cloudinary_public_id + url
  2. Client submits product form → POST /products/:id/images with references only

POST /products/:id/images receives:
  { cloudinaryPublicId: string, url: string, altText?: string }
```

`is_primary` is enforced in a transaction: demote all existing → promote new one. Prisma does not enforce this — service layer does.

### 1.6 List Endpoint — Lean Only

```
GET /products   → lean: id, name, primaryImageUrl, baseCostPrice,
                         baseSellPrice, totalStock, isActive, hasLowStock
GET /products/:id → full: all fields + variants + images + attribute values
```

Never return variant detail on the list endpoint.

### 1.7 Pagination — Cursor-Based, Fixed Sort

```
Sort:    created_at DESC — always, no user override
Cursor:  base64-encoded created_at of last item in page
Filter:  name (partial match), category (exact), isActive (boolean)
         Any filter resets the cursor
Default page size: 20
Max page size:     50
```

### 1.8 Quick Stock Patch — Scope + Optimistic Lock

```
PATCH /products/:id/stock
  → 400 if product has more than 1 active variant
    (use PUT /products/:id/variants/:variantId instead)
  → requires variantUpdatedAt in request body
  → 409 if variantUpdatedAt doesn't match DB value (concurrent write detected)
  → absolute quantity (not delta)
```

### 1.9 Last Active Variant Guard

```
DELETE /products/:id/variants/:variantId
  → 400 if this is the last active variant
  → message: "Cannot delete the only variant. Delete the product instead."
```

### 1.10 Trial / FREE Tier Limit

```
TRIAL + FREE:  max 10 products (deleted_at IS NULL count)
PRO:           unlimited
```

Enforced in service layer on `POST /products`, not middleware. Count query runs before insert.

Race condition: accepted for MVP (single-user accounts, zero business risk). Revisit at team accounts feature.

### 1.11 Ownership Check Pattern

```typescript
assertOwnership(resourceUserId: string, requestUserId: string): void
// throws 404 — never 403 (do not confirm existence to non-owners)
// called in every handler after fetching the resource
// lives in src/utils/assert-ownership.ts — shared across all modules
```

### 1.12 Soft Delete

Prisma 5 Client Extension — NOT the deprecated `$use()` middleware.

```
deleted_at IS NULL  → active record
deleted_at NOT NULL → soft deleted

Hard delete: admin dashboard only, with audit log
Guard: never hard delete a product that has order_items history
```

---

## 2. Data Model

Refer to `TECHNICAL_ARCHITECTURE.md §4` for full SQL schema. Summary of tables owned by this module:

```
products                  ← core product record
product_images            ← cloudinary references, multiple per product
attribute_definitions     ← user-scoped EAV vocabulary (upserted inline)
product_variants          ← always at least one per product
variant_attribute_values  ← EAV values per variant
stock_alert_settings      ← per product or per variant threshold config
```

### Amounts

All prices stored as `INTEGER` in millimes.

```
85 TND = 85000 millimes
Never use DECIMAL for financial data — no floating point errors
```

### Effective Price Resolution

Variants can override base product prices or inherit them.

```
variant.cost_price IS NULL  → use product.base_cost_price
variant.sell_price IS NULL  → use product.base_sell_price
variant.cost_price NOT NULL → use variant.cost_price (override)
```

Client always receives the resolved effective price — never raw nulls.

---

## 3. SKU Generation

Server-side only. Never generated client-side.

```
Simple product:    {CATEGORY_CODE}-{SEQUENCE}
Multi-variant:     {CATEGORY_CODE}-{ATTR_VALUES}-{SEQUENCE}

CATEGORY_CODE:     first 5 chars of category, uppercase, no spaces
                   fallback if no category: "PROD"
ATTR_VALUES:       first 3 chars of each attribute value, uppercase
                   sorted alphabetically by attribute name for stability
SEQUENCE:          zero-padded 4-digit from PostgreSQL sequence sku_sequence

Examples:
  Simple dress:              DRESS-0042
  Blue Medium dress:         DRESS-BLU-M-0043
  No category product:       PROD-0044
  Red Large shoes:           SHOES-L-RED-0045   (attrs sorted: L before RED)
```

### Regeneration on Promotion

When a simple product gains its second variant, the default variant's SKU is regenerated:

```
Before promotion:  DRESS-0042          (simple, no attrs)
After promotion:   DRESS-{ATTRS}-0042  (sequence preserved, attrs added)
```

The sequence number never changes — it uniquely identifies the variant row forever.

---

## 4. API Surface

```
BASE: /api/v1

PRODUCTS
  GET    /products                              lean list, cursor paginated
  POST   /products                              create product + default variant
  GET    /products/:id                          full detail
  PUT    /products/:id                          update product fields
  DELETE /products/:id                          soft delete

STOCK
  PATCH  /products/:id/stock                    quick stock update (simple products only)

IMAGES
  POST   /products/:id/images                   attach cloudinary reference
  DELETE /products/:id/images/:imageId          remove image

VARIANTS
  GET    /products/:id/variants                 list all variants with attributes
  POST   /products/:id/variants                 add variant (auto-promotes product)
  PUT    /products/:id/variants/:variantId      update variant
  DELETE /products/:id/variants/:variantId      soft delete variant

ATTRIBUTE DEFINITIONS (seller vocabulary management)
  GET    /attributes                            list user's attribute definitions
  PUT    /attributes/:id                        update definition (rename, change type)
```

All routes require `authenticate` middleware. All write routes respect `requireActiveSubscription` middleware where applicable (SOFT_LOCKED blocks writes).

---

## 5. Endpoint Contracts

### GET /products

**Query params:**
```
cursor?:    string (base64 encoded created_at)
limit?:     number (default: 20, max: 50)
name?:      string (partial match, case-insensitive)
category?:  string (exact match)
isActive?:  boolean
```

**Response:**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Blue Summer Dress",
      "category": "dresses",
      "baseCostPrice": 45000,
      "baseSellPrice": 85000,
      "primaryImageUrl": "https://...",
      "totalStock": 8,
      "hasLowStock": false,
      "isActive": true,
      "isMultiVariant": false,
      "createdAt": "2026-04-01T10:00:00Z"
    }
  ],
  "nextCursor": "base64string",
  "hasMore": true
}
```

`hasLowStock`: true if any active variant stock_quantity <= its alert threshold (default 5 if no custom setting).

---

### POST /products

**Body:**
```json
{
  "name": "Blue Summer Dress",
  "description": "Optional description",
  "category": "dresses",
  "baseCostPrice": 45000,
  "baseSellPrice": 85000,
  "initialStock": 10
}
```

**What happens internally:**
1. Check tier product limit — 400 if exceeded
2. Create product row
3. Generate SKU via `sku_sequence`
4. Create default variant (stock = initialStock, prices inherit from product)
5. Return full product + default variant

**Response:** Full product object (same as GET /products/:id)

---

### GET /products/:id

**Response:**
```json
{
  "id": "uuid",
  "name": "Blue Summer Dress",
  "description": "...",
  "category": "dresses",
  "baseCostPrice": 45000,
  "baseSellPrice": 85000,
  "isActive": true,
  "isMultiVariant": false,
  "images": [
    {
      "id": "uuid",
      "cloudinaryPublicId": "products/abc123",
      "url": "https://...",
      "isPrimary": true,
      "displayOrder": 0,
      "altText": null
    }
  ],
  "variants": [
    {
      "id": "uuid",
      "sku": "DRESS-0042",
      "stockQuantity": 10,
      "effectiveCostPrice": 45000,
      "effectiveSellPrice": 85000,
      "costPriceOverride": null,
      "sellPriceOverride": null,
      "isActive": true,
      "updatedAt": "2026-04-01T10:00:00Z",
      "attributes": []
    }
  ],
  "createdAt": "2026-04-01T10:00:00Z",
  "updatedAt": "2026-04-01T10:00:00Z"
}
```

Note: `effectiveCostPrice` and `effectiveSellPrice` are always resolved — client never receives null prices.

---

### PUT /products/:id

**Body:** any subset of:
```json
{
  "name": "string",
  "description": "string",
  "category": "string",
  "baseCostPrice": 45000,
  "baseSellPrice": 85000,
  "isActive": true
}
```

Changing `baseCostPrice` or `baseSellPrice` does NOT retroactively change variant overrides. It only changes the base fallback.

---

### DELETE /products/:id

Soft delete. Sets `deleted_at = NOW()`.

Guard: if product has any `order_items` history → still soft deletes (data preserved) but returns a warning in the response body:

```json
{
  "success": true,
  "warning": "Product has order history. It has been deactivated and hidden but data is preserved."
}
```

---

### PATCH /products/:id/stock

**Body:**
```json
{
  "quantity": 15,
  "variantUpdatedAt": "2026-04-01T10:00:00Z"
}
```

**Responses:**
- `400` if product has multiple active variants
- `409` if `variantUpdatedAt` doesn't match DB (concurrent write)
- `200` on success with updated variant

---

### POST /products/:id/images

**Body:**
```json
{
  "cloudinaryPublicId": "products/abc123",
  "url": "https://res.cloudinary.com/...",
  "isPrimary": true,
  "altText": "Blue summer dress front view"
}
```

If `isPrimary: true` → transaction: set all existing images `is_primary = false` → set this one `is_primary = true`.

Max images per product: 10 (enforced in service).

---

### POST /products/:id/variants

**Body:**
```json
{
  "stockQuantity": 5,
  "costPrice": null,
  "sellPrice": 90000,
  "imageId": "uuid or null",
  "attributes": [
    { "name": "color", "value": "red" },
    { "name": "size", "value": "L" }
  ]
}
```

Note: attributes use `name` not `attributeDefinitionId` — the service resolves/creates definitions internally. Client doesn't manage definition IDs.

**What happens internally:**
1. Normalize all attribute names and values (`toLowerCase().trim()`)
2. Upsert each attribute_definition for this user + category
3. Generate SKU with attribute values
4. If this is the second variant → regenerate default variant SKU
5. Create variant + attribute value rows
6. Return full updated product

---

### PUT /products/:id/variants/:variantId

**Body:** any subset of:
```json
{
  "stockQuantity": 10,
  "costPrice": 45000,
  "sellPrice": null,
  "imageId": "uuid",
  "isActive": true
}
```

`null` on `costPrice` or `sellPrice` explicitly clears the override → falls back to product base.

---

## 6. Service Layer Rules

```
products.service.ts
  createProduct()           → tier limit check → create product + default variant
  listProducts()            → lean query with lateral join
  getProductById()          → full query with variants + images + attributes
  updateProduct()           → ownership check → update
  deleteProduct()           → ownership check → soft delete guard check
  quickStockUpdate()        → single-variant guard → optimistic lock check → update

variants.service.ts
  listVariants()            → ownership check via product
  createVariant()           → normalize attrs → upsert definitions → generate SKU
                               → auto-promote if second variant
  updateVariant()           → ownership check → update with null-clears-override logic
  deleteVariant()           → last-active-variant guard → soft delete

images.service.ts (products)
  attachImage()             → max 10 check → is_primary transaction
  removeImage()             → ownership check → cannot remove primary if others exist
                               (must promote another to primary first)

sku.service.ts
  generateSku()             → calls PostgreSQL sku_sequence via $queryRaw
  regenerateDefaultSku()    → called on promotion, preserves sequence number

attributes.service.ts
  upsertDefinition()        → normalize → upsert on (user_id, category, name)
  listDefinitions()         → user's full attribute vocabulary
  updateDefinition()        → rename, change type, set options for select type
```

---

## 7. Performance Strategy

### List Query Structure

```sql
-- Single query with lateral joins — no N+1
SELECT
  p.id, p.name, p.category,
  p.base_cost_price, p.base_sell_price,
  p.is_active, p.created_at,
  pi.url                              AS primary_image_url,
  stock.total                         AS total_stock,
  stock.has_low_stock
FROM products p
LEFT JOIN LATERAL (
  SELECT url FROM product_images
  WHERE product_id = p.id AND is_primary = true
  LIMIT 1
) pi ON true
LEFT JOIN LATERAL (
  SELECT
    SUM(pv.stock_quantity)            AS total,
    BOOL_OR(
      pv.stock_quantity <= COALESCE(sas.threshold, 5)
    )                                 AS has_low_stock
  FROM product_variants pv
  LEFT JOIN stock_alert_settings sas
    ON sas.variant_id = pv.id AND sas.is_active = true
  WHERE pv.product_id = p.id
    AND pv.is_active = true
    AND pv.deleted_at IS NULL
) stock ON true
WHERE p.user_id = $userId
  AND p.deleted_at IS NULL
  AND p.created_at < $cursor        -- cursor pagination
ORDER BY p.created_at DESC
LIMIT $limit
```

### Caching Plan

No caching at MVP. Flag for Redis at 200+ active users.

Cache key when implemented: `products:list:{userId}:{cursorHash}` TTL 60s. Invalidate on any product write for that user.

### Indexes Already Created (per TECHNICAL_ARCHITECTURE.md §14)

```sql
idx_products_user          ON products(user_id) WHERE deleted_at IS NULL
idx_variants_product       ON product_variants(product_id) WHERE deleted_at IS NULL
idx_vav_lookup             ON variant_attribute_values(attribute_definition_id, value)
idx_product_images_product ON product_images(product_id, display_order)
```

No new indexes needed for this module.

---

## 8. Error Contracts

All errors follow the global error format established in the auth module.

```json
{
  "statusCode": 400,
  "error": "Bad Request",
  "message": "Human readable message"
}
```

| Scenario | Status | Message |
|---|---|---|
| Product limit reached (TRIAL/FREE) | 400 | "Product limit reached. Upgrade to PRO for unlimited products." |
| Quick stock on multi-variant product | 400 | "This product has multiple variants. Update stock per variant." |
| Concurrent stock update (optimistic lock) | 409 | "Stock was updated by another session. Please refresh and try again." |
| Delete last active variant | 400 | "Cannot delete the only variant. Delete the product instead." |
| Product not found or not owned | 404 | "Product not found." |
| Variant not found or not owned | 404 | "Variant not found." |
| Image not found | 404 | "Image not found." |
| Remove primary image when others exist | 400 | "Cannot remove primary image. Set another image as primary first." |
| Max images exceeded | 400 | "Maximum 10 images per product." |
| Duplicate attribute name for category | 400 | Never surfaced — handled by upsert internally. |
| Account SOFT_LOCKED (write attempt) | 403 | Handled by requireActiveSubscription middleware. |

---

## 9. File Structure

```
src/
  modules/
    products/
      products.routes.ts         ← Fastify route registration
      products.controller.ts     ← request/response handling only, no business logic
      products.service.ts        ← all business logic for core product operations
      products.schema.ts         ← Fastify JSON schemas (validation + serialization)
      products.types.ts          ← TypeScript interfaces for this module
      variants/
        variants.controller.ts
        variants.service.ts
        variants.schema.ts
      images/
        product-images.controller.ts
        product-images.service.ts
        product-images.schema.ts
      attributes/
        attributes.controller.ts
        attributes.service.ts
        attributes.schema.ts
      sku/
        sku.service.ts           ← SKU generation only, no other logic
  utils/
    assert-ownership.ts          ← shared across ALL modules, not products-specific
    millimes.ts                  ← conversion helpers (TND ↔ millimes)
```

### Layer Rules

```
Controller:  parse request → call service → format response
             NO business logic, NO direct Prisma calls

Service:     all business logic, all Prisma calls
             NO Fastify types (Request, Reply)
             NO HTTP status codes

Schema:      Fastify JSON Schema for validation (input) and serialization (output)
             Serialization schemas strip internal fields (deleted_at, password_hash etc.)
```

---

## 10. Known Limitations

Documented limitations accepted for MVP. Each has a resolution path.

| Limitation | Impact | Resolution Trigger |
|---|---|---|
| Trial product limit is a soft race condition | Seller could create 11 products simultaneously | Team accounts feature |
| No Redis caching on product list | DB load increases linearly with active users | 200+ active users |
| Attribute type defaults to `text` (no `select` enforcement at MVP) | Free-text values, no option validation | Settings screen (post-MVP) |
| Absolute stock quantity (not delta) mitigated by optimistic lock | 409 error on concurrent update | Team accounts feature |
| `PATCH /stock` limited to simple products | Extra client logic needed | Acceptable UX tradeoff |
| No full-text search on product name | Partial match only via ILIKE | Post-MVP if needed |

---

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.0 | 2026-04-12 | Initial — all decisions agreed pre-build |

---

*This document is the source of truth for the Products module.*  
*Update when any design decision changes. Never change without team agreement.*  
*Parent: TECHNICAL_ARCHITECTURE.md*
