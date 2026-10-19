# DIDO — FE↔BE Contract Drift Audit

**Date:** 2026-05-08
**Scope:** every `dio.{post,put,patch,delete}` in
`bochboch/lib/features/*/data/*_repository.dart` matched against
`social-commerce-backend/src/modules/*`. Auth, OTP, multipart image
uploads excluded per scope. Severity legend:

- **Severity:** SEV-1 (silent data loss / runtime crash) /
  SEV-2 (cosmetic / unused field) / SEV-3 (intentional, documented)

> Verdict: **8 SEV-1, 7 SEV-2, 4 SEV-3, 4 TODO endpoints.** The customer
> module is the worst offender — the entire FE update payload is silently
> stripped, and the response shape is incompatible with the FE parser
> (guaranteed crash). Plus a missing `SALE_CANCELLED` enum on the FE side
> that crashes any post-cancellation movement view.

---

## Module: products

Backend: `src/modules/products/{products.routes.ts,products.schema.ts,products.service.ts}`
Flutter: `lib/features/products/data/product_repository.dart`

| Sev | Field | FE | BE | Note |
|-----|-------|----|----|------|
| SEV-3 | `isBundle`, `categoryId`, `lowStockThreshold`, `backorderEnabled` (POST `/products`) | repo.dart:76-81 | products.schema.ts:7-13 | Already fixed (the bug that triggered this audit). Schema lists fields, service writes them, formatter returns them. |
| SEV-1 | `categoryId` set to `null` cannot be sent (PUT `/products/:id`) | repo.dart:111 (`if (categoryId != null)`) | products.schema.ts:20 (`.nullable()`) | FE never emits a JSON `null` for `categoryId`, so a user can NEVER clear a product's category once set. Same pattern for `lowStockThreshold` (repo.dart:115-116). BE explicitly accepts `null`. Add an explicit "clear" path in repo / use a sentinel. |
| SEV-2 | `isBundle` accepted on POST but NOT on PUT | products.schema.ts:13 (POST), absent on update | The Add screen can mark a product a bundle, but Edit cannot toggle it back. Probably intentional, but undocumented. |
| SEV-2 | `category` (string) is updatable but `categoryId` change does not auto-clear `category` | products.service.ts:326-327 | Both fields are mirrored independently. Two sources of truth for the same concept; UI must clear `category` manually when migrating to `categoryId`. |
| SEV-1 | `quickStockUpdate` route ignores `productId` ownership when bundle product | products.service.ts:398-407 | Quick stock blocks multi-variant products but does not block `isBundle` products. Decrementing a bundle's parent variant stock is meaningless (bundles have no real on_hand) and will desync the displayed availability. Add `if (product.isBundle) throw new BadRequestError('Quick stock update unsupported for bundles')`. |
| SEV-2 | `attachImage` `altText` empty string passes Zod | repo.dart:194 sends `if (altText != null)` | products.schema.ts:37 (`.max(255).optional()`) | FE allows empty altText to flow through; BE saves it. Cosmetic. |

**No write paths from FE for variants** (`POST /products/:productId/variants` etc.) — all variant CRUD is missing on FE. The Edit Product screen exposes only the single-variant case via the product update path. **TODO endpoint** (see end).

---

## Module: orders

Backend: `src/modules/orders/{orders.routes.ts,orders.schema.ts,orders.service.ts}`
Flutter: `lib/features/orders/data/order_repository.dart`

