# DIDO — Product Specification v1.0

**App Name:** DIDO
**Tagline:** L'application qui gère ta boutique sociale
**Version:** 1.0 (Tunisia-focused launch)
**Date:** April 27, 2026
**Status:** Source of Truth — supersedes `social-commerce-ai-app-prd.md`
**Parent Document:** `TECHNICAL_ARCHITECTURE.md`
**Priority Order:** UX → Performance → Quality → Security

---

## 0. Document Status

This document is the **product source of truth** for DIDO v1. It supersedes any conflicting decisions in:
- `social-commerce-ai-app-prd.md` (legacy AI-focused PRD)
- `AI_MODULE.md`, `AI_CAPTION_IMAGE_FLOW.md`, `AI_MODULE_BACKEND_STEP8.md` (deferred to v2+)

Where this document contradicts older specs, this document wins. Older module specs (`PRODUCTS_MODULE.md`, `ORDERS_MODULE.md`, `CUSTOMERS_MODULE.md`, `AUTH_MODULE.md`) remain authoritative for their technical implementation details unless explicitly overridden here.

---

## 1. Vision

DIDO is the operating system for a Tunisian social commerce seller's business. It replaces Excel sheets, paper notebooks, and mental tracking with one mobile-first app that helps sellers **manage their boutique, guide their daily decisions, and grow their business**.

v1 is built **exclusively for the Tunisian market**. International expansion (MENA, then worldwide) is a planned future major version (v2.0+) and will require deliberate architecture work at that time. Tunisia-specific assumptions in v1 (TND currency, Tunisian phone format, Tunisian tax rates, Tunisian couriers, French as primary language) are intentional, not future-proofed.

**v1 ships without AI features and without third-party platform integrations** (Meta, WhatsApp Business API, Instagram Graph API). These are deferred to post-launch versions based on validated user demand and proven product-market fit. AI infrastructure code that exists in the current codebase is hidden behind feature flags and not exposed to users.

---

## 2. Target User

### Primary Persona: Amira (The Hustler)
- 27 years old, Tunis, sells fashion via Instagram and Facebook
- 40-60 orders/month, 3,000-5,000 TND/month revenue
- Pain points: doesn't know real profit, tracks orders in a notebook, runs out of bestsellers, no system for follow-ups
- Tech: smartphone-first, mixes Arabic (Derja) and French in conversation
- Pays with: local Tunisian bank card (Carte Technologique) or e-Dinar

### Secondary Persona: Karim (The Side Hustler)
- 32, Sfax, sells electronics via Facebook
- 15-30 orders/month, 1,500-2,500 TND/month
- Pain: limited time, forgets to restock, profit calculations off
- Tech: mobile-first

### What DIDO is NOT for (v1)
- Sellers outside Tunisia
- Sellers needing English-only or Arabic-only UI (French is primary; Arabic + English added in v1.x via i18n drop-in)
- Service-based businesses (appointments, classes — physical goods only)
- Sellers who need full e-commerce storefronts (no public-facing storefront in v1)

---

## 3. Pricing & Plans

### Plans
| Plan | Price | Boutiques | Trial |
|---|---|---|---|
| Free Trial | 0 TND | 1 | 30 days |
| Standard | 29 TND/month | 1 | After trial |
| Premium | TBD (planned ~69 TND/month) | Up to 5 | After trial |

**Premium plan composition is decided in a separate dedicated discussion.** v1 ships with Standard plan fully functional. Premium tier shell exists in the system (multi-boutique unlock, "Move entity to another boutique" feature gating, etc.) but final premium-only feature list and exact pricing are pending.

### Lifecycle
- **Trial → Active:** subscription begins on payment
- **Active:** full access
- **Soft-locked:** 5-day grace period after failed payment (read-only access)
- **Suspended:** account locked until payment resolved
- **Soft-deleted:** 90-day retention before purge

### Payment Providers (Tunisia v1)
- Paymee (primary)
- D17 (secondary)
- Konnect (alternative)

All three integrated with webhook signature verification and idempotency via `provider_event_id` UNIQUE constraint.

---

## 4. Internationalization (i18n)

### v1 Approach
- **i18n infrastructure built into Flutter from day one** (`.arb` files, locale detection, RTL-ready layouts)
- **French translations only ship in v1**
- Arabic and English translations added in v1.x by dropping in `.arb` files — **zero code changes required**

### Language Settings
- User selects app language from Settings: French (default), Arabic, English (when available)
- Selection persists locally and on user profile
- App UI updates immediately

### PDFs are Always French
- Facture PDFs, Bon de livraison PDFs are **always rendered in French**
- This is independent of the user's app language preference
- Rationale: Tunisian businesses use French for formal documents; renders consistent professional output regardless of UI language

