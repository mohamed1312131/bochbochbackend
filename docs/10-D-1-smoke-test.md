# 10-D-1 Smoke Test — Order ↔ Stock Integration

End-to-end manual verification of the order/return → stock-movement
wiring shipped in chunk 10-D-1. The integration test suite
(`src/modules/orders/__tests__/order-stock-integration.test.ts`)
proves the SQL + service logic; this runbook proves the **HTTP
routes + JWT auth + tenant middleware + Flutter-shaped JSON
responses** are correct.

Run end-to-end before declaring 10-D-1 ready for the Flutter
chunk-10-C smoke pass.

## Prerequisites

- Backend running locally: `npm run dev` in `social-commerce-backend/`
- Postgres reachable on `localhost:5432` and migrated to head
  (`npx prisma migrate deploy`)
- A test user with valid credentials (e.g. `mohamed1312131@gmail.com`
  from the chunk 10-C verification, or any seeded user)
- A product variant with at least 5 units of `on_hand_quantity`
- `jq` and `python3` available for response prettifying

---

## Setup — Capture variables

```bash
# 1) Login. Adjust the credentials.
TOKEN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"mohamed1312131@gmail.com","password":"YOUR_PASSWORD"}' \
  | jq -r '.accessToken')
echo "TOKEN: ${TOKEN:0:20}..."

# 2) Capture boutique id (uses the user's earliest active boutique
#    when X-Boutique-Id header isn't sent)
BOUTIQUE_ID=$(curl -s http://localhost:3000/api/v1/boutiques \
  -H "Authorization: Bearer $TOKEN" \
  | jq -r '.[0].id')
echo "BOUTIQUE_ID: $BOUTIQUE_ID"

# 3) Capture a product + variant with enough stock
curl -s "http://localhost:3000/api/v1/products?limit=20" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '.data[] | {id, name, variants: .variants | map({id, sku, stockQuantity})}'

# Manually pick PRODUCT_ID + VARIANT_ID from the JSON above where
# variants[].stockQuantity >= 5, then:
PRODUCT_ID=<paste>
VARIANT_ID=<paste>

# 4) Verify available stock
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | python3 -m json.tool

# Note the onHandQuantity, committedQuantity, availableQuantity.
# Save baseline for comparison:
BASELINE_ON_HAND=<paste from JSON>
BASELINE_COMMITTED=<paste from JSON>
```

---

## Test 1 — Create order, observe SALE movement

```bash
ORDER_ID=$(curl -s -X POST http://localhost:3000/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"customer\": {\"name\":\"Smoke Buyer\",\"phone\":\"+21629900001\"},
    \"items\": [{\"productId\":\"$PRODUCT_ID\",\"variantId\":\"$VARIANT_ID\",\"quantity\":2,\"unitPrice\":10000}],
    \"shippingCost\": 0, \"discountAmount\": 0, \"adSpend\": 0
  }" | jq -r '.id')
echo "ORDER_ID: $ORDER_ID"

# Verify stock dropped by 2, committed up by 2
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | python3 -m json.tool

# Verify a SALE row exists, scoped to this order
curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=5" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '.data[] | select(.referenceId=="'$ORDER_ID'")'
```

**Expected:**
- `onHandQuantity` = baseline − 2
- `committedQuantity` = baseline + 2
- `availableQuantity` = baseline − 2
- 1 movement: `type=SALE`, `quantityChange=-2`, `referenceType=ORDER`,
  `referenceId=$ORDER_ID`
- Response wrapping: `/movements` returns `{data, nextCursor, hasMore}`

---

## Test 2 — Cancel order, observe SALE_CANCELLED + restore

```bash
curl -s -X PATCH http://localhost:3000/api/v1/orders/$ORDER_ID/status \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"status":"CANCELLED"}' | jq '.status'

curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | python3 -m json.tool

curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=5" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$ORDER_ID'") | {type, quantityChange}]'
```

**Expected:**
- `onHandQuantity` back to baseline; `committedQuantity` = baseline value
- 2 movements for `$ORDER_ID`: `[{type:SALE, qty:-2}, {type:SALE_CANCELLED, qty:+2}]`

---

## Test 3 — Full happy-path lifecycle (DELIVERED clears committed)

