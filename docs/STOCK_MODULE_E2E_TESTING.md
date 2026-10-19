# Stock Module — End-to-End Manual Test Playbook

**Target:** prod readiness for the 8-surface stock module.
**Stack:** Flutter app (`bochboch/`) → Fastify backend (`social-commerce-backend/`).
**Environment:** iOS Simulator, backend at `localhost:3000`, Postgres + Redis local.

---

## 0. Pre-flight — run once before testing

### 0.1 Confirm backend is up
```bash
curl -s http://localhost:3000/api/v1/health 2>/dev/null || curl -s http://localhost:3000/api/v1/auth/login -X POST -H "Content-Type: application/json" -d '{}'
# Expect: 400 validation error (proves server is alive). NOT a connection refused.
```
If down: `cd social-commerce-backend && npm run dev` (already running on PID 47700 as of writing).

### 0.2 Confirm DB is clean
```bash
psql postgresql://localhost/social_commerce -t -c "SELECT 'users:' || COUNT(*) FROM users; SELECT 'boutiques:' || COUNT(*) FROM boutiques; SELECT 'orders:' || COUNT(*) FROM orders;"
# Expect all zeros. If not, re-run the truncate from §9 of this doc.
```

### 0.3 Launch Flutter app pointing at real backend
```bash
cd /Users/rouge/Desktop/freelance/bochboch
flutter run --dart-define=USE_MOCK_STOCK=false -d "iPhone 15"
# (replace device id from `flutter devices` if needed)
```
The `--dart-define=USE_MOCK_STOCK=false` is **mandatory** — without it the stock module reads from `MockStockRepository`, which doesn't talk to the backend.

### 0.4 Keep this open in a second terminal — DB sanity tap
```bash
watch -n 2 'psql postgresql://localhost/social_commerce -c "SELECT pv.sku, pv.on_hand_quantity AS oh, pv.committed_quantity AS cm, pv.backordered_quantity AS bo, pv.backorder_enabled AS bo_en FROM product_variants pv JOIN products p ON p.id=pv.product_id WHERE p.deleted_at IS NULL ORDER BY pv.sku;"'
```
This refreshes every 2s. You'll watch stock columns change live as you tap through the app.

---

## 1. Auth + Onboarding (Steps 1–6)

### Step 1 — Sign up
- App launch → "Créer un compte" (or equivalent).
- Email: `prod-test@dido.com` · Password: `Test1234!` · Full name: `Mechergui Test`.
- Submit.
- **Expect:** OTP email screen.
- **Sanity:** `psql ... -c "SELECT email, email_verified FROM users;"` → row exists, `email_verified=false`.

### Step 2 — OTP verification
- Backend logs the OTP to console. Grep:
  ```bash
  psql postgresql://localhost/social_commerce -t -c "SELECT code FROM otp_codes ORDER BY created_at DESC LIMIT 1;"
  ```
- Enter 6-digit code → land on onboarding/home.
- **Expect:** boutique already created (auto in `auth.service.ts:73`).
- **Sanity:** `SELECT name FROM boutiques;` → `Boutique principale`.

### Step 3 — Boutique branding (optional)
- Settings → Boutique → set name/niche → save.
- **Expect:** 200, name persists across cold restart.

### Step 4 — Subscription is TRIAL
- **Sanity:** `SELECT tier, status FROM subscriptions;` → `TRIAL / ACTIVE`. Required because `requireActiveSubscription` blocks restock/adjust if not ACTIVE.

### Step 5 — Stock settings defaults
- Settings → "Stock & Alertes" (`/settings/stock`).
- **Expect screen renders:** default low-stock threshold = 5, dead-stock days = 60, backorder default = OFF.
- Change low-stock to 3, save.
- **Sanity:** `SELECT default_low_stock_threshold FROM boutique_stock_settings;` → 3.
- **Edge:** set to negative → form should reject before submit.