### What's NOT Internationalized in v1
- Currency (TND only)
- Phone format (8-digit Tunisian, +216 implicit)
- Tax rates (Tunisian TVA only)
- Couriers (Tunisian list only)
- Payment providers (Tunisian only)
- SMS routing (InfoBip Tunisia)

---

## 5. Architecture: Multi-Boutique

### Concept
A single user account can manage multiple boutiques. Each boutique is a fully separate business with its own products, orders, customers, stock, branding, and analytics. Multi-boutique is gated to the Premium plan (up to 5 boutiques).

### Subscription Gating
- Standard plan: 1 boutique max
- Premium plan: up to 5 boutiques
- Schema supports unlimited boutiques per user; UI/middleware enforces plan limits
- Downgrade from Premium to Standard: oldest boutiques auto-archive (user picks which one to keep active)

### Switcher UX
- **Top-bar dropdown always visible on every screen**
- Shows current boutique name + logo
- Tap → list of user's boutiques + "+ Nouvelle boutique" (if Premium and slots available)
- Tap a boutique → app state resets, all data reloads for new boutique context
- Visual indicator (color band or initial badge) makes current boutique unambiguous to prevent cross-boutique mistakes

### Data Isolation Rules
**Shared at user level (across all boutiques):**
- Email, password, phone (auth)
- User profile (name, language preference)
- Subscription/billing
- FCM push tokens
- App-wide settings (theme, notification preferences)

**Isolated per boutique:**
- Products, orders, customers, stock, stock movements
- Goals
- Profit tracker data
- Branding (name, logo, color, address, MF if applicable)
- Facture settings (numbering, footer message, TVA settings)
- Bon de livraison settings (default sender info, default service options)
- Categorization (what the boutique sells)

### Customer Database Scope
**Customers are separate per boutique.** If the same person buys from both Boutique A and Boutique B, they exist as two separate customer records. Each boutique is treated as a separate business. Cross-boutique customer view is a deferred v2 feature.

### Cross-Boutique Aggregation
**v1: strict isolation.** Every screen always shows ONE boutique's data. No combined views. Switcher is the only way to see another boutique.

**Deferred to post-v1:** combined "Insights" page showing aggregated analytics across all boutiques. To be built after the v1 app is complete.

### Boutique Lifecycle
- **Create:** Premium users tap "+ Nouvelle boutique" in switcher → quick form (name, what you sell, city, optional logo, optional brand color)
- **Archive:** boutique hidden from switcher, all data preserved
- **Restore:** archived boutique can be unarchived within 90 days
- **Purge:** after 90 days archived, hard-deleted by cron job

### Move Entity to Another Boutique (Premium feature)
Premium users can move products, customers, or orders from one boutique to another. Each move creates an audit trail entry. Useful when a seller accidentally adds something to the wrong boutique.

### Schema Migration (Phase 0)
This must happen **before any other v1 work** because every existing entity needs `boutique_id`:
- New `boutiques` table at top of hierarchy
- Add `boutique_id` foreign key to: products, orders, customers, stock_movements, goals, ad_campaigns, facture_settings, bl_settings, customer notes (existing field), variants (via product), order_items (via order), product_images (via product)
- Backfill: each existing user gets one default boutique; their existing entities are linked to it
- All queries gain `WHERE boutique_id = ?` filter
- `boutique_id` derived from authenticated session context, never sent by client (security: prevents cross-boutique data access)

---

## 6. Onboarding

### Trigger
After successful signup (email/password, Google OAuth, or phone OTP) and email verification, before first home screen access.

### Step 1 (Mandatory): Boutique Setup
**Required fields:**
- Boutique name
- What you sell (chip selector: Vêtements, Accessoires, Beauté, Alimentation, Électronique, Maison, Services, Autre)
- City (dropdown of 24 Tunisian governorates, with "Autre pays" option as escape hatch)

**Optional fields:**
- Logo upload (default: initial-letter circle in DIDO teal)
- Brand color (default: DIDO teal `#05687B`, 4 preset swatches + custom picker)

### Step 2 (Mandatory with sensible default): First Goal
- "Quel est ton objectif ce mois-ci?"
- Single number input + radio: Revenue / Profit / Orders
- Default: 1,500 TND revenue (skippable; if skipped, no goal set, home screen shows "Set your first goal" CTA card)

### Step 3: Welcome Tour
3 swipeable cards:
1. "Logue chaque vente en moins de 10 secondes" (with order creation visual)
2. "Vois ton vrai profit, pas juste ton revenu" (with profit tracker visual)
3. "Atteins ton objectif mensuel" (with progress bar visual)

Final card CTA: "Allons-y" → home screen.

### Resumable
If user closes app mid-onboarding, they resume from where they left off. No restart from zero.