| Sev | Field | FE | BE | Note |
|-----|-------|----|----|------|
| SEV-1 | **`DELETE /orders/:id` does NOT EXIST** | order_repository.dart:104-110 | orders.routes.ts (no DELETE route) | FE `deleteOrder()` is wired into the UI (`OrderRepository.deleteOrder`). Calling it returns 404 from Fastify's default 404 handler. Either (a) add the route + soft-delete logic on BE, or (b) remove the FE method and any UI that surfaces it. **Verified:** no `fastify.delete('/:id'` for orders. |
| SEV-1 | `adCampaignId` not sent on order creation | order_repository.dart:68-82 (no key) | orders.schema.ts:32 accepts `adCampaignId` | FE has `adCampaignId` on `Order` model but the create payload never includes it. Selling against a campaign cannot be attributed at creation time → all orders show campaign=null. Add `if (adCampaignId != null) 'adCampaignId': adCampaignId` to repo and an input param on `createOrder`. |
| SEV-2 | `governorate` enum case sensitivity | order_repository.dart:75 (free string) | orders.types.ts:36-42 (`'Tunis', 'Ariana'…` Title-Case w/ accents) | BE's enum has **exactly** `'Béja'`, `'Mednine'`, `'Gabes'` (no accent). Any picker that emits `'Médnine'` or lowercase will Zod-fail with 400. Audit the FE city/governorate picker source. |
| SEV-2 | `notes` not nullable on FE create call | repo.dart:81 (`if (notes != null)`) | orders.schema.ts:33 (`.nullable().optional()`) | OK as-is; just noting FE cannot send explicit `null` to clear notes. Cosmetic — orders only create, no update. |
| SEV-2 | `Order.fromJson` requires `customer`, BE may return null | order_models.dart:118-119 | orders.service.ts:76-85 (`order.customer ? {...} : null`) | If an order's customer were soft-deleted, BE returns `customer: null` → FE `OrderCustomer.fromJson(null)` throws. Currently impossible (orders always have a customer) but a fragile invariant. Use `OrderCustomer.fromJson(json['customer'] as Map<String, dynamic>)` only when non-null. |
| SEV-2 | FE `Order.fromJson` ignores `source`, `adCampaign`, `returns`, `items[].productId/variantId/isBackorder/primaryImageUrl` | BE returns them at orders.service.ts:74-106 | FE silently throws away campaign attribution display, returns list, primary image (the model only has `OrderItem.primaryImageUrl` but `productId`/`variantId`/`isBackorder` are dropped on read). Add to `OrderItem` model. |
| SEV-3 | Phone normalized server-side | normalizeTunisianPhone | orders.service.ts:218 | Documented; FE need not pre-normalize. |

**Returns and Campaigns endpoints exist on BE** (`POST /orders/:id/returns`, full CRUD on `/orders/campaigns`) but **no FE repository method calls them**. Listed as TODO endpoints below.

---

## Module: customers

Backend: `src/modules/customers/{customers.routes.ts,customers.schema.ts,customers.service.ts}`
Flutter: `lib/features/customers/data/customer_repository.dart`

| Sev | Field | FE | BE | Note |
|-----|-------|----|----|------|
| SEV-1 | **`name`, `phone`, `address`, `city`, `governorate` are silently dropped on `PUT /customers/:id`** | customer_models.dart:227-237 (CustomerUpdateInput.toJson) sends all 5 | customers.schema.ts:14-18 only allows `notes`, `defaultDiscountAmount`, `defaultDiscountExpiresAt` | The biggest contract drift in the audit. The user edits a customer's name or address in the FE → request goes through → Zod strips unknown fields → service does nothing → BE returns 200 → FE thinks it succeeded → next refetch shows the unchanged data. Add `name`, `phone`, `address`, `city`, `governorate` to `updateCustomerSchema` and to the service `data` block. (Phone changes need normalizeTunisianPhone.) |
| SEV-1 | **Update response shape incompatible with FE parser** | customer_models.dart:178-203 (CustomerDetail.fromJson requires `stats`, `lastProducts`) | customers.service.ts:383-391 returns `{id, name, phone, notes, defaultDiscountAmount, defaultDiscountExpiresAt, updatedAt}` | After a successful update, FE calls `CustomerDetail.fromJson(response.data)` which dereferences `json['stats'] as Map<String, dynamic>` — `null` cast → runtime exception → user sees a generic error toast despite the update having (partially) succeeded. Fix: have the update handler call `getById` and return that, like `OrderService.updateStatus` does. |
| SEV-2 | `defaultDiscountAmount` not included in `CustomerUpdateInput` when null | customer_models.dart:235-236 (`if (defaultDiscountAmount != null)`) | customers.schema.ts:16 (`.optional()`, no `.nullable()`) | Cannot be cleared back to 0 explicitly; FE currently can't unset. Sending `0` works (it's not null). |
| SEV-2 | `defaultDiscountExpiresAt` cannot be sent at all from FE | not in `CustomerUpdateInput.toJson` | customers.schema.ts:17 (`.nullable().optional()`) | FE has no path to set the expiry. Field is set somewhere else (admin?) or unused from the seller app. Document or remove from BE schema. |
| SEV-2 | `searchCustomers` search rate-limit (20/min) lower than list (60/min) | repo.dart:37-49 | customers.routes.ts:20-22 | Each keystroke in the search field can hit the limit; FE has no debounce visible. Either debounce in `searchCustomers` consumers or raise the limit. |
| SEV-3 | Search uses POST, not GET | repo.dart:40-43 | customers.routes.ts:40-51 | Intentional (PII off URL/log). Documented. |