### Step 6 — Categories management
- Settings → "Catégories" (`/settings/categories`).
- **Expect:** empty list with "Ajouter" CTA.
- Add 3 categories: `Parfums`, `Robes`, `Accessoires`.
- **Sanity:** `SELECT name, slug FROM categories ORDER BY name;` → 3 rows.
- Edit `Robes` → `Robes & Tuniques` → save → name updates.
- Try to delete `Robes & Tuniques` → confirm dialog → delete → row gone.
- Re-add `Robes` for later steps.

---

## 2. Product creation — every shape (Steps 7–14)

### Step 7 — Single-variant in-stock product
- Products tab → FAB → Add product.
- Name: `Parfum Oud` · Category: `Parfums` · Cost: `15000` (15 TND) · Sell: `35000` · Initial stock: `20` · Threshold: `5` · Backorder: OFF · Pack: OFF.
- Save.
- **Expect:** product list shows it; stock chip = `20`.
- **Sanity:** `SELECT p.name, pv.on_hand_quantity, pv.committed_quantity, pv.low_stock_threshold, pv.backorder_enabled, p.is_bundle FROM products p JOIN product_variants pv ON pv.product_id=p.id WHERE p.name='Parfum Oud';`
  - Expect: `20 | 0 | 5 | f | f`.

### Step 8 — Backorder-enabled product
- Add product. Name: `Robe Été` · Category: `Robes & Tuniques` · Cost `40000` · Sell `90000` · Stock `0` · Threshold `2` · **Backorder ON**.
- Save.
- **Sanity:** `... WHERE p.name='Robe Été';` → `0 | 0 | 2 | t | f`.

### Step 9 — Low-stock product (will trigger alert later)
- Add product. Name: `Sac à main` · Category: `Accessoires` · Cost `25000` · Sell `60000` · Stock `2` · Threshold `5`.
- **Sanity:** stock=2 ≤ threshold=5 → should appear in `/stock/low`.

### Step 10 — Bundle (Pack) product
- Add product. Toggle to `Pack` segment.
- Name: `Pack Découverte` · Cost `0` · Sell `100000` · Threshold field hides.
- "Ajouter un composant" → picker sheet opens (this uses `bundle_component_picker_sheet.dart`).
- Pick `Parfum Oud` qty 1, `Sac à main` qty 1. Confirm.
- Save.
- **Expect:** product lists with a "Pack" badge if rendered.
- **Sanity:**
  ```sql
  SELECT p.name, p.is_bundle FROM products p WHERE p.is_bundle=true;
  -- Expect: Pack Découverte | t
  SELECT bc.quantity, comp_pv.sku FROM bundle_components bc
  JOIN product_variants comp_pv ON comp_pv.id = bc.component_id
  JOIN products p ON p.id = bc.bundle_id WHERE p.name='Pack Découverte';
  -- Expect: 1 | PROD-xxxx (Parfum), 1 | PROD-xxxx (Sac)
  ```

### Step 11 — Product list filter chips
- Products tab. Tap filter chips: `Toutes` → 4 products; `Bientôt en rupture` → `Sac à main` (stock=2 ≤ thresh=5); `En rupture` → `Robe Été` (stock=0).
- **Edge:** filter shouldn't show the Pack as out-of-stock — it has stock=0 because bundles are virtual. Decide expected behavior per UX spec.

### Step 12 — Edit product (variant fields persist)
- Open `Parfum Oud` → edit → change threshold from 5 to 8 → backorder OFF → save.
- **Sanity:** `... WHERE name='Parfum Oud';` → `low_stock_threshold=8`.

### Step 13 — Edit bundle is read-only on components (or your UX choice)
- Open `Pack Découverte` → edit → confirm components are not editable, OR test the edit flow if implemented.
- **Note:** if components ARE editable, test re-pick + save and verify `bundle_components` rows update.

### Step 14 — Delete product (soft-delete)
- Create a throwaway product `Z Test`. Delete it.
- **Sanity:** `SELECT name, deleted_at, is_active FROM products WHERE name='Z Test';` → `deleted_at != NULL, is_active=false`. Row preserved (cascade safety).

---

## 3. Stock state sheet + Product detail tabs (Steps 15–20)

### Step 15 — Open Product detail
- Tap `Parfum Oud` from product list.
- **Expect:** 3 tabs: `Détails / Stock / Historique`.

