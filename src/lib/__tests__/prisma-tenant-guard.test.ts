import { describe, it, expect } from 'vitest'
import { prisma, prismaUnsafe } from '../../plugins/prisma'
import { TenantScopeError } from '../prisma-tenant-guard'

const FAKE_ID = '00000000-0000-0000-0000-000000000000'

// ─── Read operations ─────────────────────────────────────────────────────────

describe('TenantGuard — reads', () => {
  it('throws TenantScopeError on product.findFirst without boutiqueId', async () => {
    await expect(
      prisma.product.findFirst({ where: { id: FAKE_ID } }),
    ).rejects.toThrow(TenantScopeError)
  })

  it('throws TenantScopeError on product.findMany without boutiqueId', async () => {
    await expect(
      prisma.product.findMany({ where: { deletedAt: null } }),
    ).rejects.toThrow(TenantScopeError)
  })

  it('throws TenantScopeError on order.count without boutiqueId', async () => {
    await expect(
      prisma.order.count({ where: { userId: FAKE_ID } }),
    ).rejects.toThrow(TenantScopeError)
  })

  it('throws TenantScopeError on customer.findMany without boutiqueId', async () => {
    await expect(
      prisma.customer.findMany({ where: { userId: FAKE_ID } }),
    ).rejects.toThrow(TenantScopeError)
  })

  it('allows product.findFirst WITH boutiqueId (returns null, no error)', async () => {
    await expect(
      prisma.product.findFirst({ where: { id: FAKE_ID, boutiqueId: FAKE_ID } }),
    ).resolves.toBeNull()
  })

  it('allows product.findMany WITH boutiqueId', async () => {
    await expect(
      prisma.product.findMany({ where: { boutiqueId: FAKE_ID } }),
    ).resolves.toEqual([])
  })

  it('allows boutiqueId scoped via relation (non-guarded child model)', async () => {
    // OrderItem isn't itself a tenant-scoped model, so the guard passes
    // through; we still verify the query shape works against the real
    // schema with a boutiqueId-bearing parent in the where clause.
    await expect(
      prisma.orderItem.findFirst({ where: { orderId: FAKE_ID, order: { boutiqueId: FAKE_ID } } }),
    ).resolves.toBeNull()
  })
})

// ─── Write operations ─────────────────────────────────────────────────────────

describe('TenantGuard — writes', () => {
  it('throws on product.create without boutiqueId', async () => {
    await expect(
      prisma.product.create({
        data: {
          name: 'test',
          baseCostPrice: 1000,
          baseSellPrice: 2000,
          userId: FAKE_ID,
        } as any,
      }),
    ).rejects.toThrow(TenantScopeError)
  })

  it('throws on productVariant.updateMany without boutiqueId', async () => {
    await expect(
      prisma.productVariant.updateMany({
        where: { productId: FAKE_ID },
        data: { isActive: false },
      }),
    ).rejects.toThrow(TenantScopeError)
  })
})

// ─── Non-tenant models ────────────────────────────────────────────────────────

describe('TenantGuard — non-tenant-scoped models', () => {
  it('does NOT throw on user.findFirst without boutiqueId', async () => {
    await expect(
      prisma.user.findFirst({ where: { id: FAKE_ID } }),
    ).resolves.toBeNull()
  })

  it('does NOT throw on refreshToken (auth table) queries', async () => {
    await expect(
      prisma.refreshToken.findFirst({ where: { tokenHash: 'fake' } }),
    ).resolves.toBeNull()
  })
})

// ─── Escape hatch ─────────────────────────────────────────────────────────────

describe('prismaUnsafe — bypass for cron/admin paths', () => {
  it('allows product.findMany WITHOUT boutiqueId on prismaUnsafe', async () => {
    await expect(
      prismaUnsafe.product.findMany({ where: { deletedAt: null }, take: 1 }),
    ).resolves.toBeDefined()
  })

  it('allows goal.findMany WITHOUT boutiqueId on prismaUnsafe (cron pattern)', async () => {
    await expect(
      prismaUnsafe.goal.findMany({ where: { status: 'ACTIVE' } }),
    ).resolves.toBeDefined()
  })
})