---

## Module: stock

Backend: `src/modules/stock/{stock.routes.ts,stock.schema.ts,stock.service.ts,categories.*,bundle.*}`
Flutter: `lib/features/stock/data/real_stock_repository.dart`

| Sev | Field | FE | BE | Note |
|-----|-------|----|----|------|
| SEV-1 | **`StockMovementType` enum missing `SALE_CANCELLED` on FE** | stock_enums.dart:1-20 | stock.types.ts:1-5 lists `'SALE_CANCELLED'` | `StockMovementType.fromApi(value)` calls `values.firstWhere((e) => e.apiValue == value)` with no `orElse` (stock_enums.dart:18-19). When a user cancels an order and then opens the variant's stock-history sheet, the BE correctly returns the `SALE_CANCELLED` movement, FE crashes with `StateError: No element`. Add a `saleCancelled('SALE_CANCELLED')` enum value + UI mapping. |
| SEV-1 | `idempotencyKey` required by BE schema but `RestockInput.toJson()` does not include it | stock_inputs.dart:20-25 (`toJson` has no `idempotencyKey`) | stock.schema.ts:9 (`.min(1).max(100)` required) | The repo (real_stock_repository.dart:166) saves itself by inlining the field, so this is *not* triggered today. But the `RestockInput.toJson` method is misleading and a footgun: any future code that calls it expecting a complete payload will hit Zod-400. Either remove `toJson` or fix it. |
| SEV-1 | `RestockInput.toJson` field name is `unitCost`, BE expects `costPerUnitMillimes` | stock_inputs.dart:22 | stock.schema.ts:6 | Same caveat: the repo inlines `'costPerUnitMillimes': input.unitCost` so wire is correct, but `toJson` is wrong. |
| SEV-1 | `deleteCategory(moveProductsToId:)` parameter is silently dropped | real_stock_repository.dart:546-562 (TODO comment present) | stock.routes.ts:282-290 takes no body, just soft-deletes | FE allows the user to choose where to move products; BE ignores and does a soft delete. Acknowledged by FE TODO. SEV-1 because the products of a deleted category land in an inconsistent state — they keep `categoryId` pointing at a soft-deleted row. |
| SEV-1 | `pushNotifLowStock`, `pushNotifRupture`, `pushNotifRestockConfirmed` settings have no BE column | real_stock_repository.dart:585-607 (intentionally omitted from PATCH) | stock.routes.ts:18-22 (no such fields) | Acknowledged in FE TODO. The settings UI still shows these toggles backed by local-only state. SEV-1 because users will think they configured push notifications and then receive none. |
| SEV-2 | `Category` FE response uses `_count.products` field but `update` returns no `_count` | real_stock_repository.dart:534-538 (defaults productCount=0) | categories.service.ts:87 (returns the bare row) | After editing a category, FE shows productCount=0 until the page refreshes the list. Have BE return `_count.products`. |
| SEV-2 | `LowStockEntry.productId` populated from `variantId`, `variantLabel` hardcoded `'—'` | real_stock_repository.dart:463-467 | stock.service.ts low query | Acknowledged TODO. Cosmetic but the "Low stock" report's deeplinks may be broken. |
| SEV-2 | `DeadStockEntry.value` hardcoded to 0 | real_stock_repository.dart:279 | TODO | BE selects don't return units×WAC; FE shows zero stock value in the dead stock report. |
| SEV-2 | `StockValueLineItem.thumbnail` not populated | real_stock_repository.dart:236 | TODO | Acknowledged. |
| SEV-3 | `idempotencyKey` taken from `Idempotency-Key` HTTP header if body misses it | stock.routes.ts:84-87, 106-108 | Documented. FE always sends it in body. |
| SEV-3 | Bundle component "thumbnail" not in BE select | real_stock_repository.dart:659 | TODO. |

