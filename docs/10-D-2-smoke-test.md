# 10-D-2 Smoke Test — Backorder + Bundle Stock Integration

End-to-end manual verification of the backorder accounting and bundle
component fan-out shipped in chunk 10-D-2. The integration test suite
proves the SQL + service logic; this runbook proves the **HTTP routes +
JWT auth + tenant middleware + Flutter-shaped JSON responses** are correct.

Run end-to-end before declaring 10-D-2 ready for the Flutter
chunk-10-C smoke pass.

## Prerequisites

- Backend running locally: `npm run dev` in `social-commerce-backend/`
- Postgres migrated to head (`npx prisma migrate deploy`)
- `jq` and `python3` available
- A test user with valid credentials

---

## Setup — Capture base variables

```bash
# 1) Login
TOKEN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"mohamed1312131@gmail.com","password":"YOUR_PASSWORD"}' \
  | jq -r '.accessToken')
echo "TOKEN: ${TOKEN:0:20}..."

# 2) Boutique ID
BOUTIQUE_ID=$(curl -s http://localhost:3000/api/v1/boutiques \
  -H "Authorization: Bearer $TOKEN" \
  | jq -r '.[0].id')
echo "BOUTIQUE_ID: $BOUTIQUE_ID"

# 3) Pick a regular product/variant with at least 5 on-hand units
curl -s "http://localhost:3000/api/v1/products?limit=20" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '.data[] | select(.isBundle==false) | {id, name, variants: [.variants[] | {id, sku, onHandQuantity, backorderEnabled}]}'

PRODUCT_ID=<paste>
VARIANT_ID=<paste>
```

---

## Setup — Enable backorder on the test variant

Backorder tests require a variant with `backorder_enabled = true` and
enough `on_hand_quantity` **below** the order quantity.

```bash
# Option A — via SQL (fastest for smoke testing)
psql $DATABASE_URL -c "
  UPDATE product_variants
  SET backorder_enabled = true
  WHERE id = '$VARIANT_ID';
"

# Verify the flag is set
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{onHandQuantity, committedQuantity, backorderedQuantity, backorderEnabled}'

# Save baseline on-hand for comparison (e.g. 5)
BASELINE_ON_HAND=<paste onHandQuantity>
```

---

## Setup — Bundle product with components

⚠️ **Known gap:** the "Pack Test" product (`debf49e5-...`) exists in the
DB but has no `bundle_components` rows defined. You must wire up
components before running Tests 4–5.

```bash
# Step 1 — Find the bundle product ID
curl -s "http://localhost:3000/api/v1/products?limit=20" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '.data[] | select(.isBundle==true) | {id, name}'

BUNDLE_PRODUCT_ID=<paste>

# Step 2 — Pick two regular variants to use as components
# (can reuse VARIANT_ID above as one component; pick a second)
COMP_VARIANT_A=$VARIANT_ID        # qtyPerBundle=2
COMP_VARIANT_B=<paste second variant id>  # qtyPerBundle=1

# Step 3 — Wire up the bundle components via API
# (POST /products/:productId/components replaces the component list atomically)
curl -s -X POST \
  "http://localhost:3000/api/v1/products/$BUNDLE_PRODUCT_ID/components" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"components\": [
      {\"variantId\": \"$COMP_VARIANT_A\", \"quantity\": 2},
      {\"variantId\": \"$COMP_VARIANT_B\", \"quantity\": 1}
    ]
  }" | python3 -m json.tool

# Step 4 — Verify components
curl -s "http://localhost:3000/api/v1/products/$BUNDLE_PRODUCT_ID/components" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '.[] | {componentId, quantity}'

# Save baselines for both component variants
COMP_A_ON_HAND=<paste onHandQuantity for COMP_VARIANT_A>
COMP_B_ON_HAND=<paste onHandQuantity for COMP_VARIANT_B>
```

---

## Test 1 — Backorder create

Order more than available. Expect `backordered_quantity` to increase;
`on_hand` and `committed` unchanged.

```bash
# Ensure on_hand is below order quantity (e.g. set to 2 via restock/adjust if needed)
# Then order 5 units when only 2 are on-hand:
ORDER_ID=$(curl -s -X POST http://localhost:3000/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"customer\": {\"name\":\"Backorder Buyer\",\"phone\":\"+21629910001\"},
    \"items\": [{\"productId\":\"$PRODUCT_ID\",\"variantId\":\"$VARIANT_ID\",\"quantity\":5,\"unitPrice\":10000}],
    \"shippingCost\": 0, \"discountAmount\": 0, \"adSpend\": 0
  }" | jq -r '.id')
echo "ORDER_ID: $ORDER_ID"

# Check stock state
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{onHandQuantity, committedQuantity, backorderedQuantity}'

# Check SALE movement
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=5" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$ORDER_ID'") | {type, quantityChange, stockBefore, stockAfter, notes}]'

# Check order item has isBackorder flag
curl -s "http://localhost:3000/api/v1/orders/$ORDER_ID" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '.items[0] | {quantity, isBackorder}'
```

