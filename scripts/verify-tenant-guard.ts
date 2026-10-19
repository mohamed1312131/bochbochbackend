/**
 * Smoke test for the tenant-guard Prisma extension.
 *
 * Run: npx tsx scripts/verify-tenant-guard.ts
 *
 * Confirms:
 *   1. Tenant-scoped read without boutiqueId → throws TenantScopeError
 *   2. Tenant-scoped read WITH boutiqueId → does not throw
 *   3. Tenant-scoped create without boutiqueId → throws
 *   4. Non-tenant-scoped read (User) → does not throw
 *   5. prismaUnsafe bypasses the guard
 */
import { prisma, prismaUnsafe } from '../src/plugins/prisma'
import { TenantScopeError } from '../src/lib/prisma-tenant-guard'

let pass = 0
let fail = 0

async function expectThrow(label: string, fn: () => Promise<unknown>) {
  try {
    await fn()
    console.error(`  ❌ ${label} — expected throw, got success`)
    fail++
  } catch (err) {
    if (err instanceof TenantScopeError) {
      console.log(`  ✅ ${label} — threw TenantScopeError`)
      pass++
    } else {
      console.error(`  ❌ ${label} — threw wrong error: ${(err as Error).message}`)
      fail++
    }
  }
}

async function expectNoThrow(label: string, fn: () => Promise<unknown>) {
  try {
    await fn()
    console.log(`  ✅ ${label}`)
    pass++
  } catch (err) {
    if (err instanceof TenantScopeError) {
      console.error(`  ❌ ${label} — threw TenantScopeError: ${err.message}`)
      fail++
    } else {
      // Non-guard errors (e.g. row not found) are acceptable for this test.
      console.log(`  ✅ ${label} — guard allowed (non-guard error: ${(err as Error).name})`)
      pass++
    }
  }
}

async function main() {
  console.log('Tenant-guard verification\n')

  await expectThrow('product.findMany without boutiqueId', () =>
    prisma.product.findMany({ where: { deletedAt: null } }),
  )

  await expectNoThrow('product.findMany WITH boutiqueId', () =>
    prisma.product.findMany({
      where: { boutiqueId: '00000000-0000-0000-0000-000000000000', deletedAt: null },
    }),
  )

  await expectThrow('product.count without boutiqueId', () =>
    prisma.product.count({ where: { userId: 'fake' } }),
  )

  await expectThrow('order.findFirst without boutiqueId', () =>
    prisma.order.findFirst({ where: { id: 'fake' } }),
  )

  await expectThrow('product.create without boutiqueId in data', () =>
    // @ts-expect-error — intentionally missing required field for the test
    prisma.product.create({ data: { name: 'test', userId: 'fake' } }),
  )

  await expectNoThrow('user.findFirst (non-tenant) without boutiqueId', () =>
    prisma.user.findFirst({ where: { email: 'nope@nope.test' } }),
  )

  await expectNoThrow('prismaUnsafe.product.findMany without boutiqueId', () =>
    prismaUnsafe.product.findMany({ where: { deletedAt: null }, take: 1 }),
  )

  await prisma.$disconnect()
  await prismaUnsafe.$disconnect()

  console.log(`\nResult: ${pass} passed, ${fail} failed`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('Fatal:', err)
  process.exit(1)
})