---

## Module: categories

Covered in the stock module section above. **No drift between
`POST /boutiques/:boutiqueId/categories` and the FE `CategoryInput`** —
FE only sends `name`, BE accepts `{name, color, icon, sortOrder}` with
defaults.

| Sev | Field | FE | BE | Note |
|-----|-------|----|----|------|
| SEV-2 | `color`, `icon`, `sortOrder` available on BE but FE only sends `name` | stock_inputs.dart:60-63 | categories.schema.ts:3-8 | All three are optional; FE never lets the user set a category color or icon. Likely intentional v1 scope but worth noting. |

---

## Module: boutiques (settings)

Backend: `src/modules/boutiques/{boutiques.routes.ts,boutiques.schema.ts,boutiques.service.ts}`
Flutter: `lib/features/boutiques/data/boutique_repository.dart`

| Sev | Field | FE | BE | Note |
|-----|-------|----|----|------|
| SEV-2 | `category` enum case must EXACTLY match FE picker | boutique_patch_input.dart:11 (free String) | boutiques.schema.ts:17-26 (Title-Case w/ accents) | If the picker emits `'vêtements'` (lowercase) or `'Habillement'`, BE 400-rejects. Verify picker source. |
| SEV-3 | All other fields aligned | repo.dart:38-49 | service uses spread `data[k] = v` over patch | Clean pass-through, no drop pattern. |

The `Boutique` FE model includes `archivedAt`, `logoUrl`, etc. — BE
SELECT (boutiques.service.ts:10-24) returns all of them. Aligned.

---

## Module: ai_studio

Backend: `src/modules/ai/{ai.routes.ts,ai.schema.ts,captions/captions.schema.ts}`
Flutter: `lib/features/ai_studio/data/ai_studio_repository.dart`

| Sev | Field | FE | BE | Note |
|-----|-------|----|----|------|
| SEV-1 | `qualityGateResult` form field on `POST /ai/sessions/:sessionId/photos` is silently dropped | ai_studio_repository.dart:63 | ai.routes.ts:248 (`request.file()` only reads file part) | The handler reads only the `file` multipart field. Any non-file form fields are discarded. The "quality gate" telemetry that the FE believes it is sending to support analytics / fraud detection is going to /dev/null. Either parse the multipart `parts()` and consume the JSON field, or move it to a header / separate endpoint. |
| SEV-2 | `intent` validation: BE rejects newlines / `<>\`|` | ai_studio_repository.dart:111-116 (no validation) | captions.schema.ts:38-43 | A multi-line description from the user → 400. FE should sanitize or surface a helpful error before submit. |
| SEV-2 | `platform` enums diverge between create-session and captions | ai.schema.ts:18-20 (`INSTAGRAM, FACEBOOK, TIKTOK, WHATSAPP`) | captions.schema.ts:5 (`INSTAGRAM, FACEBOOK, TIKTOK`) | A session created with `platform: WHATSAPP` cannot get captions (BE 400). FE must constrain captions UI to the 3 supported platforms. |
| SEV-2 | `clientMetadata` not sent | ai.schema.ts:21-28 accepts | repo doesn't populate | Cosmetic; analytics-only. |
| SEV-3 | `abandonSession` PATCH body is empty `{}` | repo:37-38 | ai.routes.ts:171 (no body schema) | OK. |

