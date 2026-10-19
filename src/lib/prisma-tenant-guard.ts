import { Prisma } from '@prisma/client'
import { isTenantScopedModel } from './tenant-scoped-models'

const READ_OPS = new Set([
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
])

const WRITE_OPS_WHERE = new Set([
  'updateMany',
  'deleteMany',
])

const CREATE_OPS = new Set([
  'create',
  'createMany',
])

const SINGLE_ROW_BY_ID_OPS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'update',
  'delete',
  'upsert',
])

/**
 * Thrown by the tenant-guard extension when a query against a tenant-scoped
 * model is missing `boutiqueId` in `where` (or `data` for create).
 *
 * If you hit this at runtime, the fix is almost always to thread `boutiqueId`
 * from the authenticated request context into the call site — not to weaken
 * the guard.
 *
 * For genuine cross-boutique paths (admin, cron, migrations), use the
 * `prismaUnsafe` export instead. That client bypasses the guard.
 */
export class TenantScopeError extends Error {
  constructor(model: string, operation: string, reason: string) {
    super(
      `[tenant-guard] ${model}.${operation} blocked: ${reason}. ` +
      `Pass boutiqueId from the authenticated request, or use prismaUnsafe ` +
      `for genuine cross-boutique paths.`,
    )
    this.name = 'TenantScopeError'
  }
}

/**
 * Returns true iff the `where` predicate guarantees the result set is
 * scoped to a single boutique.
 *
 * Rules:
 *   - top-level `boutiqueId: '...'` → OK
 *   - any AND-branch carrying boutiqueId → OK (`OR (a, AND(boutiqueId, b))`
 *     would still fail because the OR top level isn't scoped — see below)
 *   - `OR: [...]` → only OK if EVERY branch independently carries
 *     boutiqueId. A single un-scoped branch can return rows from another
 *     tenant ("OR id=X OR boutiqueId=Y" returns the row matching id=X
 *     regardless of tenant).
 *   - `NOT: ...` → ALWAYS rejected. NOT inverts the predicate, so even
 *     `NOT { boutiqueId: 'x' }` selects every other tenant's rows. There
 *     is no safe way for the guard to verify a NOT clause without parsing
 *     the full boolean tree, so we refuse.
 *
 * If you need a NOT clause for legitimate reasons (e.g. cron / admin),
 * use `prismaUnsafe`.
 */
function whereHasBoutiqueId(where: unknown): boolean {
  if (!where || typeof where !== 'object') return false
  const w = where as Record<string, unknown>

  // NOT inverts the predicate — refuse outright.
  if (w.NOT !== undefined && w.NOT !== null) return false

  if (w.boutiqueId !== undefined && w.boutiqueId !== null) return true

  // AND: any branch carrying boutiqueId scopes the whole AND.
  if (Array.isArray(w.AND)) {
    if (w.AND.some((clause) => whereHasBoutiqueId(clause))) return true
  }
  // AND can also be passed as an object (Prisma accepts both shapes).
  if (w.AND && !Array.isArray(w.AND) && typeof w.AND === 'object') {
    if (whereHasBoutiqueId(w.AND)) return true
  }

  // OR: every branch must independently carry boutiqueId. A single
  // un-scoped branch is enough to leak.
  if (Array.isArray(w.OR)) {
    if (w.OR.length === 0) return false
    return w.OR.every((clause) => whereHasBoutiqueId(clause))
  }

  return false
}

function dataHasBoutiqueId(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false
  const d = data as Record<string, unknown>
  if (d.boutiqueId !== undefined && d.boutiqueId !== null) return true
  const boutique = d.boutique as { connect?: { id?: unknown } } | undefined
  if (boutique?.connect?.id) return true
  return false
}

export const tenantGuardExtension = Prisma.defineExtension({
  name: 'tenant-guard',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!isTenantScopedModel(model)) {
          return query(args)
        }

        const a = args as Record<string, unknown>

        if (READ_OPS.has(operation) || WRITE_OPS_WHERE.has(operation)) {
          if (!whereHasBoutiqueId(a.where)) {
            throw new TenantScopeError(
              model,
              operation,
              'where clause missing boutiqueId',
            )
          }
        } else if (CREATE_OPS.has(operation)) {
          const data = a.data
          if (Array.isArray(data)) {
            if (!data.every((row) => dataHasBoutiqueId(row))) {
              throw new TenantScopeError(
                model,
                operation,
                'createMany rows missing boutiqueId',
              )
            }
          } else if (!dataHasBoutiqueId(data)) {
            throw new TenantScopeError(
              model,
              operation,
              'data missing boutiqueId',
            )
          }
        } else if (SINGLE_ROW_BY_ID_OPS.has(operation)) {
          // findUnique/update/delete/upsert by primary key.
          // The unique `where` is typically `{ id }`, which doesn't carry a
          // boutiqueId. We ALLOW these because the surrounding code is
          // expected to have already verified ownership via a prior
          // findFirst({ where: { id, boutiqueId } }) (the canonical pattern
          // in this codebase). If we blocked them, we'd break every
          // legitimate update-by-id call site.
          //
          // For upsert, additionally require the create branch to carry
          // boutiqueId so a missed-where doesn't silently create
          // un-scoped rows.
          if (operation === 'upsert') {
            const create = a.create
            if (!dataHasBoutiqueId(create)) {
              throw new TenantScopeError(
                model,
                operation,
                'upsert.create missing boutiqueId',
              )
            }
          }
        }

        return query(args)
      },
    },
  },
})