### Multi-Boutique Onboarding
Full 3-step onboarding only happens for the **first** boutique. Adding additional boutiques (Premium feature) uses a quick add flow: name + what you sell + city + optional logo/color. No welcome tour.

### Empty Home Screen Post-Onboarding
After onboarding completes, the home screen shows a prominent "Ajoute ton premier produit pour commencer à suivre tes ventes" CTA card. One-tap → Add product flow. Empty state CTAs do the activation work without forcing product creation during onboarding.

### Activation Analytics (PostHog)
Track key funnel events:
- `signup_complete`
- `email_verified`
- `onboarding_step_1_complete`
- `onboarding_step_2_complete`
- `onboarding_tour_complete`
- `first_product_added`
- `first_order_created`
- `first_facture_generated`
- `first_bl_generated`
- `subscription_upgraded`

---

## 7. Branding (Per-Boutique)

Stored on each boutique entity, used across the app and PDFs:

| Field | Required | Default | Used in |
|---|---|---|---|
| Boutique name | ✅ | — | Everywhere |
| Logo | Optional | Initial circle | App header, splash, PDFs |
| Brand color | Optional | DIDO teal | Buttons, charts, hero card |
| City | ✅ | — | Address, BL sender |
| Address (full) | Optional | — | Facture, BL sender |
| Phone | ✅ (from user) | — | PDFs |
| Email | Optional | — | PDFs (footer) |
| Tax ID (MF) | Optional | — | Facture (if filled) |

---

## 8. Auth Module (Existing — Maintenance)

Already shipped except phone OTP. v1 work:

### v1 Required
- ✅ Email + password (shipped)
- 🟡 → ✅ Google OAuth Flutter UI (backend ready)
- 🟡 → ✅ Email OTP resend button
- 🔴 → ✅ Phone OTP via real InfoBip integration (replace console.log stub)
- ✅ Forgot password / reset (shipped)

### Token Strategy (Locked)
- JWT HS256
- Refresh token family tracking with theft detection
- Refresh tokens stored in `FlutterSecureStorage` (mobile-native correct, not httpOnly cookies)
- Absolute token expiry

---

## 9. Products Module

Existing module is largely shipped. v1 changes:

### Schema additions
- Add `boutique_id` foreign key (Phase 0 migration)
- Add `current_avg_cost_millimes` field (replaces or supplements existing cost field)
- Recomputed on every RESTOCK movement using weighted average

### Existing capabilities (preserved)
- Products with variants and EAV attributes
- Per-variant stock with low-stock thresholds
- Cloudinary image upload
- Soft delete via `deleted_at`
- Cursor-based pagination
- Search (case-insensitive, partial match — minor v1 improvement: also accent-insensitive)

### What's NOT in scope
- Multi-location stock (cut)
- Stock reservation on draft orders (cut)
- Per-variant low-stock thresholds (cut, per-product is enough)

---

## 10. Orders Module

Existing module is largely shipped. v1 additions:

### Schema additions
- Add `boutique_id` foreign key (Phase 0 migration)
- Add `facture_number` field (sequential per boutique per year, atomic increment)
- Add `bl_number` field (DIDO-internal tracking number for non-integrated couriers; nullable)
- Add `bl_courier_name` field (free text or from courier dropdown)
- Add `bl_external_tracking` field (optional courier-provided tracking number)
- Add `refund_method` enum (`CASH`, `VOUCHER`, `EXCHANGE`, `NONE`) on returns
- Add `refund_status` enum (`PENDING`, `DONE`) on returns
- Add `order_status_history` table for status transition logging

### Existing capabilities (preserved from `ORDERS_MODULE.md`)
- Order status flow: PENDING → CONFIRMED → SHIPPED → DELIVERED, plus CANCELLED
- Stock decrement on PENDING creation (atomic with `RETURNING` clause)
- Stock restoration on CANCELLED / RETURN
- Multi-product orders with auto profit calculation
- Returns handling with reasons (existing logic preserved)
- Custom unit price per item (negotiation support)
- Ad campaign tagging (manual, no Meta integration)
- Order discount field (already exists in current schema)
- No order deletion (financial audit trail)

### New: Order Status History Log
Every status transition logs to `order_status_history`:
- `(order_id, from_status, to_status, changed_at, changed_by_user_id, notes_optional)`
- Visible on order detail screen as a timeline
- Read-only (cannot be edited or deleted)
- Critical for dispute resolution ("when was this shipped?")

### New: Refund Tracking
When a return is created, seller specifies:
- Refund method: Cash / Voucher / Exchange / None (yet)
- Refund status: Pending / Done
- Status can be updated later (e.g., "I refunded the cash today" → mark Done)
- Appears in profit tracker as a deduction once Done