**Expected:**
- `onHandQuantity` = baseline (unchanged)
- `committedQuantity` = 0 (unchanged)
- `backorderedQuantity` = 5
- 1 movement: `type=SALE`, `quantityChange=0`, `stockBefore=stockAfter=baseline`,
  `notes="Backorder qty=5"`
- `items[0].isBackorder = true`

---

## Test 2 — Mixed order (in-stock + backorder line in same order)

```bash
# Reset: ensure COMP_VARIANT_A has enough on-hand (e.g. 10), VARIANT_ID has <5
# Then order both in the same request:

MIXED_ORDER_ID=$(curl -s -X POST http://localhost:3000/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"customer\": {\"name\":\"Mixed Buyer\",\"phone\":\"+21629910002\"},
    \"items\": [
      {\"productId\":\"$PRODUCT_ID\",\"variantId\":\"$VARIANT_ID\",\"quantity\":5,\"unitPrice\":10000},
      {\"productId\":\"<comp_a_product_id>\",\"variantId\":\"$COMP_VARIANT_A\",\"quantity\":3,\"unitPrice\":8000}
    ],
    \"shippingCost\": 0, \"discountAmount\": 0, \"adSpend\": 0
  }" | jq -r '.id')
echo "MIXED_ORDER_ID: $MIXED_ORDER_ID"

# Check both variants' stock states
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{backorderedQuantity, onHandQuantity, committedQuantity}'

curl -s "http://localhost:3000/api/v1/variants/$COMP_VARIANT_A/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{onHandQuantity, committedQuantity}'

# Both movements reference the same order ID
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=5" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$MIXED_ORDER_ID'") | {type, quantityChange, notes}]'
```

**Expected:**
- `VARIANT_ID`: `backorderedQuantity=5`, `onHand` and `committed` unchanged
  → SALE row: `quantityChange=0`, `notes="Backorder qty=5"`
- `COMP_VARIANT_A`: `onHand` decreased by 3, `committed` increased by 3
  → SALE row: `quantityChange=-3`
- Both SALE rows have `referenceId = $MIXED_ORDER_ID`

---

## Test 3 — Backorder cancel

Reuse `$ORDER_ID` from Test 1 (the pure backorder order, still PENDING).

```bash
curl -s -X PATCH http://localhost:3000/api/v1/orders/$ORDER_ID/status \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"status":"CANCELLED"}' | jq '.status'

# backordered_quantity should be back to 0
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{onHandQuantity, committedQuantity, backorderedQuantity}'

# Two 0-qty movements for this order
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=10" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$ORDER_ID'") | {type, quantityChange, notes}]'
```

**Expected:**
- `backorderedQuantity = 0`; `onHand` and `committed` unchanged from baseline
- 2 movements for `$ORDER_ID`:
  - `{type: "SALE", quantityChange: 0, notes: "Backorder qty=5"}`
  - `{type: "SALE_CANCELLED", quantityChange: 0, notes: "Backorder cancel qty=5"}`

---

## Test 4 — Bundle create

Order 2 units of the bundle. Expect component variants to be decremented
proportionally; no movement on the bundle placeholder variant.

```bash
# Verify bundle components are wired (see Setup section above)
# COMP_VARIANT_A: qtyPerBundle=2 → decremented by 2×2=4
# COMP_VARIANT_B: qtyPerBundle=1 → decremented by 2×1=2

BUNDLE_ORDER_ID=$(curl -s -X POST http://localhost:3000/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"customer\": {\"name\":\"Bundle Buyer\",\"phone\":\"+21629910003\"},
    \"items\": [{\"productId\":\"$BUNDLE_PRODUCT_ID\",\"variantId\":\"<bundle_variant_id>\",\"quantity\":2,\"unitPrice\":30000}],
    \"shippingCost\": 0, \"discountAmount\": 0, \"adSpend\": 0
  }" | jq -r '.id')
echo "BUNDLE_ORDER_ID: $BUNDLE_ORDER_ID"

# Component A: on_hand should have dropped by 4
curl -s "http://localhost:3000/api/v1/variants/$COMP_VARIANT_A/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{onHandQuantity, committedQuantity}'

# Component B: on_hand should have dropped by 2
curl -s "http://localhost:3000/api/v1/variants/$COMP_VARIANT_B/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{onHandQuantity, committedQuantity}'

# Movements for the bundle order — should be 2 rows (one per component)
curl -s "http://localhost:3000/api/v1/variants/$COMP_VARIANT_A/movements?limit=5" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$BUNDLE_ORDER_ID'") | {type, quantityChange, notes}]'

curl -s "http://localhost:3000/api/v1/variants/$COMP_VARIANT_B/movements?limit=5" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$BUNDLE_ORDER_ID'") | {type, quantityChange, notes}]'

# Order should have exactly 1 item (the bundle placeholder)
curl -s "http://localhost:3000/api/v1/orders/$BUNDLE_ORDER_ID" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{itemCount: (.items | length), item: .items[0] | {quantity, isBackorder}}'
```