### Step 16 — Stock tab — multi-state card
- Tap `Stock` tab.
- **Expect:** card showing variant SKU, 4 numbers (Sur stock 20, Disponible 20, Réservé 0, En commande 0), `Restocker` button, `Ajuster` button.
- Tap a row that opens stock-state sheet → sheet shows same 4 numbers + zero committed orders list.

### Step 17 — État du stock sheet — committed orders link (deferred)
- After step 21 you'll have a committed order. Re-open this sheet then to verify the "Voir commandes" subsection appears.

### Step 18 — Historique tab — empty state
- Tap `Historique` tab.
- **Expect:** "Aucun mouvement" empty state (no movements yet).

### Step 19 — Restocker bottom sheet
- Stock tab → `Restocker`.
- Sheet: stepper + cost field + supplier (optional) + notes (optional).
- Set qty `+10`, cost `15000` (same price → WAC stays 15000).
- Tap submit.
- **Expect:** toast/confirmation; sheet closes; stock chip updates 20 → 30.
- **Sanity:**
  ```sql
  SELECT type, quantity_change, stock_before, stock_after, cost_per_unit_millimes FROM stock_movements ORDER BY created_at DESC LIMIT 1;
  -- Expect: RESTOCK | +10 | 20 | 30 | 15000
  SELECT current_avg_cost_millimes FROM product_variants WHERE sku LIKE 'PROD-%' AND on_hand_quantity=30;
  -- Expect: 15000 (unchanged because new cost == old cost)
  ```

### Step 20 — Restock with different cost (WAC math)
- Restocker again on `Parfum Oud`. Qty `+10`, cost `25000`.
- Old WAC = 15000 over 30 units = 450000. New cost = 25000 × 10 = 250000. Total 700000 / 40 units = **17500**.
- **Sanity:** `current_avg_cost_millimes = 17500`. If different, file a bug — WAC math is wrong.
- **Edge:** restock with qty=0 → form should reject before hitting backend.
- **Edge:** restock with negative cost → reject.

---

## 4. Adjust stock — every reason (Steps 21–28)

For each reason: open `Parfum Oud` → Stock tab → Ajuster.

The sheet has a stepper showing `current → new` and a radio list of reasons.

### Step 21 — Reason: DAMAGE (broken bottle)
- Set new on-hand from 40 → 38 (delta -2). Reason: `Endommagé`. Optional photo.
- **Sanity:** `SELECT type, reason_code, quantity_change FROM stock_movements ORDER BY created_at DESC LIMIT 1;` → `ADJUSTMENT | DAMAGE | -2`. Variant `on_hand_quantity=38`.

### Step 22 — Reason: LOST
- 38 → 37, reason `Perdu`. Sanity: `ADJUSTMENT | LOST | -1`.

### Step 23 — Reason: THEFT
- 37 → 36, reason `Vol`. Sanity: `ADJUSTMENT | THEFT | -1`.

### Step 24 — Reason: RECOUNT
- 36 → 40 (positive delta from physical count). Reason: `Inventaire`. Sanity: `ADJUSTMENT | RECOUNT | +4`.

### Step 25 — Reason: MARKETING_GIFT
- 40 → 38, reason `Cadeau marketing`. Sanity: `MARKETING_GIFT | -2`.

### Step 26 — Reason: PERSONAL_USE
- 38 → 37, reason `Usage perso`. `PERSONAL_USE | -1`.

### Step 27 — Reason: SAMPLE
- 37 → 36, reason `Échantillon`. `SAMPLE | -1`.

### Step 28 — Reason: OTHER + photo
- 36 → 35, reason `Autre`. Tap photo button, pick from camera roll. Submit.
- **Sanity:** `SELECT photo_url FROM stock_movements WHERE reason_code='OTHER' ORDER BY created_at DESC LIMIT 1;` → URL is non-null (Cloudinary or fallback).
- **Edge:** adjust to a value < 0 → form rejects.
- **Edge:** adjust without selecting a reason → submit button disabled.

---