### Edit Order
- Currently `⚪ NOT BUILT` per status doc
- v1: build edit screen for orders in PENDING or CONFIRMED status
- After SHIPPED, edits blocked (data integrity)
- Edits create history entries

### Timezone Bug Fix
The known timezone issue (UTC vs UTC+1 Tunisia) must be fixed in v1 using `date-fns-tz`. All period calculations ("today's revenue," "this month's profit") must use Tunisia local time (Africa/Tunis), not server UTC.

---

## 11. Customers Module

Existing module is largely shipped. v1 changes:

### Schema additions
- Add `boutique_id` foreign key (Phase 0 migration)
- Each customer is scoped to one boutique (no cross-boutique sharing in v1)

### Existing capabilities (preserved from `CUSTOMERS_MODULE.md`)
- Auto-populated from orders (no create endpoint)
- Phone-based deduplication (prefix match)
- Computed stats live from orders (never stored)
- Customer segments (VIP, LOYAL, AT_RISK) — rule-based, computed on write
- Search via POST `/customers/search` (PII safety — phone not in URL)
- Default discount per customer
- Customer notes field (single textarea, already in schema)

### What's NOT in scope
- Communication timeline / activity log (cut)
- Customer reactivation campaigns (cut)
- Bulk message generators (cut — was AI feature)
- Customer merge UI (deferred to v2)

---

## 12. Stock Management

### v1 Capabilities

**Stock movements log** — every stock change is recorded in `stock_movements` table:
- `id`, `boutique_id`, `product_id`, `variant_id`, `type` (enum), `quantity_change` (signed int), `stock_before`, `stock_after`, `reference_type` (nullable), `reference_id` (nullable), `reason` (nullable text), `cost_per_unit_millimes` (nullable), `supplier_name` (nullable text), `created_at`, `created_by_user_id`, `deleted_at`

**Movement types (enum):**
- `SALE` — order confirmed, stock decreases
- `RETURN` — order returned, stock increases
- `ADJUSTMENT` — manual change with required reason
- `RESTOCK` — received from supplier, stock increases, cost tracked
- `DAMAGE` — damaged goods, stock decreases
- `THEFT` — confirmed theft, stock decreases
- `INITIAL` — initial stock when product created

**Stock adjustment with reasons** — replaces silent stock overwrites:
- Modal: "Stock actuel: X. Nouveau stock:" + required reason picker (Damage / Theft / Inventory count correction / Other)
- Optional notes field
- Always creates an `ADJUSTMENT` movement entry — no silent overwrites possible

**Restock workflow:**
- Form: variant, quantity received, unit cost (TND), receipt date, supplier (free text), notes
- Creates `RESTOCK` movement
- Recomputes weighted average cost on the product

**Weighted Average Cost:**
- Formula: `(existing_stock × existing_avg_cost + new_stock × new_unit_cost) / (existing_stock + new_stock)`
- Stored in `current_avg_cost_millimes` on the product
- Used by profit calculations

**Stock Value Report (in Profit Tracker):**
- Total stock units across all products
- Total stock value (sum of stock × avg cost)
- Top 10 products by stock value
- Slow-mover detector: products with stock but no sales in 60 days

**Existing low-stock thresholds and alerts** are preserved (per-product threshold, FCM notification when triggered).

### What's NOT in scope
- Inventory audit wizard (deferred indefinitely until users ask)
- Multi-location stock
- Suppliers as first-class entity (free-text field only)
- Stock reservation on drafts
- Auto-suggested thresholds
- AI reorder suggestions

---

## 13. Goals

### v1 Capabilities
- One active goal per boutique at a time
- Goal type: Revenue / Profit / Orders (single choice)
- Goal value: number
- Goal period: monthly only (1st to last day)
- Live progress computed from real orders (no caching, always fresh)
- Display on home screen: progress bar + current pace
- Daily required pace ("you need 87 TND/day to hit goal")
- Month-end automatic review (snapshot stored, "you hit X% of your goal")
- History view: all past months' goals + hit rates

### What's NOT in scope
- Custom periods (weekly, Black Friday weekend, Ramadan) — v2
- AI nudges based on goal progress (cut — was AI feature)
- Multiple simultaneous goals
- Per-product or per-customer goals

---

## 14. Profit Tracker

### v1 Capabilities (existing + additions)

**Existing (preserved):**
- Revenue vs profit
- By product, by date range
- Cost breakdown (product cost, ad spend, delivery, returns)
- Best day, top products, trend chart

**v1 Additions:**
- Stock value section (from Stock Management module)
- Discount impact line ("you gave 320 TND in discounts this month")
- Refund impact line ("you refunded 180 TND from returns")
- Per-campaign profit (if seller used manual ad campaign tagging)
- Timezone-correct period calculations (UTC+1)