```bash
ORDER_ID=$(curl -s -X POST http://localhost:3000/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"customer\": {\"name\":\"Smoke Buyer\",\"phone\":\"+21629900002\"},
    \"items\": [{\"productId\":\"$PRODUCT_ID\",\"variantId\":\"$VARIANT_ID\",\"quantity\":3,\"unitPrice\":10000}],
    \"shippingCost\": 0, \"discountAmount\": 0, \"adSpend\": 0
  }" | jq -r '.id')

# After create: onHand -3, committed +3
# Walk the lifecycle:
for STATUS in CONFIRMED SHIPPED DELIVERED; do
  echo "=== $STATUS ==="
  curl -s -X PATCH http://localhost:3000/api/v1/orders/$ORDER_ID/status \
    -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
    -H 'Content-Type: application/json' \
    -d "{\"status\":\"$STATUS\"}" | jq '.status'
  curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
    -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
    | jq '{onHand: .onHandQuantity, committed: .committedQuantity}'
done
```

**Expected:**
- `CONFIRMED` and `SHIPPED`: `onHand = baseline−3`, `committed = +3` (unchanged)
- `DELIVERED`: `onHand = baseline−3` (unchanged), `committed = 0` (cleared)
- Movements list for the order: still exactly 1 row (the original SALE).
  No new movement on any of the three transitions.

Each transition should round-trip in ~50ms.

---

## Test 4 — Return on DELIVERED, observe RETURN movement

Reuses `$ORDER_ID` from Test 3 (now `DELIVERED` with 3 units).

```bash
ORDER_ITEM_ID=$(curl -s http://localhost:3000/api/v1/orders/$ORDER_ID \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq -r '.items[0].id')

RETURN_ID=$(curl -s -X POST http://localhost:3000/api/v1/orders/$ORDER_ID/returns \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"orderItemId\":\"$ORDER_ITEM_ID\",
    \"quantityReturned\": 1,
    \"reason\":\"DEFECTIVE\",
    \"refundAmount\": 10000,
    \"returnShippingCost\": 0
  }" | jq -r '.id')
echo "RETURN_ID: $RETURN_ID"

curl -s -X PATCH http://localhost:3000/api/v1/orders/$ORDER_ID/returns/$RETURN_ID/status \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"status":"APPROVED"}' | jq '.status'

curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/stock-state" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | python3 -m json.tool

curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=5" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$RETURN_ID'") | {type, quantityChange, referenceType}]'

curl -s http://localhost:3000/api/v1/orders/$ORDER_ID \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '.items[0] | {quantity, returnedQuantity}'
```

**Expected:**
- `onHandQuantity` = previous − 3 + 1 (return restores 1)
- `committedQuantity` = 0 (unchanged from DELIVERED)
- 1 RETURN movement: `qty=+1`, `referenceType=RETURN`, `referenceId=$RETURN_ID`
- `items[0].returnedQuantity = 1`

---

## Test 5 — Return on SHIPPED, auto-cancel path

```bash
ORDER_ID=$(curl -s -X POST http://localhost:3000/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"customer\": {\"name\":\"Smoke Buyer\",\"phone\":\"+21629900003\"},
    \"items\": [{\"productId\":\"$PRODUCT_ID\",\"variantId\":\"$VARIANT_ID\",\"quantity\":2,\"unitPrice\":10000}],
    \"shippingCost\": 0, \"discountAmount\": 0, \"adSpend\": 0
  }" | jq -r '.id')

for STATUS in CONFIRMED SHIPPED; do
  curl -s -X PATCH http://localhost:3000/api/v1/orders/$ORDER_ID/status \
    -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
    -H 'Content-Type: application/json' \
    -d "{\"status\":\"$STATUS\"}" > /dev/null
done

ORDER_ITEM_ID=$(curl -s http://localhost:3000/api/v1/orders/$ORDER_ID \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq -r '.items[0].id')

RETURN_ID=$(curl -s -X POST http://localhost:3000/api/v1/orders/$ORDER_ID/returns \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"orderItemId\":\"$ORDER_ITEM_ID\",
    \"quantityReturned\": 1,
    \"reason\":\"CHANGED_MIND\",
    \"refundAmount\": 10000,
    \"returnShippingCost\": 0
  }" | jq -r '.id')

# Order should now be CANCELLED (auto-cancel triggered)
curl -s http://localhost:3000/api/v1/orders/$ORDER_ID \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '.status'

curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=10" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$ORDER_ID'") | {type, quantityChange}]'

# Now approve the return — should NOT add a RETURN movement
curl -s -X PATCH http://localhost:3000/api/v1/orders/$ORDER_ID/returns/$RETURN_ID/status \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"status":"APPROVED"}' > /dev/null

curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=10" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$RETURN_ID'") | {type}]'
```

