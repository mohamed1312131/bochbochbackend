# Orders ↔ stock state machine

Authoritative reference for which stock columns change on which
order/return event, and which `stock_movements` row gets recorded.

**Scope:** chunks 10-D-1 and 10-D-2 (order create + status transitions +
returns + backorder accounting + bundle component fan-out).

## Order statuses

```
PENDING → CONFIRMED → SHIPPED → DELIVERED   (terminal)
   ↓         ↓          ↓
   └─────────┴──────────┴────► CANCELLED    (terminal)
```

`DELIVERED` and `CANCELLED` are terminal. Returns are a separate
entity with statuses `PENDING / APPROVED / REJECTED`; `APPROVED` is
the only return state that mutates stock.

## State changes per event

`netQty = item.quantity - item.returnedQuantity` for cancellation
(restores only what hasn't already come back via a return).

### Standard in-stock lines

| Event | `on_hand_quantity` | `committed_quantity` | `backordered_quantity` | `stock_quantity` (legacy) | `stock_movements` row |
|---|---|---|---|---|---|
| Order create — in-stock line | `−qty` | `+qty` | `0` | `−qty` | `type=SALE, quantity_change=−qty` |
| Status `→ CONFIRMED` | 0 | 0 | 0 | 0 | none |
| Status `→ SHIPPED` | 0 | 0 | 0 | 0 | none |
| Status `→ DELIVERED` | 0 | `−qty` | 0 | 0 | none |
| Status `→ CANCELLED` | `+netQty` | `−netQty` | 0 | `+netQty` | `type=SALE_CANCELLED, quantity_change=+netQty` |
| Return `→ APPROVED` (DELIVERED) | `+retQty` | 0 | 0 | `+retQty` | `type=RETURN, quantity_change=+retQty, reference_type=RETURN` |
| Return created on SHIPPED order | auto-cancel fires → same as `→ CANCELLED` above | | | | `type=SALE_CANCELLED` via cancel path; no separate RETURN movement on approval |

All `stock_movements` rows above use `reference_type=ORDER, reference_id=order.id`
unless noted otherwise.

### Backorder lines (`order_items.is_backorder = true`)

Backorder eligibility: `qty > (on_hand − committed)` AND
`variant.backorder_enabled = true`. The flag is frozen on the
`order_items` row at create time; cancel/deliver read from the row,
never from the current variant state.

| Event | `on_hand_quantity` | `committed_quantity` | `backordered_quantity` | `stock_quantity` (legacy) | `stock_movements` row |
|---|---|---|---|---|---|
| Order create — backorder line | 0 | 0 | `+qty` | 0 | `type=SALE, quantity_change=0, stock_before=on_hand, stock_after=on_hand, notes="Backorder qty=N"` |
| Status `→ CONFIRMED` | 0 | 0 | 0 | 0 | none |
| Status `→ SHIPPED` | 0 | 0 | 0 | 0 | none |
| Status `→ DELIVERED` | 0 | 0 | 0 | 0 | none (backorder lines never bumped `committed`, nothing to clear) |
| Status `→ CANCELLED` | 0 | 0 | `−qty` | 0 | `type=SALE_CANCELLED, quantity_change=0, notes="Backorder cancel qty=N"` |
| Return | **BLOCKED** — ConflictError in v1 | | | | none |

#### Backorder eligibility guard

If `qty > available` and `backorder_enabled = false`: ConflictError
`"Stock insuffisant pour {name} (disponible: {N})"` — same message as
the standard oversell error. No order created, no movements written.

### Bundle lines (`product.is_bundle = true`)

Bundle fan-out applies when the ordered variant's product has
`is_bundle = true`. One `order_items` row is created for the bundle's
placeholder variant. All stock mutations reference the component
variants only — the placeholder variant never appears in
`stock_movements`.

Per-component deltas use `qty_per_order = order_qty × component.quantity`
(field name on `bundle_components` is `quantity`, not `qty_per_bundle`).

| Event | `on_hand_quantity` | `committed_quantity` | `backordered_quantity` | `stock_quantity` (legacy) | `stock_movements` row |
|---|---|---|---|---|---|
| Order create — bundle line (per component) | `−qty_per_order` | `+qty_per_order` | 0 | `−qty_per_order` | `type=SALE, quantity_change=−qty_per_order, notes="Bundle component for {bundle_name}"` |
| Status `→ DELIVERED` (per component) | 0 | `−qty_per_order` | 0 | 0 | none |
| Status `→ CANCELLED` (per component) | `+qty_per_order` | `−qty_per_order` | 0 | `+qty_per_order` | `type=SALE_CANCELLED, quantity_change=+qty_per_order, notes="Bundle component cancel for {bundle_name}"` |
| Return | **BLOCKED** — ConflictError in v1 | | | | none |

Bundle create is **atomic**: if any one component has insufficient stock,
the entire transaction rolls back — including UPDATEs and movement
inserts for components that processed successfully earlier in the loop.
Error: `"Stock insuffisant pour {component_name} (disponible: {N})"`.

Bundle lines cannot be backordered in v1 (Decision 6). The bundle
code path bypasses the `backorder_enabled` check entirely.

### Why `committed` holds through SHIPPED

A `SHIPPED` order can transition to `CANCELLED` (delivery refused,
courier returns the parcel). Holding `committed_quantity` until
`DELIVERED` keeps the cancellation path symmetric with cancellation
from earlier states — same SQL, same movement type, no special-case
for "the goods are en route." The seller's status change *is* the
authoritative signal; no workflow gate is enforced here.

### Why `stock_quantity` is still mutated

The 10-A migration installed a trigger that mirrors `stock_quantity`
changes onto `on_hand_quantity` (transitional bridge during dual-
write). Until that trigger is dropped in 10-D-3, both columns must
move together for legacy code reading `stock_quantity` to stay
correct. Every atomic UPDATE in this chunk touches both columns
inside the same statement.

## Idempotency

Every event-driven stock mutation checks for prior `stock_movements`
rows by `(reference_type, reference_id)` before writing. Re-running
an order create or status transition that has already been applied
is a no-op — no double-decrement, no duplicate movement.

| Event | Idempotency key |
|---|---|
| Order create | `(ORDER, order.id)` rows of any type |
| Status → CANCELLED | `(ORDER, order.id)` with type `SALE_CANCELLED` |
| Return → APPROVED | `(RETURN, return.id)` with type `RETURN` |
| Status → DELIVERED | order's `status` column already `DELIVERED` (no movement is created — committed clear is the only side-effect) |

## Concurrency

Per-row safety on the create path uses `WHERE on_hand_quantity -
committed_quantity >= ${qty}`. If 0 rows are returned the
transaction aborts with a French `Stock insuffisant pour {name}
(disponible: {N})` error. Sellers see actionable guidance instead
of a generic "out of stock" toast.

Status transitions use `WHERE status = ${currentStatus}` for
optimistic concurrency on the order itself; the existing pattern
is preserved.

## Returns and `committed_quantity`

Returns are allowed when the parent order is in `SHIPPED` or
`DELIVERED` state. Both paths leave `committed_quantity = 0` at
return-approval time:

- **DELIVERED returns:** `committed_quantity` was cleared by the
  DELIVERED transition; the return record references already-released
  stock. Approval restores `on_hand_quantity` and writes a `RETURN`
  movement.
- **SHIPPED returns:** auto-cancel the parent order (status moves
  to CANCELLED via the standard `OrderService.updateStatus` path —
  not a direct write — so `committed_quantity` is cleared via the
  `SALE_CANCELLED` branch from chunk 10-D-1 Task 5). Stock
  restoration on return approval is then a no-op for that order
  because the cancellation already restored on-hand.

If chunk 11+ adds a path that creates returns from earlier states
or skips the auto-cancel on SHIPPED, the `committed_quantity >=
deliverQty` guard in the DELIVERED transition will fail loud rather
than allowing silent drift.

## Analytics caveat — backorder audit rows

Backorder SALE and SALE_CANCELLED rows have
`stock_before = stock_after = on_hand_at_create_time` and
`quantity_change = 0`. They are intentional zero-quantity audit
records that preserve the one-row-per-line-per-event invariant.

**Do not** filter `stock_movements` by `stock_before != stock_after`
to find "real" stock events — that filter silently drops all backorder
rows. Use one of these instead:

```sql
-- preferred: quantity moved
WHERE quantity_change != 0

-- alternatively: specific movement type + not a backorder note
WHERE type = 'SALE'
  AND (notes IS NULL OR notes NOT LIKE 'Backorder%')
```

The same caveat applies to backorder SALE_CANCELLED rows
(`notes LIKE 'Backorder cancel%'`).

## Out of scope (10-D-3)

- **Trigger removal:** drop `stock_quantity` mirror trigger and
  the `stock_quantity` column. All atomic UPDATEs in 10-D-1/2
  still touch both columns as a dual-write bridge; this cleanup
  removes the redundancy.
- **Backorder fulfillment workflow:** no UI or backend flow for
  converting backordered lines to in-stock SALE rows when restock
  arrives. Queued in CHUNK_11_POLISH.md.
- **Bundle return path:** component-level restoration on return is
  non-trivial (multi-variant fan-out). Blocked in v1; cancel-the-
  order is the seller's workaround. Queued in CHUNK_11_POLISH.md.

## Movement type registry

Adds `SALE_CANCELLED` to the existing 12-type registry. Full set
after 10-D-1:

```
SALE | SALE_CANCELLED | RETURN | ADJUSTMENT | RESTOCK
DAMAGE | THEFT | RECOUNT | INITIAL | BUNDLE_ASSEMBLY
MARKETING_GIFT | PERSONAL_USE | SAMPLE
```

Backend `CHECK` constraint and `STOCK_MOVEMENT_TYPES` array updated
in the same 10-D-1 migration. Flutter `StockMovementType` enum
extension is queued in CHUNK_11_POLISH.md (no V1 UI surfaces it
yet).