## 5. Historique tab + filters (Steps 29–32)

### Step 29 — Historique full list
- Open `Parfum Oud` → Historique.
- **Expect:** ~10 rows (2 RESTOCK + 8 ADJUSTMENT) grouped by section (Aujourd'hui / Cette semaine / etc.).
- Each row shows icon kind + delta (+10, −2, …) + before→after numbers + timestamp.

### Step 30 — Filter chips
- Tap `Restock` chip → only 2 rows.
- Tap `Sortie` chip → adjustments with negative delta.
- Tap `Toutes` → back to full list.

### Step 31 — Date range filter
- If date picker present, narrow to "Cette semaine" → only this-week movements show.

### Step 32 — Exporter CSV
- Tap `Exporter CSV`.
- **Known gap:** no backend route exists yet. Either (a) FE generates CSV from the in-memory list — verify the file opens in Excel with French accents intact and TND amounts as numbers; or (b) shows a "à venir" toast — file as a polish ticket.

---

## 6. Orders integration — every flow (Steps 33–48)

### Step 33 — In-stock order create
- Orders tab → FAB → Add order.
- Customer: `Cliente A` · phone `+21620000001`.
- Product picker → pick `Parfum Oud` qty 2, unit price 35000.
- **Stock-aware autocomplete:** if you type a product, the picker should disable rows with stock=0 unless backorder_enabled (Robe Été should still be enabled because backorder is on).
- Submit.
- **Sanity:**
  ```sql
  SELECT pv.sku, pv.on_hand_quantity, pv.committed_quantity FROM product_variants pv WHERE pv.sku LIKE 'PROD-%' ORDER BY pv.sku;
  -- Parfum Oud: on_hand 35→33, committed 0→2
  SELECT type, quantity_change, stock_before, stock_after, reference_type FROM stock_movements ORDER BY created_at DESC LIMIT 1;
  -- SALE | -2 | 35 | 33 | ORDER
  ```

### Step 34 — Re-open Stock tab to see committed
- Back to `Parfum Oud` → Stock tab.
- **Expect:** Sur stock=33, Disponible=31, Réservé=2.
- Stock-state sheet → "Commandes réservées" subsection lists the order from Step 33.

### Step 35 — Order in PENDING → CONFIRMED
- Open the order detail. Status PENDING → tap "Confirmer".
- **Expect:** status flips to CONFIRMED. No stock movement (status change alone doesn't write).
- **Sanity:** `SELECT COUNT(*) FROM stock_movements WHERE created_at > NOW() - INTERVAL '10 seconds';` → 0.

### Step 36 — CONFIRMED → SHIPPED
- Tap "Expédier". Status flips. Still no stock movement.

### Step 37 — SHIPPED → DELIVERED
- Tap "Livrer".
- **Sanity:** `SELECT on_hand_quantity, committed_quantity FROM product_variants WHERE sku LIKE 'PROD-%' AND on_hand_quantity=33;` → committed cleared 2→0, on_hand stays 33.
- **No movement row** is written for DELIVERED (committed clear is the only side effect).

### Step 38 — Mixed order (in-stock + backorder line)
- Add order. Items: `Parfum Oud` qty 1 + `Robe Été` qty 3 (backorder).
- The picker should show Robe Été with a "En commande" badge or warning.
- Submit.
- **Expect a confirmation prompt** before allowing the backorder line ("Cet article sera mis en commande client. Continuer ?").
- **Sanity:**
  ```sql
  SELECT pv.sku, pv.on_hand_quantity AS oh, pv.committed_quantity AS cm, pv.backordered_quantity AS bo FROM product_variants pv WHERE pv.sku LIKE 'PROD-%';
  -- Parfum: oh 32, cm 1, bo 0
  -- Robe:   oh  0, cm 0, bo 3
  SELECT oi.is_backorder, oi.quantity, p.name FROM order_items oi JOIN products p ON p.id=oi.product_id ORDER BY oi.quantity;
  -- 1 line is_backorder=false (Parfum), 1 line is_backorder=true (Robe)
  SELECT type, quantity_change, notes FROM stock_movements ORDER BY created_at DESC LIMIT 2;
  -- SALE | -1 | (null) — Parfum
  -- SALE |  0 | "Backorder qty=3" — Robe
  ```

### Step 39 — Oversell guard (in-stock product, no backorder)
- Add order. `Sac à main` qty 5. Sac has stock=2, backorder OFF.
- **Expect:** Submit fails with "Stock insuffisant pour Sac à main (disponible: 2)".
- **Sanity:** `SELECT COUNT(*) FROM orders WHERE created_at > NOW() - INTERVAL '10 seconds';` → 0 (transaction rolled back, no order created).

### Step 40 — Bundle order create
- Add order. Pick `Pack Découverte` qty 2.
- **Components needed:** Parfum 1×2=2, Sac 1×2=2.
- Sac has stock=2, so this is the absolute max. Submit.
- **Sanity:**
  ```sql
  SELECT pv.sku, pv.on_hand_quantity, pv.committed_quantity FROM product_variants pv WHERE pv.sku LIKE 'PROD-%';
  -- Parfum: oh 30 (32-2), cm 3 (1+2)
  -- Sac:    oh  0 (2-2),  cm 2 (0+2)
  -- Pack placeholder variant: untouched
  SELECT type, quantity_change, notes FROM stock_movements ORDER BY created_at DESC LIMIT 2;
  -- SALE | -2 | "Bundle component for Pack Découverte"  ×2 rows (Parfum + Sac)
  SELECT COUNT(*) FROM order_items WHERE created_at > NOW() - INTERVAL '10 seconds';
  -- Expect 1 (single line on the placeholder variant, NOT one row per component)
  ```

### Step 41 — Bundle insufficient (atomic rollback)
- Add order. `Pack Découverte` qty 1. Sac is at on_hand=0 now.
- **Expect:** "Stock insuffisant pour Sac à main (disponible: 0)".
- **Sanity:** `SELECT on_hand_quantity FROM product_variants WHERE sku LIKE '%' ORDER BY sku;` → Parfum unchanged (rollback). No new movements.

### Step 42 — Cancel an in-stock order from CONFIRMED
- Pick the order from Step 38 (mixed). It's in PENDING. Move it to CONFIRMED then tap "Annuler".
- **Sanity:**
  ```sql
  -- Parfum (Step 38 reserved 1): oh 30→31, cm 3→2
  -- Robe (backorder 3):           bo  3→0
  SELECT type, quantity_change, notes FROM stock_movements ORDER BY created_at DESC LIMIT 2;
  -- SALE_CANCELLED | +1 | (null)         -- Parfum
  -- SALE_CANCELLED |  0 | "Backorder cancel qty=3" -- Robe
  ```

### Step 43 — Cancel from SHIPPED (parcel returned)
- Create a fresh order with `Parfum Oud` qty 1. Walk PENDING → CONFIRMED → SHIPPED → "Annuler".
- **Expect:** `on_hand` restored, `committed` cleared. Same SQL pattern as Step 42.

### Step 44 — Return on DELIVERED order (allowed)
- Create order `Parfum Oud` qty 2 → walk to DELIVERED.
- Open order detail → "Retour" → enter quantityReturned=1, reason=DEFECTIVE, refund=35000.
- The return is created in PENDING.
- Approve it (PATCH `/orders/:id/returns/:rid` with `status=APPROVED`).
- **Sanity:**
  ```sql
  SELECT type, quantity_change, reference_type FROM stock_movements ORDER BY created_at DESC LIMIT 1;
  -- RETURN | +1 | RETURN
  SELECT on_hand_quantity FROM product_variants WHERE ...;
  -- on_hand restored by 1
  SELECT returned_quantity FROM order_items WHERE order_id=...;
  -- returned_quantity = 1
  ```

### Step 45 — Return on SHIPPED order (auto-cancels parent)
- Create order `Parfum Oud` qty 1 → walk to SHIPPED.
- Initiate return on the order item.
- **Expect:** parent order auto-flips to CANCELLED, return is approved or moot.
- **Sanity:** `SELECT status FROM orders WHERE id=...;` → CANCELLED. Stock movements: `SALE_CANCELLED` row.

### Step 46 — Return blocked: backorder line
- Create order with `Robe Été` qty 1 (backorder). Walk to SHIPPED (or DELIVERED).
- Try return on that item.
- **Expect:** 409 — "Impossible de retourner un article en backorder. Annuler la commande à la place."
- **Sanity:** `SELECT COUNT(*) FROM returns;` → unchanged.

### Step 47 — Return blocked: bundle line
- Use the bundle order from Step 40 (walk it to DELIVERED). Try return on the Pack line.
- **Expect:** 409 — "Impossible de retourner un article de pack. Annuler la commande à la place."

### Step 48 — Idempotency replay (manual sanity)
- The Flutter client generates a new UUID per request, but if you want to verify replay works:
  ```bash
  TOKEN=$(curl -s ... | jq -r .accessToken)
  KEY="manual-replay-test"
  curl -X POST http://localhost:3000/api/v1/variants/$VAR_ID/restock \
    -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BID" \
    -H "Idempotency-Key: $KEY" -H "Content-Type: application/json" \
    -d '{"quantity":5,"costPerUnitMillimes":15000}'
  # Run the same command again. Expect: same movement.id, no new row in stock_movements.
  ```

---

## 7. Reports + sub-screens (Steps 49–55)

### Step 49 — Home dashboard tile
- Home tab → "STOCK FAIBLE" tile.
- **Expect:** badge count = number of variants where `on_hand ≤ threshold` AND `is_active`. Should match `SELECT COUNT(*) FROM product_variants WHERE on_hand_quantity <= COALESCE(low_stock_threshold, 5) AND deleted_at IS NULL;` after the test data above.
- Tap tile → routes to `/stock/low`.

### Step 50 — Low stock list
- **Expect:** `Robe Été` (oh=0, thresh=2), `Sac à main` (oh=0, thresh=5), `Parfum Oud` if oh dropped below 8.
- Tap a row → opens product detail Stock tab.
- **Edge:** restock that variant from this screen if a quick-action button exists; verify list refreshes (provider invalidation).

### Step 51 — Stats screen — Valeur du stock
- Stats tab.
- **Expect:** "Valeur du stock" card showing total `SUM(on_hand × current_avg_cost_millimes)` across active variants. Sanity:
  ```sql
  SELECT SUM(pv.on_hand_quantity * COALESCE(pv.current_avg_cost_millimes, p.base_cost_price))::int / 1000 AS tnd FROM product_variants pv JOIN products p ON p.id=pv.product_id WHERE pv.deleted_at IS NULL AND p.deleted_at IS NULL AND pv.is_active=true;
  ```

### Step 52 — Stats — Top ventes / Produits lents
- Same screen, scroll down.
- **Expect:** Top ventes lists products with the most SALE movement quantity over the period. Produits lents = lowest. Period selector at top (this week / this month).
- Sanity (top sellers this month):
  ```sql
  SELECT p.name, SUM(ABS(sm.quantity_change))::int AS sold
  FROM stock_movements sm JOIN products p ON p.id=sm.product_id
  WHERE sm.type='SALE' AND sm.quantity_change != 0 AND sm.created_at > NOW() - INTERVAL '30 days'
  GROUP BY p.name ORDER BY sold DESC LIMIT 5;
  ```

### Step 53 — Sortie hors-vente · Pertes mini cards
- Same screen.
- **Expect:** `Sortie hors-vente` (sum of MARKETING_GIFT, PERSONAL_USE, SAMPLE) and `Pertes` (DAMAGE, LOST, THEFT, RECOUNT-negative) cards. Each links to `/stock/shrinkage` with the appropriate tab pre-selected.

### Step 54 — Shrinkage screen, both tabs
- Tap `Pertes` link → `/stock/shrinkage?tab=0`.
- **Expect:** list of negative ADJUSTMENT movements grouped by reason.
- Switch to `Sorties hors-vente` tab → list of MARKETING_GIFT/PERSONAL_USE/SAMPLE.
- **Sanity:** counts match SQL groupings.

### Step 55 — Dead stock screen
- Stats → "Voir tous" on Produits lents OR navigate to `/stock/dead`.
- **Expect:** products with no SALE movement in last 60 days. Right now, all products will appear since the test data is recent.
- **Edge case to test later:** seed an old SALE movement (`UPDATE stock_movements SET created_at = NOW() - INTERVAL '90 days' WHERE id=…`) and confirm that variant moves OFF the dead-stock list.

---

## 8. Settings + Cleanup (Steps 56–60)

### Step 56 — Update default low-stock threshold
- Settings → Stock & Alertes → change default from 3 to 5 → save.
- **Expect:** any variant where `low_stock_threshold IS NULL` now uses 5.
- **Sanity:** add a new product with no threshold, verify it shows up in `/stock/low` if stock < 5.

### Step 57 — Toggle backorder default
- Same screen → toggle `Backorder par défaut` → ON → save.
- **Expect:** new products' variants will inherit `backorder_enabled=true`. Existing variants unchanged.
- Verify with a fresh product.

### Step 58 — Push notifications opt-in
- If the screen has notification toggles (low-stock, restock confirmed, rupture), toggle them.
- **Known gap:** no FCM cron yet (`STOCK_MODULE.md` §6.5). Don't expect a phone push during this session — just confirm the toggle persists.
- Sanity: `SELECT * FROM notification_preferences;` if that table is wired.

### Step 59 — Delete a category that has products
- Settings → Catégories → try delete `Parfums`.
- **Expect:** confirmation warning: "Cette catégorie contient X produits. Continuer ?". On confirm, products' `category_id` is set to NULL (FK is ON DELETE SET NULL per schema).
- **Sanity:** `SELECT COUNT(*) FROM products WHERE category_id IS NULL;` matches.

### Step 60 — Cold restart sanity
- Force-quit Flutter app → relaunch (still with `--dart-define=USE_MOCK_STOCK=false`).
- Login → all data persists (products, orders, movements, settings).
- Navigate every screen one more time looking for: skeleton flashes, error boundaries, currency format breaks, French accent rendering, RTL leaks.

---

## 9. Reset between full passes

If you want to start over from scratch:

```bash
psql postgresql://localhost/social_commerce -c "
TRUNCATE TABLE
  stock_movements, bundle_components, returns, order_items, orders,
  variant_attribute_values, attribute_definitions, stock_alert_settings,
  product_variants, product_images, products, processed_images,
  ai_generations, ai_session_photos, ai_sessions, weekly_summaries,
  brand_voice_profiles, customers, ad_campaigns, invoices,
  payments, payment_webhook_events,
  categories, boutique_stock_settings, goals,
  subscriptions, boutiques,
  refresh_tokens, device_tokens, otp_codes,
  notifications, notification_cooldowns, notification_preferences,
  users
RESTART IDENTITY CASCADE;"
redis-cli FLUSHDB
```

---

## 10. Bug-reporting template

When you find an issue, capture:

1. **Step number** from this doc.
2. **What you tapped/typed.**
3. **What you saw vs. expected.**
4. **Backend log line** (terminal running `npm run dev`) — copy the request line + any stack trace.
5. **DB state** — output of the relevant SQL from the §X "Sanity" block.
6. **Screenshot** of the offending screen.

Paste all 6 into the chat and I'll fix.

---

## 11. Known gaps (don't file as bugs)

These are intentionally not implemented yet:

- **No CSV export route** for `/movements` — Historique's "Exporter CSV" button has no backend support. Either client-side generation or queued for next chunk.
- **No FCM cron** — low-stock push notifications won't fire on background. The opt-in toggle persists but nothing emits yet.
- **`PATCH /products/:id/stock`** (legacy) — kept for backward compat; ignore in this round.
- **`stock_quantity` legacy column** — still being dual-written; will be dropped in chunk 10-D-3.
- **Bundle component edit/delete in the picker** — verify per-screen UX.
- **`last_sold_at` indexed column** — not on schema yet; dead-stock query computes from joins. May be slow at 1k+ products.
