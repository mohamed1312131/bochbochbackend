# STOCK MODULE — DIDO

**Status:** 🟡 In progress — Static UI phase, recon complete
**Last updated:** 2026-05-01
**Owner:** Mechergui (vision) / Claude (technical)

---

## 0 — How to use this document

Single source of truth for the stock management module.

Update rules:
- Mark items ✅ once tested AND confirmed by Mechergui
- Mark items 🟡 when in progress
- Mark items ❌ when blocked or rejected
- Mark items ⏳ when planned but not started
- Never delete a decision — strike through and add new line below if changed
- Append every chunk completion to **section 12 Progress log**
- Reference files by exact path, no summaries

---

## 1 — Why this module exists

Tunisian IG/FB sellers lose money to invisible stock issues:

1. Overselling — promising customers products they don't have. #1 trust killer.
2. Where did stock go — physical count doesn't match memory, no audit trail.
3. Wrong profit math — restocks at different prices break "I make 25 TND per perfume" mental model.
4. Bestseller stockouts — no signal when fast-movers are about to run out.
5. Capital frozen in dead stock — invisible until someone does the math.
6. Returns mess up numbers — silent adjustments rot data.
7. Damaged stock disappears — never logged, count drifts forever.
8. Off-sale outflows — gifts to influencers, family, samples — invisible bleeding.

This module solves all 8 honestly. It is the wedge for the 29 TND/month price point.

PRD (`social-commerce-ai-app-prd.md`) and `TECHNICAL_ARCHITECTURE.md` remain authoritative.

---

## 2 — Scope locked for V1

### 2.1 What we ship

**Core stock engine:**