**Expected:**
- After return creation: `order.status === "CANCELLED"`
- Movements for `$ORDER_ID`: `[{type:SALE, qty:-2}, {type:SALE_CANCELLED, qty:+2}]`
- `onHandQuantity` back to pre-Test-5 baseline; full 2 units restored
- After return approval: movements for `$RETURN_ID` is `[]` (empty —
  no double-restore, discrimination via `order.status === "CANCELLED"`
  skipped the stock work)

---

## Test 6 — Insufficient stock returns French ConflictError

```bash
curl -i -X POST http://localhost:3000/api/v1/orders \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d "{
    \"customer\": {\"name\":\"Greedy Buyer\",\"phone\":\"+21629900004\"},
    \"items\": [{\"productId\":\"$PRODUCT_ID\",\"variantId\":\"$VARIANT_ID\",\"quantity\":999,\"unitPrice\":10000}],
    \"shippingCost\": 0, \"discountAmount\": 0, \"adSpend\": 0
  }"
```

**Expected response:**
```
HTTP/1.1 409 Conflict
Content-Type: application/json

{
  "statusCode": 409,
  "error": "Conflict",
  "message": "Stock insuffisant pour <productName> (disponible: <N>)"
}
```

- Stock state unchanged (re-check `/stock-state`)
- No new movements (filter `/movements` for the would-be order — empty)
- No new order in `GET /orders` (transaction rollback also reverted
  the order row)

---

## Test 7 — Idempotent re-cancel

Use any `$ORDER_ID` already in `CANCELLED` state from previous tests.

```bash
curl -s -X PATCH http://localhost:3000/api/v1/orders/$ORDER_ID/status \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"status":"CANCELLED"}' | jq '.status'

curl -s "http://localhost:3000/api/v1/variants/$VARIANT_ID/movements?limit=20" \
  -H "Authorization: Bearer $TOKEN" -H "X-Boutique-Id: $BOUTIQUE_ID" \
  | jq '[.data[] | select(.referenceId=="'$ORDER_ID'" and .type=="SALE_CANCELLED")] | length'
```

**Expected:**
- `200 OK` with `status: "CANCELLED"` (the existing same-status guard
  short-circuits without re-running the cancel branch)
- SALE_CANCELLED count for `$ORDER_ID` is exactly **1**, not 2.

---

## Cleanup

Optional. Test orders/returns persist in the DB unless manually
deleted. They don't break subsequent runs but accumulate. To wipe
the smoke-test rows for a given boutique:

```sql
-- Run inside psql against the local social_commerce DB.
DELETE FROM stock_movements
WHERE boutique_id = '<BOUTIQUE_ID>'
  AND notes IN ('DEFECTIVE','CHANGED_MIND')
  OR reference_id IN (SELECT id FROM orders WHERE notes LIKE 'smoke%');
DELETE FROM returns WHERE order_id IN (
  SELECT id FROM orders WHERE notes LIKE 'smoke%'
);
DELETE FROM order_items WHERE order_id IN (
  SELECT id FROM orders WHERE notes LIKE 'smoke%'
);
DELETE FROM orders WHERE notes LIKE 'smoke%';
```

(If you didn't tag your smoke orders via `notes`, delete by the
specific UUIDs you captured during the run.)

---

## Troubleshooting

- **401 Unauthorized** → access token expired (15 min lifespan).
  Re-run the login step at the top.
- **403 Forbidden** → `X-Boutique-Id` header missing or doesn't
  match the boutique implied by the URL. The header is required on
  every request after login.
- **500 with Prisma stack trace** → likely a UUID validation gap
  in route params (chunk 11 polish item). Use exact UUIDs captured
  from earlier responses, not placeholders. If the error mentions
  `invalid input syntax for type uuid`, you pasted a literal
  `<paste>` placeholder.
- **`ConflictError "état du stock incohérent"` on cancel** →
  `committed_quantity` invariant violated (a prior test left dirty
  state, or someone manually edited the row). Reset via direct SQL:
  ```sql
  UPDATE product_variants
     SET committed_quantity = 0
   WHERE id = '<VARIANT_ID>';
  ```
- **Movement list empty after a successful create** → check the
  `referenceType` filter; this runbook scopes by `referenceId`
  alone, but the `/movements` endpoint may paginate past your
  expected row if other activity is happening. Bump `limit=20`.
- **`Stock insuffisant`** error on Test 1 unexpectedly → the picked
  variant doesn't have enough on-hand. Re-run the setup step and
  pick a different variant or restock first via
  `POST /api/v1/variants/$VARIANT_ID/restock`.