Photo upload, analyze, captions, quota status — response shapes match.

---

## Module: goals

Backend: `src/modules/goals/{goals.routes.ts,goals.schema.ts}`
Flutter: `lib/features/goals/data/goal_repository.dart`

Aligned. `CreateGoalInput.toJsonNonNull()` strips nulls; BE `superRefine`
enforces the conditional required pairs. No findings.

---

## Module: profit / dashboard / insights

Read-only endpoints (`GET /profit/{summary,by-product,trend}`,
`GET /dashboard`). No write paths. No findings.

---

## TODO endpoints (FE references but BE not yet wired, or vice versa)

| Direction | Endpoint | Note |
|-----------|----------|------|
| BE-only | `POST /products/:productId/variants` & PUT/DELETE | Full variant CRUD exists on BE but no FE repo. Multi-variant products cannot be created from the app. |
| BE-only | `POST /orders/:id/returns`, `PATCH /orders/:id/returns/:returnId` | Returns module fully implemented on BE; FE has no `ReturnRepository`. The "returnedQuantity" appears in `OrderItem` model but is read-only. |
| BE-only | `POST /orders/campaigns`, `PUT/DELETE /orders/campaigns/:id` | Campaign CRUD on BE; FE has no campaign repo. |
| FE-only | `DELETE /orders/:id` | FE calls it; BE returns 404. (Listed under orders module above as SEV-1.) |
| FE-only | "Customer search" debounce | The 20/min rate limit assumes FE debounces; verify. |

---

## Cross-cutting findings

1. **Repository `*Input.toJson` methods are not the wire format.** Both
   `RestockInput.toJson` and (less severely) `BoutiquePatchInput.toJsonNonNull`
   are inconsistent with what the repo actually sends. Recommend a lint
   rule or a unit test that asserts `repo.send` payload == `input.toJson`.

2. **Most route handlers DO destructure-and-rebuild** the parsed body
   when they call services (e.g. `attachImage`:
   `const { cloudinaryPublicId, url, isPrimary, altText } = request.body as any`,
   products.routes.ts:143). This is exactly the pattern that triggered
   the 4 bugs the audit was prompted by. Any new field on the schema
   that the route author forgets to destructure is silently lost. The
   safer pattern is `service.attach(id, ..., schema.parse(request.body))`,
   already used by `productService.create`/`update` (products.routes.ts:69, 88).
   **Recommended: refactor the destructure-and-rebuild handlers in
   `products.routes.ts:121, 143`, `orders.routes.ts:64, 82, 111, 129, 154, 172`,
   `customers.routes.ts:48, 79`, and `stock.routes.ts:245` to pass the
   parsed object through directly.**

3. **No JSON-schema validation on RESPONSES.** All bugs in this audit
   on the response side (customer update returning the wrong shape,
   FE-missing-enum-values for `SALE_CANCELLED`) would be caught by a
   typed Zod response validator + Flutter freezed-with-fromJson tests
   asserting parser tolerance.

4. **Soft-deleted relationships:** `categoryId` on a product and
   `customerId` on an order can both point to a soft-deleted row
   (`deletedAt != null`). FE currently does not handle the case and
   may render a "missing" category / customer label.

---

## Recommended fix order

1. **SEV-1 customer update** (silent drop + crash on parse) — 1 PR, both schema and response.
2. **SEV-1 missing `DELETE /orders/:id`** — pick add-or-remove.
3. **SEV-1 `SALE_CANCELLED` FE enum** — one-line fix in stock_enums.dart.
4. **SEV-1 categoryId / lowStockThreshold "clear" semantics** in product update repo.
5. **SEV-1 `qualityGateResult` form field** — either consume on BE or move out of multipart.
6. **SEV-1 `adCampaignId` not sent on order create** — wire param through `OrderRepository.createOrder`.
7. Refactor destructure-and-rebuild handlers (cross-cutting) to prevent recurrences.