### What's NOT in scope
- AI-generated insights (cut)
- Predictive forecasting
- Cross-boutique aggregation (deferred)
- Product price recommendations (cut — was AI)

---

## 15. PDF Documents

### Two document types in v1:

#### 15.1 Facture (Order Invoice/Receipt)
- **Auto-generated** when an order is confirmed
- **Sequential numbering** per boutique per year (e.g., `FAC-2026-001`, with seller-customizable prefix)
- **On-demand PDF rendering** (number assigned at confirmation, PDF generated only when seller taps "Voir facture" or "Partager")
- Cached in Redis for 1 hour to handle rapid re-downloads
- Always French (independent of app UI language)

**Customization via Facture Settings page** (per boutique):
- Header: logo (auto from boutique), boutique name, address, phone, email, MF (optional)
- Numbering prefix (e.g., "FAC-", "REC-", "ORL-2026-")
- TVA toggle: OFF by default; ON requires user to manually enter rate (Tunisia: 7%, 13%, 19%, custom)
- Footer: custom thank-you message (default: "Merci de votre confiance"), optional legal mentions
- Optional bank/payment info (RIB/IBAN, bank name)
- Live preview at top of settings page

**Facture content:**
- Header (boutique branding)
- Document type + number + date
- Customer info
- Items table (product, variant, qty, unit price, line total)
- Subtotal, discount (if any), TVA (if applicable), total
- Footer (custom message, payment method, bank info if filled)