- [ ] Variant-level SKU model, scoped per boutique (single physical location)
- [ ] Multi-state inventory model: `on_hand`, `available`, `committed`, `backordered_qty`
- [ ] Atomic concurrency-safe decrements with idempotency keys on every mutation endpoint
- [ ] Full stock movement audit trail with reason codes, references, cost-at-time snapshots
- [ ] Movement types: `SALE`, `RETURN`, `ADJUSTMENT`, `RESTOCK`, `DAMAGE`, `THEFT`, `RECOUNT`, `INITIAL`, `BUNDLE_ASSEMBLY`, `MARKETING_GIFT`, `PERSONAL_USE`, `SAMPLE`
- [ ] Weighted Average Cost (WAC) recalculation on every restock
- [ ] Backorder support — opt-in per variant, separate `backordered_qty` field
- [ ] Bundle/kit products in **kit mode only** (assemble-on-order)
- [ ] Returns flow integration — must reverse both quantity and COGS
- [ ] Per-boutique category management (CRUD), products belong to one category
- [ ] Boutique-level default low-stock threshold + per-variant override
- [ ] Multi-boutique scoping enforced by server JWT (client doesn't see `boutique_id`)

**Workflows the seller triggers:**

- [ ] Restock workflow with WAC update
- [ ] Stock adjustment with mandatory reason (8 reasons)
- [ ] Optional photo on adjustment

**Visibility surfaces:**

- [ ] Product detail "Historique" tab (filterable, CSV export)
- [ ] Per-variant low-stock threshold + push notification on newly-crossed
- [ ] Stock value report in Stats screen
- [ ] Dead-stock report (60+ days configurable)
- [ ] Shrinkage report
- [ ] Off-sale outflow report ("Sortie hors-vente")
- [ ] Best-sellers + slow-movers cards in Stats
- [ ] Stock state tooltip sheet (4-state with order links)

### 2.2 What we explicitly cut from V1

Multi-location warehouses + transfers · Manager-approval · Multi-currency PO · Formal PO entity · Cycle counts · Velocity-based reorder · Lot/batch · Serial numbers · Pre-order workflow · Reservation TTL · Bluetooth scanner · Camera barcode · Slack/email notifications · Mobile offline mode · Bin/sub-location · QuickBooks/Xero · API + webhooks · Bulk batch UI · CSV import · Custom fields · Multi-level BOM · Voice memo · Landed cost · ABC/aging.

### 2.3 V2 candidates

CSV import · Velocity-based reorder · Landed cost (Tunisian importers) · Pre-order workflow · AI restock suggestions · Per-influencer tracking · Profit per channel · ABC/aging · Voice memo · Pre-built BOM.

---

## 3 — Architecture decisions (locked)

### 3.1 Backend

| Decision | Choice | Rationale |
|---|---|---|
| Stock state model | 4 states: `on_hand`, `available`, `committed`, `backordered_qty` | No reserved/incoming in V1 |
| Concurrency | Atomic SQL conditional decrements | Survives flash sales |
| Idempotency | UUID key on every mutation endpoint | Mobile retry on 3G |
| Cost method | WAC only | Covers 80%+ |
| Cost preservation | `unit_cost_at_time` on every movement | Historical accuracy |
| WAC update | Update `cost_price` on variant after restock | Faster reads |
| Bundle math | Components decrement at fulfillment in single TX | Transactional safety |
| Negative stock | Never. `backordered_qty` separate field | Accounting integrity |
| Multi-boutique scoping | Server-side via JWT (client doesn't carry `boutique_id`) | Existing pattern |
| Audit retention | Plan partitioning at 6 months | Volume-driven |
| CSV import | Deferred V2 | Manual onboarding |

### 3.2 Frontend

| Decision | Choice | Rationale |
|---|---|---|
| Static-first build | All screens with mock data, then backend | Avoid rework |
| Design system | Extend existing `lib/core/constants/*` ThemeExtensions with new FLUTTER_SPEC tokens; do NOT create parallel system | Single source of token truth |
| Shared widgets | Extract inlined patterns before reuse | Recon found 14 missing reusables |
| Product list pattern | Existing `ProductListScreen` (YSL-style 2-col grid) — extend with filter chips + status badges, do NOT replace with list | Match existing UX |
| Movement type → UI `kind` mapping | Decide during chunk 5 (Historique) | Resolve when we render |
| Categories | Migrate free-text → managed `Category` entity, auto-convert existing on first launch | Free-text rots data |
| l10n | Match existing inline French; do NOT extend `app_fr.arb` for stock module | Match codebase |
| Bottom nav | Keep 5 tabs as-is. Stock entered via Product detail / Home tile / Stats / Settings | No nav slot needed |
| Drift tables for stock | None in V1. Online-only matches existing pattern. | No outbox infra exists |
| Photo upload | Reuse existing `/images/upload` pattern | DRY |

### 3.3 Cross-cutting

| Decision | Choice |
|---|---|
| Language | French inline (matches codebase). No Derja in shell. AI module exempt. |
| Currency | TND only V1 |
| Money storage | Millimes (× 1000) |
| Push notifications | Firebase FCM (existing) |

---

## 4 — Existing code map (recon findings)

### 4.1 Reusable as-is

| Need | Existing file | Notes |
|---|---|---|
| Tokens (colors, typography, spacing, radius, shadows, motion) | `lib/core/constants/{app_colors, app_typography, app_spacing, app_border_radius, app_shadows, app_motion}.dart` | All ThemeExtension-based. Add new FLUTTER_SPEC tokens as additions. |
| Theme access | `lib/core/theme/app_theme_extension.dart` | `context.colors`, `context.typography`, etc. |
| Primary/secondary/destructive button | `lib/shared/widgets/dido_button.dart` | `DidoButton.primary/.secondary/.destructive` |
| Stock count chip | `lib/shared/widgets/stock_chip.dart` | `StockChip(stock, compact)` |
| Order status badge | `lib/shared/widgets/status_badge.dart` | For SALE references |
| Customer segment chip | `lib/shared/widgets/segment_chip.dart` | Not used by stock module |
| API client | `lib/core/api/dio_client.dart` + `auth_interceptor.dart` | Existing |
| API endpoints | `lib/core/api/api_endpoints.dart` | Add new `// ── Stock ──` block |
| Optimistic locking pattern | `ProductVariant.updatedAt` + `PATCH /products/:id/stock` | Replicate for new endpoints |
| Returns hook | `OrderItem.returnedQuantity` | On model, server-side write needed |
| Low stock data | `DashboardAlerts.lowStockProducts` | Wired to home dashboard |
| Number/currency format | `lib/core/utils/millimes_formatter.dart` | `fr_TN` locale |
| Date format | `lib/core/utils/date_formatter.dart` | French inline |

### 4.2 Inlined patterns to extract before stock build

These exist as inline copies. Extracting is part of chunk 1 — otherwise we'd be writing fourth/fifth copies.

| Pattern | Inlined where | Extract to |
|---|---|---|
| Card container (surface1 + border1 + radiusCard) | customers, orders, stats, settings — 8+ copies | `lib/shared/widgets/dido_card.dart` |
| Input field (`_AuthField` / `_CardField`) | auth, onboarding, products, customers, orders — 6+ copies | `lib/shared/widgets/dido_input.dart` |
| Avatar circle (boutique/customer initials) | settings, customer_list, customer_detail, order_detail — 4+ copies | `lib/shared/widgets/dido_avatar.dart` |
| List row (avatar + title + subtitle + amount + chevron) | customers, settings — 2 copies, plus stock needs it | `lib/shared/widgets/dido_list_row.dart` |
| Skeleton shimmer | every loading state | `lib/shared/widgets/dido_skeleton.dart` |
| Bottom sheet shell with drag handle | onboarding, customer detail, goals — direct `showModalBottomSheet` | `lib/shared/widgets/dido_bottom_sheet.dart` |
| Tab strip with underline | orders, stats — 2 copies | `lib/shared/widgets/dido_tab_strip.dart` |
| Filter chip (selected solid / unselected outline) | onboarding, customers — 2 copies | `lib/shared/widgets/dido_filter_chip.dart` |
| Toggle switch (Cupertino with fg1 active) | settings inline | `lib/shared/widgets/dido_toggle.dart` |
| Segmented control | onboarding, stats — 2 inline | `lib/shared/widgets/dido_segmented.dart` |
| FAB | products list, orders list — 2 copies | `lib/shared/widgets/dido_fab.dart` |
| Attention strip (coral-tint card + CTA) | home_screen | `lib/shared/widgets/dido_attention_strip.dart` |
| `_ScaleTap` press wrapper | 10+ inlined copies, flagged as TODO | `lib/shared/widgets/dido_scale_tap.dart` |

### 4.3 New stock-specific widgets (chunk 1)

In `lib/features/stock/presentation/widgets/`.

| Widget | Purpose | FLUTTER_SPEC ref |
|---|---|---|
| `StockQuantityStepper` | -/+ buttons + center input | §6.3 |
| `StockSheetProductRow` | thumb + name + sub | §6.2 |
| `StockReasonRadioList` | bordered list with radio rows | §6.6 |
| `StockHistoryRow` | icon circle + delta + sub + before→after | §6.15 |
| `StockStateRow` | label + big number + description + optional sub-list | §6.16 |
| `StockSortiePertesMiniCard` | key-value table with total row | §6.13 |
| `StockDeadStockCard` | thumb + meta + dual action buttons | §6.14 |
| `StockPhotoButton` | dashed border + icon | §6.17 |
| `StockSettingsBackorderCard` | inline title/sub with toggle | §6.19 |

### 4.4 New tokens to add to existing ThemeExtensions

In `lib/core/constants/app_typography.dart`, add to `AppTextStyles`:

| Token | Spec | Applied where |
|---|---|---|
| `display` | 36/40/700/-0.02em | Stats hero number |
| `h1Product` | 22/26/700/-0.01em | Product hero name on Historique |
| `tileNum` | 28/32/700/-0.02em | Stock-state row big numbers |
| `delta` | 17/22/700/0 | History row delta (+10, -1) |
| `bodyMdNum` | 15/20/600/0 | List item value, mini-card values |
| `smallMd` | 13/18/500/0 | Filter chip, segmented label |
| `boutiqueMono` | 12/12/700/0 | Single-letter avatar |
| `statusBar` | 15/20/590/0 | Phone status bar |

In `lib/core/constants/app_shadows.dart`, add:

| Token | Definition |
|---|---|
| `shadowSheet` | `0 -8px 32px rgba(10,10,10,0.12)` |
| `shadowSegmentedThumb` | `0 1px 2px rgba(0,0,0,0.05)` |
| `shadowToggle` | `0 1px 3px rgba(0,0,0,0.2)` |

`radiusSheet` already exists — apply via component property to top corners only.

### 4.5 Routing additions to `lib/router.dart`

Top-level (not in ShellRoute):

| Route | Screen | Reachable from |
|---|---|---|
| `/stock/low` | `LowStockListScreen` | Home `STOCK FAIBLE` tile, low-stock attention strip |
| `/stock/dead` | `DeadStockListScreen` | Stats "Voir tous" |
| `/stock/shrinkage` | `ShrinkageScreen` | Stats Pertes card |
| `/stock/settings` | `StockSettingsScreen` | Settings entry |
| `/categories` | `CategoriesManagementScreen` | Settings entry |

Bottom sheets push from parent — no routes.

### 4.6 Existing model fields to extend

**`ProductVariant` (`lib/features/products/domain/product_models.dart`)** — add:
- `availableQuantity: int`
- `committedQuantity: int`
- `backorderedQuantity: int`
- `lowStockThreshold: int?` (nullable, falls back to boutique default)
- `backorderEnabled: bool`
- Keep `stockQuantity` getter as derivation from new fields for backward compat

**`Product`** — add:
- `isBundle: bool`
- `categoryId: String?` (FK reference, replaces free-text `category` over migration)

**`OrderItem`** — no changes; `returnedQuantity` already exists.

### 4.7 Existing wiring to repurpose

- Home `STOCK FAIBLE` tile in `home_screen.dart` currently routes to `/products` — change to `/stock/low`
- `DashboardAlerts.lowStockProducts` payload powers Low Stock view directly — no new endpoint
- After order create/update, invalidate `productListProvider` AND new `lowStockProvider`
- Image upload pattern from `ProductRepository.uploadImage()` → reuse for adjustment photos via new `StockRepository.uploadAdjustmentPhoto()`

---

## 5 — Frontend implementation plan

### 5.1 Surfaces to build

**8 dedicated stock screens (FLUTTER_SPEC.md authoritative):**

- [ ] Surface 1 — Restocker bottom sheet
- [ ] Surface 2 — Ajuster le stock bottom sheet
- [ ] Surface 3 — État du stock bottom sheet
- [ ] Surface 4 — Détail produit Historique tab (extends `product_detail_screen.dart`)
- [ ] Surface 5 — Stats / Valeur du stock + Top ventes + Produits lents (extends `stats_screen.dart`)
- [ ] Surface 6 — Produits qui dorment sub-screen
- [ ] Surface 7 — Pertes & sorties hors-vente sub-screen with two tabs
- [ ] Surface 8 — Stock & Alertes settings screen

**7 modifications to existing screens:**

- [ ] `product_detail_screen.dart` — Stock tab restructure with multi-state variant card
- [ ] `add_product_screen.dart` + `edit_product_screen.dart` — Seuil d'alerte field, Backorder toggle, Catégorie dropdown (replaces free-text)
- [ ] `add_product_screen.dart` — Pack/Kit type toggle leading to bundle creation
- [ ] New `BundleCreationScreen` (reachable from add product flow)
- [ ] `home_screen.dart` — STOCK FAIBLE tile route to `/stock/low`
- [ ] `LowStockListScreen` (new, /stock/low)
- [ ] `product_list_screen.dart` — filter chips (Toutes / En rupture / Bientôt en rupture)
- [ ] `add_order_screen.dart` + `product_picker_sheet.dart` — stock-aware autocomplete + backorder confirmation
- [ ] `CategoriesManagementScreen` (new, /categories) reachable from Settings

### 5.2 Build order — chunk plan

Each chunk verified by Mechergui before next. Each ~200-400 lines of changes.

**Chunk 1 — Foundation: extract inlined widgets + new stock widgets + new tokens**
- Add new tokens to `app_typography.dart` and `app_shadows.dart`
- Extract 13 inlined patterns into `lib/shared/widgets/dido_*.dart`
- Create 9 stock-specific widgets in `lib/features/stock/presentation/widgets/`
- All static, all renderable in a widgetbook-style demo screen
- **Deliverable:** `lib/features/stock/presentation/screens/_widget_demo_screen.dart`

**Chunk 2 — Stock feature scaffold + mock data**
- `lib/features/stock/data/stock_repository.dart` (interface + mock impl)
- `lib/features/stock/domain/stock_models.dart`
- `lib/features/stock/presentation/providers/stock_provider.dart`
- `lib/features/stock/data/mock_data.dart`
- All Riverpod providers return mock data via `Future.delayed(const Duration(milliseconds: 300))`

**Chunk 3 — Bottom sheets**
- Restocker, Ajuster, État du stock
- Wire to mock data
- Trigger from temporary buttons on demo screen

**Chunk 4 — Product detail tabs**
- Restructure `product_detail_screen.dart` to host tabs (Détails / Stock / Historique)
- Stock tab: multi-state variant card with Restocker/Ajuster buttons
- Historique tab: filter chips + section-grouped history rows + Exporter CSV

**Chunk 5 — Stats screen additions**
- Extend `stats_screen.dart` with Valeur du stock section
- Top ventes + Produits lents cards
- Sortie hors-vente + Pertes mini-cards
- "Voir tous" links to Dead-stock + Pertes sub-screens

**Chunk 6 — Sub-screens**
- `DeadStockListScreen` (/stock/dead)
- `ShrinkageScreen` (/stock/shrinkage) with Pertes / Sorties hors-vente tabs
- `LowStockListScreen` (/stock/low)

**Chunk 7 — Settings + Categories**
- `StockSettingsScreen` (/stock/settings)
- `CategoriesManagementScreen` (/categories)
- Add entries to existing settings screen

**Chunk 8 — Existing screen modifications**
- `add_product_screen.dart` + `edit_product_screen.dart` — Seuil/Backorder/Category
- Pack/Kit toggle on add product → BundleCreationScreen
- `BundleCreationScreen` (component picker reuses `product_picker_sheet.dart` pattern)
- `product_list_screen.dart` filter chips
- `add_order_screen.dart` stock-aware autocomplete + backorder confirmation
- `home_screen.dart` STOCK FAIBLE tile route

**Chunk 9 — Mock data polish + walkthrough**
- All providers return realistic, internally-consistent mock data
- Empty + loading + error states for every screen
- Mechergui walkthrough confirmation

**Chunk 10 — Backend phase begins** (only after chunk 9 confirmed)

### 5.3 Mock data strategy

- Single `lib/features/stock/data/mock_data.dart`
- Internally consistent: movements sum to current stock per variant; restocks update WAC math correctly; low-stock items match threshold + current stock; dead-stock items have `last_sold_at` > 60 days ago
- 2 boutiques × 6 products × 1-3 variants × 30+ movements over 60 days
- 5 categories per boutique
- Mock latency: 300ms via `Future.delayed`
- Mocks deleted in one commit when backend integration starts
- No mock-shaped types leak into domain models

---

## 6 — Backend implementation plan (post-UI)

### 6.1 Database migrations

**New tables:**

- [ ] `stock_movements` — id, boutique_id, product_id, variant_id, type, reason_code, qty_delta, qty_before, qty_after, unit_cost_at_time, reference_type, reference_id, actor_user_id, photo_url, notes, idempotency_key (UNIQUE), created_at
- [ ] `bundle_components` — bundle_product_id, component_variant_id, qty_per_bundle, boutique_id
- [ ] `categories` — id, boutique_id, name, created_at, updated_at, UNIQUE(boutique_id, name)
- [ ] `boutique_stock_settings` — boutique_id (PK), default_low_stock_threshold, default_dormant_days, default_backorder_enabled, push_notif_low_stock, push_notif_rupture, push_notif_restock_confirmed

**Modifications to existing tables:**

- [ ] `product_variants` — split `stock_quantity` into `available_qty`, `committed_qty`; add `backordered_qty`, `low_stock_threshold`, `backorder_enabled`, `last_sold_at` (indexed)
- [ ] `products` — add `is_bundle`, `category_id` (FK nullable); migrate existing free-text `category` strings → managed `categories` rows per boutique

### 6.2 Service layer

- [ ] `StockMovementService` — single source of truth for stock mutations. Atomic TX. Idempotency check. WAC recalc hooks.
- [ ] `RestockService` — wraps StockMovementService, computes WAC, updates variant cost_price
- [ ] `AdjustmentService` — wraps StockMovementService, validates reason, optional photo
- [ ] `BundleService` — bundle availability, BUNDLE_ASSEMBLY at fulfillment
- [ ] `StockReportService` — value, dead-stock, shrinkage, off-sale outflow, bestsellers, slow-movers
- [ ] `LowStockNotificationService` — newly-crossed threshold + FCM
- [ ] `CategoryService` — CRUD + product reassignment on delete

### 6.3 API endpoints

- [ ] `POST /api/v1/variants/:id/restock` — Idempotency-Key header
- [ ] `POST /api/v1/variants/:id/adjust` — Idempotency-Key header
- [ ] `GET /api/v1/variants/:id/movements` — cursor pagination, filters, CSV export
- [ ] `GET /api/v1/variants/:id/stock-state` — 4-state snapshot + committed orders
- [ ] `GET /api/v1/boutiques/:id/stock/value`
- [ ] `GET /api/v1/boutiques/:id/stock/shrinkage`
- [ ] `GET /api/v1/boutiques/:id/stock/off-sale-outflow`
- [ ] `GET /api/v1/boutiques/:id/stock/bestsellers`
- [ ] `GET /api/v1/boutiques/:id/stock/slow-movers`
- [ ] `GET /api/v1/boutiques/:id/categories` + `POST` + `PATCH` + `DELETE`
- [ ] `GET /api/v1/boutiques/:id/stock-settings` + `PATCH`
- [ ] Bundle endpoints under `/api/v1/products/:id/components`

**Existing `PATCH /products/:id/stock`** — keep for backward compat with deprecation header. Replaced by explicit adjust flow.

### 6.4 Order module integration

- [ ] Order create writes SALE movement, decrements `available_qty`, increments `committed_qty`
- [ ] Order create checks `available_qty`; if insufficient + backorder disabled → 422
- [ ] Order fulfillment decrements `on_hand` and `committed_qty`
- [ ] Order return writes RETURN movement, restores `on_hand` + `available_qty`, reverses COGS via existing `OrderItem.returnedQuantity`
- [ ] Order cancellation releases `committed_qty` → `available_qty`

**Recon flagged:** order creation today does NOT call any stock endpoint from the client — server is presumed to handle decrement. Verify backend behavior in chunk 10.

### 6.5 Background jobs

- [ ] Hourly cron: detect newly-crossed low-stock thresholds, dispatch FCM
- [ ] On-demand: dead-stock query (compute from `last_sold_at`)
- [ ] No retention/partitioning V1 — re-evaluate at 6 months

---

## 7 — Open dependencies

### 7.1 Awaiting

- [ ] Sorties hors-vente tab mockup variant
- [ ] Best-sellers + Produits lents Stats section mockup

### 7.2 Decisions deferred to Flutter implementation

- [ ] Backend movement types → FLUTTER_SPEC `kind` enum mapping (12 → 4 visual kinds)
- [ ] WAC helper line on Restocker — client-side compute from variant `cost_price` field
- [ ] État du stock sheet — embed committed orders inline vs. separate fetch

### 7.3 Decisions deferred to backend phase

- [ ] Migration path: existing `stock_quantity` → `available_qty` + `committed_qty` + `backordered_qty`
- [ ] Migration path: existing free-text `category` → managed `categories` table per boutique
- [ ] Verify existing returns flow writes anything stock-related
- [ ] Photo upload bucket: reuse existing image upload or new

---

## 8 — Verification gates

### 8.1 Before backend phase starts

- All 15 surfaces have static Flutter screens rendering with mock data
- Every screen reachable via app navigation
- Mechergui clicks through all surfaces and confirms
- All 8 seller problems traceable visually through UI
- No mock types leak into domain models
- All extracted shared widgets pass widgetbook demo

### 8.2 Before module ships to users

- 100 concurrent SALE mutations on same variant produce correct final stock with zero overselling
- Idempotency replay: identical response, no double-decrement
- Returns reverse qty + COGS verifiably
- Bundle decrement transactional — partial failures don't corrupt
- Multi-boutique isolation: queries from boutique A return zero rows from boutique B
- WAC math validated against hand calc across 5 restock scenarios
- Push notifications fire only on newly-crossed thresholds
- CSV export round-trips through Excel cleanly (French accents, TND amounts)
- All 12 movement types render correctly in Historique tab
- Audit trail filters work end-to-end
- Dead-stock query under 200ms with 1000 products

---

## 9 — Risks and known unknowns

| Risk | Mitigation |
|---|---|
| Seller doesn't log sales fast enough → data rots | Orders module log-a-sale ≤15 sec (separate work) |
| Unbounded `stock_movements` growth | Plan partitioning at 6 months |
| WAC race: concurrent restock + sale | Row lock during restock TX |
| CSV import deferred → onboarding friction at 50+ products | Track churn signal |
| Existing orders may not write to `stock_movements` | Verify in chunk 10 |
| 12 movement types vs 4 visual `kind`s | Group at render time |
| `boutique_id` missed on a new table → data leak | Code review + integration test per table |
| Bundle component deleted while bundle exists | Soft-delete components, mark bundle inactive |
| Migration of existing `stock_quantity` field | Dual-write window during deploy |
| Existing stock writes use `PATCH /products/:id/stock` | Keep compatible, deprecate via header |

---

## 10 — File structure to be created

```
lib/features/stock/
├── data/
│   ├── stock_repository.dart
│   └── mock_data.dart                     # deleted in chunk 10
├── domain/
│   ├── stock_models.dart
│   ├── stock_movement.dart
│   ├── stock_state.dart
│   ├── stock_reason.dart
│   ├── category.dart
│   ├── bundle.dart
│   └── boutique_stock_settings.dart
└── presentation/
    ├── providers/
    │   └── stock_provider.dart
    ├── screens/
    │   ├── low_stock_list_screen.dart
    │   ├── dead_stock_list_screen.dart
    │   ├── shrinkage_screen.dart
    │   ├── stock_settings_screen.dart
    │   ├── categories_management_screen.dart
    │   ├── bundle_creation_screen.dart
    │   └── _widget_demo_screen.dart       # deleted in chunk 9
    ├── sheets/
    │   ├── restock_sheet.dart
    │   ├── adjust_stock_sheet.dart
    │   └── stock_state_sheet.dart
    └── widgets/
        ├── stock_quantity_stepper.dart
        ├── stock_sheet_product_row.dart
        ├── stock_reason_radio_list.dart
        ├── stock_history_row.dart
        ├── stock_state_row.dart
        ├── stock_sortie_pertes_card.dart
        ├── stock_dead_stock_card.dart
        ├── stock_photo_button.dart
        └── stock_settings_backorder_card.dart

lib/shared/widgets/
├── dido_button.dart                       # exists
├── stock_chip.dart                        # exists
├── status_badge.dart                      # exists
├── segment_chip.dart                      # exists
├── dido_card.dart                         # NEW chunk 1
├── dido_input.dart                        # NEW chunk 1
├── dido_avatar.dart                       # NEW chunk 1
├── dido_list_row.dart                     # NEW chunk 1
├── dido_skeleton.dart                     # NEW chunk 1
├── dido_bottom_sheet.dart                 # NEW chunk 1
├── dido_tab_strip.dart                    # NEW chunk 1
├── dido_filter_chip.dart                  # NEW chunk 1
├── dido_toggle.dart                       # NEW chunk 1
├── dido_segmented.dart                    # NEW chunk 1
├── dido_fab.dart                          # NEW chunk 1
├── dido_attention_strip.dart              # NEW chunk 1
└── dido_scale_tap.dart                    # NEW chunk 1
```

---

## 11 — Related documents

- `social-commerce-ai-app-prd.md`
- `TECHNICAL_ARCHITECTURE.md`
- `FLUTTER_SPEC.md` (inventory screens, 8 surfaces)
- `DESIGN_TOKENS.md` (non-inventory screens)
- `PRODUCTS_MODULE.md`
- `ORDERS_MODULE.md`
- `CUSTOMERS_MODULE.md`
- `AUTH_MODULE.md`

---

## 12 — Progress log

| Date | Phase | Shipped | Confirmed by |
|---|---|---|---|
| 2026-05-01 | Planning | Scope locked, FLUTTER_SPEC.md received, this doc created | Mechergui |
| 2026-05-01 | Recon | Existing codebase mapped, file paths identified, reuse plan locked | Mechergui |

---

**End of document. All updates append-only or strike-through. Never silently overwrite.**