**Expected:**
- `COMP_VARIANT_A.onHand = baseline − 4`, `committedQuantity` + 4
- `COMP_VARIANT_B.onHand = baseline − 2`, `committedQuantity` + 2
- Both SALE movements: `quantityChange < 0`, `notes = "Bundle component for <bundle_name>"`
- No movement on the bundle placeholder variant (query `/movements` for
  the bundle's placeholder `variantId` — should return 0 rows for this order)
- Order has exactly 1 item, `isBackorder = false`

---

## Test 5 — Bundle insufficient stock

Reduce one component to 0, attempt a bundle order, expect rollback.

```bash
# Bring COMP_VARIANT_B to 0 via adjustment (or SQL)
psql $DATABASE_URL -c "
  UPDATE product_variants
  SET on_hand_quantity = 0, stock_quantity = 0, committed_quantity = 0
  WHERE id = '$COMP_VARIANT_B';
"

# Attempt bundle order — should fail
curl -i -X POST http://localhost:3000/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"customer\": {\"name\":\"Fail Buyer\",\"phone\":\"+21629910004\"},
    \"items\": [{\"productId\":\"$BUNDLE_PRODUCT_ID\",\"variantId\":\"<bundle_variant_id>\",\"quantity\":2,\"unitPrice\":30000}],
    \"shippingCost\": 0, \"discountAmount\": 0, \"adSpend\": 0
  }"

# COMP_VARIANT_A should be UNCHANGED (transaction rolled back)
curl -s "http://localhost:3000/api/v1/variants/$COMP_VARIANT_A/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '{onHandQuantity, committedQuantity}'
```

**Expected response:**
```
HTTP/1.1 409 Conflict

{
  "statusCode": 409,
  "error": "Conflict",
  "message": "Stock insuffisant pour <componentBName> (disponible: 0)"
}
```

- `COMP_VARIANT_A.onHand` = same as before the attempt (rollback verified)
- No new movements for either component variant referencing this attempted order
- No new order in `GET /orders`

---

## Troubleshooting

- **`Le pack ... n'a pas de composants définis`** → bundle product has no
  components wired. Run the Setup bundle section above with
  `POST /products/$BUNDLE_PRODUCT_ID/components`.
- **Test 1 creates a normal SALE (quantityChange != 0) instead of backorder**
  → `backorder_enabled` is still false on the variant. Re-run the SQL
  `UPDATE product_variants SET backorder_enabled = true WHERE id = '...'`.
- **Test 4 bundle order returns 409 unexpectedly** → one of the component
  variants doesn't have enough on-hand. Check both via `/stock-state` and
  restock if needed.
- **Bundle placeholder variant shows up in movements** → production bug;
  report with the order ID and both variant IDs.
- **`État du stock incohérent` on bundle cancel** → `committed_quantity`
  on a component variant went negative. Reset via SQL:
  ```sql
  UPDATE product_variants SET committed_quantity = 0 WHERE id = '<id>';
  ```
- **401** → token expired (15 min). Re-run the login step.
- **403** → `X-Boutique-Id` header missing.

---

## Analytics sanity check (optional)

Run this after all tests to confirm the analytics caveat is respected:

```sql
-- All backorder rows have quantity_change = 0
SELECT COUNT(*) FROM stock_movements
WHERE boutique_id = '<BOUTIQUE_ID>'
  AND notes LIKE 'Backorder%'
  AND quantity_change != 0;
-- Expected: 0

-- Safe filter for "real" stock events (excludes backorder audit rows)
SELECT type, SUM(quantity_change)
FROM stock_movements
WHERE boutique_id = '<BOUTIQUE_ID>'
  AND quantity_change != 0
GROUP BY type;
```