**Returns handling:**
- Facture shows current order state (if items returned, they're not on the facture)
- Re-generation always reflects current data (on-demand)

**Cancelled orders:**
- Facture marked "ANNULÉE" with diagonal watermark; number stays in sequence (no gaps)

#### 15.2 Bon de livraison (Delivery Note)
- **Generated when seller chooses to ship the order** (manually, after CONFIRMED status)
- Reference: matches Tunisian standard format (Intigo-style layout)
- DIDO-internal tracking number generated automatically
- Optional courier-provided tracking number field

**BL Settings page** (per boutique):
- Default service options (Ouverture, Chèque, Échange, Fragile)
- Default sender info (auto from boutique address)

**BL Generation flow:**
1. Order detail → "Générer Bon de livraison" button
2. Modal: "Choisir transporteur"
   - Courier dropdown: Intigo, First Delivery, Aramex, Best Delivery, La Poste, Navette, Autre (custom)
3. Service options confirmation (toggles, prefilled from settings)
4. PDF generated → share via WhatsApp / Print / Save
5. Order status auto-advances from CONFIRMED → SHIPPED
6. Order log entry: "BL generated, courier: X, tracking: Y"

**BL content:**
- Header: "Bon de livraison" + tracking number + date + QR code
- Route box (sender governorate/delegation → receiver governorate/delegation)
- Sender box (Expéditeur)
- Receiver box (Destinataire)
- Service options (Ouverture, Chèque, Échange, Fragile)
- Financial: HT, TVA (if applicable), TTC
- Courier info (name, MF if known)
- Product description (auto-summarized from order items)
- Standard Conditions Générales footer
- Cut-off duplicate strip at bottom

**No courier API integration in v1.** All couriers are manual selection. v2 will add real API integration starting with First Delivery.

### Tech Stack for PDFs
- `pdf-lib` (lightweight, Railway-safe, ~5MB memory vs Puppeteer's ~400MB)
- Generated server-side, streamed to client
- Cached in Redis for 1 hour
- One-tap share via Flutter system share sheet

### What's NOT in scope
- PDF in Arabic or English (v1.x)
- Customizable PDF layouts beyond the settings page
- Per-PDF field show/hide checkboxes
- Multi-template selection
- Bulk PDF export
- Email-the-PDF-directly (use share sheet)
- Thermal printer support (Bluetooth 80mm)
- Tax compliance for "Facture officielle patentée" (deferred until validated with accountant)

---

## 16. Address Management (Tunisia-Specific)

### v1 Approach
- Static dataset loaded: 24 Tunisian governorates + ~270 delegations
- Bilingual: `name_fr` and `name_ar` columns
- Used for: boutique address, customer address, BL sender/receiver

### Schema
- `governorates` table: `id`, `name_fr`, `name_ar`
- `delegations` table: `id`, `governorate_id`, `name_fr`, `name_ar`
- Existing address fields gain: `governorate_id`, `delegation_id`, `address_detail` (free text for street/landmark)

### Migration
- Existing free-text addresses **stay as legacy free-text** (no forced backfill)
- New entries require structured fields
- Optional: seller can update old addresses to structured when editing

### Cross-Border Escape Hatch
- "Autre pays" option in governorate dropdown
- Switches form to free-text address mode
- Handles edge case of sellers shipping to Libya/Algeria informally

### v1 Filtering
- Order list and customer list gain governorate filter
- "Toutes les commandes vers Sousse" / "Mes clients à Tunis"

### What's NOT in scope
- Postal codes
- Geocoding to lat/lng
- GPS location capture
- Google Places autocomplete
- Multi-country region data (Tunisia only in v1)

---

## 17. Notifications

### v1: FCM Dispatch (Real, Not Stubs)
- `firebase-admin` integrated server-side
- Push tokens stored on device login (existing)
- Dispatch logic implemented for these notification types:

| Type | Trigger |
|---|---|
| `LOW_STOCK` | Stock drops below threshold |
| `ORDER_CONFIRMED` | Order moves to CONFIRMED status |
| `ORDER_SHIPPED` | BL generated, status → SHIPPED |
| `TRIAL_ENDING` | 3 days before trial ends |
| `TRIAL_EXPIRED` | When trial transitions to soft-locked |
| `PAYMENT_FAILED` | Subscription payment fails |
| `PAYMENT_SUCCESS` | Subscription renewal succeeds |
| `GOAL_REACHED` | Monthly goal hit |
| `GOAL_BEHIND` | Mid-month if behind required pace |
| `EXPORT_READY` | Async data export completes |

**Notification preferences** (existing schema, now wired):
- Per-type opt-out
- Quiet hours (no notifications 22:00-08:00 by default, configurable)
- Cooldown windows (avoid spamming same notification)

### What's NOT in scope (deferred)
- Customer reminders (was part of timeline feature, cut)
- Marketing/promotional pushes
- AI-generated tips/nudges (cut)
- WeeklySummary email (deferred — requires content generation logic)
- Restock reminders based on velocity (cut — was AI feature)

---

## 18. Data Export

### v1: Excel-Only Async Export

**Five export types:**
1. **Orders** (multi-sheet: Commandes summary + Articles detail)
2. **Products** (multi-sheet: Produits + Variants)
3. **Customers** (single sheet, with privacy disclaimer on first export)
4. **Stock movements** (audit trail)
5. **Profit report** (single sheet, multiple sections — synthesis, top products, top customers, daily performance)

### Export Flow
1. Settings → "Exporter mes données"
2. Pick type, date range (defaults sensible per type)
3. Tap "Générer l'export" → async job queued (BullMQ on Redis)
4. Toast: "Préparation en cours..."
5. Push notification when ready: "Votre export est prêt"
6. Tap notification → file downloads via system share sheet

### Tech
- Library: `exceljs` (multi-sheet, formatting, formulas)
- Storage: Cloudflare R2 (cheaper than S3 for downloads)
- Pre-signed URL valid 24 hours
- Auto-deleted after 24 hours via lifecycle rule

### Rate Limits
- Free trial: 3 exports/day
- Standard: 20 exports/day
- Premium: 100 exports/day (soft limit)

### Privacy
- First customer export shows disclaimer about Tunisian personal data law
- Exports logged in admin dashboard for audit

### What's NOT in scope
- CSV format
- JSON / API export
- Scheduled exports ("send me weekly")
- Custom column selection
- Filtered exports beyond date range
- Direct email delivery
- PDF export of analytics

---

## 19. Admin Dashboard

### v1 Capabilities
- **IP-whitelisted access** (separate auth flow, admin JWT with embedded IP)
- User list with search, filter (status, plan, signup date)
- Subscription overview (active / trial / soft-locked / suspended counts)
- DIDO MRR dashboard (revenue from subscriptions)
- Manual support actions:
  - Extend trial (justification required)
  - Issue refund (manual, off-platform)
  - Reset user password
  - Suspend/unsuspend account
  - View user's exports log
- Audit log (all admin actions logged)
- Behavioral analytics via PostHog integration

### What's NOT in scope
- Multi-admin role management (single admin role only in v1)
- Bulk user actions
- Direct database query interface
- A/B testing tooling

---

## 20. Compliance & Trust

### Privacy Policy + Terms of Service
- Static pages accessible from Settings
- Required for App Store / Play Store submission
- Tunisian-specific clauses (loi n° 2004-63 on personal data)
- Linked from signup screen (mandatory acceptance)

### Account Deletion (Right to be Forgotten)
- "Supprimer mon compte" button in Settings → Account
- Confirmation modal with implications spelled out
- Soft-delete on confirmation
- 90-day retention before hard purge (cron job)
- During retention: account locked, can be restored by support if user changes mind
- After purge: irreversible

### Crash Reporting
- **Sentry integrated in both backend (Fastify) and Flutter app**
- Mandatory for v1 launch — without it, no production visibility
- PII scrubbed from error reports
- Errors auto-grouped by type for triage

### Product Analytics
- **PostHog integrated** — backend events + Flutter events
- Mandatory funnel tracking: signup → onboarding → first product → first order → first facture → upgrade
- Session replays disabled for privacy
- No PII in event payloads

---

## 21. Security Hardening (v1 Requirements)

Existing security baseline (from `AUTH_MODULE.md` + `TECHNICAL_ARCHITECTURE.md`):
- bcrypt cost 12, hashed OTPs, HS256 JWT, refresh token theft detection, FlutterSecureStorage on mobile, parameterized queries, HTTPS enforced

**v1 must add:**
- Webhook signature verification (Paymee, D17, Konnect)
- Webhook idempotency (`provider_event_id` UNIQUE — schema ready, code TBD)
- Per-user rate limiting on business endpoints (per individual route),
    backed by Redis with fail-open on Redis errors. Limits are per
    authenticated userId, falling back to IP if userId is missing. Limits per
    minute per user per route: products 60, orders 60, customers list 60,
    customers search 20, profit 30, image upload 10. Auth routes use a
    separate ZADD/ZCARD sliding-window limiter. Global 1000/min/IP coarse
    limit remains as anti-abuse net for unauthenticated traffic.
- CORS configured for production (currently blocks all origins)
- Admin separate auth + IP whitelist (currently boolean flag — must be replaced)
- Prisma soft-delete enforcement (currently broken — Prisma 5 deprecated `$use`; replace with Prisma Client Extension)

---

## 22. Build Sequencing (12-week plan)

This sequence prioritizes foundation, then revenue-critical infrastructure, then features.

### Phase 0 — Multi-Boutique Schema Migration (1 week)
**Must happen before anything else.**
- Add `boutiques` table
- Add `boutique_id` to all entities (products, orders, customers, etc.)
- Backfill existing users with default boutique
- Update all queries with boutique scope
- Update auth middleware to inject `boutiqueId` from session

### Phase 1 — Fix What's Broken (2 weeks)
- Timezone bug fix (UTC+1 Tunisia, `date-fns-tz`)
- Phone OTP — wire real InfoBip integration
- Email OTP resend button
- Google OAuth Flutter UI
- Hide all AI features behind feature flags (off by default)
- Remove fake AI hub stats from home screen
- Delete legacy `zid_*.dart` stub files
- Sentry integration completion (backend + Flutter)
- PostHog integration with funnel events
- CORS configuration for production
- Rate limiting on business endpoints
- Prisma soft-delete enforcement (Client Extension)

### Phase 2 — Subscriptions (2 weeks)
- Paymee integration + webhook handler + signature verification
- D17 integration + webhook handler
- Konnect integration + webhook handler
- Webhook idempotency layer
- Flutter upgrade screen
- Trial lifecycle UX (banners, countdown, upgrade prompts)

### Phase 3 — Notifications (1 week)
- `firebase-admin` integration
- Notification dispatch service
- All notification types listed in §17
- Notification preferences API + Flutter screen
- Quiet hours + cooldown logic

### Phase 4 — Multi-Boutique UX (1 week)
- Top-bar boutique switcher (Flutter)
- Quick add boutique flow
- Archive / restore boutique
- "Move entity to another boutique" (Premium gate)
- Subscription gate middleware for boutique creation

### Phase 5 — Onboarding + Branding (1 week)
- 2-step onboarding flow + 3-card tour
- Boutique branding settings page
- Empty home screen CTAs
- Activation analytics events

### Phase 6 — Goals + Profit Tracker Updates (1 week)
- Goal CRUD (backend + Flutter)
- Goal progress on home screen
- Daily pace calculation
- Goal history view
- Stock value section in profit tracker
- Discount/refund impact lines in profit tracker
- Per-campaign profit view

### Phase 7 — Stock Management Deep Dive (1 week)
- Stock movements log table + endpoints
- Stock adjustment with reasons
- Restock workflow + weighted average cost
- Stock movements timeline on product detail
- Stock value report

### Phase 8 — PDFs + Address Structure (2 weeks)
- Facture settings page + PDF generation
- BL settings + courier dropdown + PDF generation
- Sequential numbering atomic counter
- QR code generation
- Tunisia governorates + delegations data load
- Address picker widget (cascading dropdowns)
- Order list + customer list governorate filter

### Phase 9 — Refund Tracking + Order History (0.5 week)
- Refund method/status fields on returns
- Order status history table + timeline UI
- Edit order screen (PENDING/CONFIRMED only)

### Phase 10 — Data Export (1 week)
- BullMQ job queue setup
- Cloudflare R2 storage setup
- 5 export types with `exceljs`
- Export status notifications
- Privacy disclaimer on customer export
- Rate limiting per plan

### Phase 11 — Admin Dashboard (1.5 weeks)
- IP whitelist auth
- User list + filters + search
- Subscription overview
- MRR dashboard
- Manual support actions
- Audit log

### Phase 12 — Compliance + Polish (1 week)
- Privacy Policy + ToS pages
- Account deletion flow + 90-day purge cron
- Empty states across app
- Error handling review
- Performance pass
- Launch readiness checklist

**Total: ~14 weeks of solo dev work to ship v1.**

---

## 23. Definition of Done for v1 Launch

Before going public to real Tunisian sellers, all of the following must be true:

### Functional
- [ ] All Phase 0-12 work completed and tested end-to-end
- [ ] Phone OTP works with real InfoBip delivery
- [ ] All three payment providers tested with real Tunisian test cards
- [ ] PDF generation tested with Arabic customer names (font handling)
- [ ] Multi-boutique tested with 5 boutiques per user
- [ ] All FCM notifications fire correctly on real devices
- [ ] All exports generate correctly with sample data of 1000+ rows

### Non-Functional
- [ ] Sentry catches and reports errors in production
- [ ] PostHog tracks all funnel events
- [ ] CORS configured for production domain
- [ ] All business endpoints rate-limited
- [ ] HTTPS enforced
- [ ] Refresh token theft detection verified working
- [ ] Webhook signatures verified (test with malformed signatures)
- [ ] Backups configured (Railway PostgreSQL daily snapshots)

### Compliance
- [ ] Privacy Policy live and linked from signup
- [ ] ToS live and linked from signup
- [ ] Account deletion flow tested
- [ ] No PII in logs (verified by sampling production logs)

### App Stores
- [ ] App icons in all required sizes
- [ ] Screenshots in French for App Store and Play Store
- [ ] Store descriptions written (no AI marketing language — focus on business management)
- [ ] App Privacy questionnaire (iOS) completed
- [ ] Play Store data safety section completed

### Monitoring
- [ ] Health check endpoint returns 200 with DB + Redis status
- [ ] Slack/email alerts configured for critical errors
- [ ] Daily MRR check (admin dashboard)

---

## 24. What's Explicitly Deferred Beyond v1

The following are intentionally NOT in v1 and will be revisited only with validated signal:

### Deferred to v1.x (small drops)
- Arabic language translations (i18n drop-in)
- English language translations (i18n drop-in)
- App rating prompt
- First-time tooltips / FAQ screen
- Global search across entities
- Custom goal periods (weekly, holiday-specific)
- Inventory audit wizard

### Deferred to v2 (post-launch, with research)
- AI features (captions, image analysis, photo enhance, ad coach, weekly insights AI text)
- Meta integrations (Marketing API, WhatsApp Business, Facebook Login)
- Instagram Graph API auto-posting
- Voice-to-order
- Customer notes / activity timeline
- Cross-boutique combined insights page
- Cross-boutique customer view
- Order tracking link for customer
- Customer reactivation campaigns
- Employee accounts (sub-users under premium)
- Real courier API integrations (First Delivery, Aramex)
- Pixel + CAPI setup wizard
- Catalog feed export for Meta
- Customer merge UI
- Multi-payment per order
- Reset boutique data
- Demo data injection
- Thermal printer support

### Deferred to v3+ (international expansion)
- Multi-currency support
- Multi-country phone formats
- Configurable tax rates per region
- Data-driven courier lists per country
- Multi-country region/city data
- International payment providers (Stripe, etc.)
- Multi-country language defaults

---

## 25. Operating Principles

### Decision Hierarchy
1. **UX comes first.** A confusing screen kills more sellers than a slow API.
2. **Performance is non-negotiable.** Every screen target: <500ms perceived load, 60fps scrolling.
3. **Quality over feature count.** Better to ship 10 polished features than 20 buggy ones.
4. **Security is assumed.** Never visible to users, never compromised.

### Tunisia-First Discipline
- v1 features are intentionally Tunisia-coupled. Don't pretend otherwise.
- When v2 international expansion happens, schema/code refactoring is part of that work.
- Don't half-internationalize in v1 to "save time later" — leads to abstractions that don't fit reality.

### Roast Culture
- Claude is the technical decision-maker. Mechergui is the vision owner.
- Every feature must survive a technical roast before being added to scope.
- "Sounds cool" is not a reason to build something. "Solves a real seller pain" is.
- The PRD is the source of truth. If a decision contradicts the PRD, the PRD updates first; then code follows.

### Anti-Feature Creep
- This document is closed scope. New features for v1 require explicit decision to extend scope (and likely cut something else).
- Feature requests during the build are logged but parked for v1.x or v2.

---

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.0 | April 27, 2026 | Initial — Tunisia-focused launch spec, AI and integrations deferred |

---

*This document is the product source of truth for DIDO v1.*
*Update when scope changes — never silently drift.*
*Parent: `TECHNICAL_ARCHITECTURE.md`*
