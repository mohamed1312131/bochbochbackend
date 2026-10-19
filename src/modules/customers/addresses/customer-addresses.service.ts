import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { NotFoundError } from '../../../utils/errors'
import type {
  CreateAddressInput,
  UpdateAddressInput,
} from './customer-addresses.schema'

export interface CustomerAddressResponse {
  id: string
  customerId: string
  label: string | null
  addressLine: string
  city: string
  governorate: string
  deliveryNotes: string | null
  isDefault: boolean
  createdAt: Date
  updatedAt: Date
}

export class CustomerAddressesService {
  constructor(private prisma: ExtendedPrismaClient) {}

  // Mirrors notes service: cross-tenant access yields 404, not 403,
  // so we don't leak existence.
  private async assertCustomer(
    customerId: string,
    boutiqueId: string,
  ): Promise<void> {
    const c = await this.prisma.customer.findFirst({
      where: { id: customerId, boutiqueId, deletedAt: null },
      select: { id: true },
    })
    if (!c) throw new NotFoundError('Customer not found.')
  }

  async list(
    customerId: string,
    _userId: string,
    boutiqueId: string,
  ): Promise<CustomerAddressResponse[]> {
    await this.assertCustomer(customerId, boutiqueId)

    const rows = await this.prisma.customerAddress.findMany({
      where: { customerId, boutiqueId, deletedAt: null },
      // Default first, then createdAt DESC. Boolean DESC puts TRUE first.
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    })

    return rows.map((r) => this.format(r))
  }

  async create(
    customerId: string,
    userId: string,
    boutiqueId: string,
    input: CreateAddressInput,
  ): Promise<CustomerAddressResponse> {
    await this.assertCustomer(customerId, boutiqueId)

    return this.prisma.$transaction(async (tx) => {
      // Single-default invariant: when creating with isDefault=true,
      // unset every other default under the same advisory lock so two
      // parallel "create default" requests don't both succeed.
      if (input.isDefault) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`customer-address:${customerId}`}))`
        await tx.customerAddress.updateMany({
          where: {
            customerId,
            boutiqueId,
            deletedAt: null,
            isDefault: true,
          },
          data: { isDefault: false },
        })
      }

      const created = await tx.customerAddress.create({
        data: {
          boutiqueId,
          userId,
          customerId,
          label: input.label ?? null,
          addressLine: input.addressLine,
          city: input.city,
          governorate: input.governorate,
          deliveryNotes: input.deliveryNotes ?? null,
          isDefault: input.isDefault ?? false,
        },
      })

      return this.format(created)
    })
  }

  async update(
    customerId: string,
    addressId: string,
    _userId: string,
    boutiqueId: string,
    input: UpdateAddressInput,
  ): Promise<CustomerAddressResponse> {
    await this.assertCustomer(customerId, boutiqueId)

    const existing = await this.prisma.customerAddress.findFirst({
      where: {
        id: addressId,
        customerId,
        boutiqueId,
        deletedAt: null,
      },
      select: { id: true },
    })
    if (!existing) throw new NotFoundError('Address not found.')

    const updated = await this.prisma.customerAddress.update({
      where: { id: addressId },
      data: {
        // For nullable-string fields, the Zod schema produces `null`
        // when the caller passed null explicitly, and omits the key
        // otherwise. Spread only the defined keys.
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.addressLine !== undefined
          ? { addressLine: input.addressLine }
          : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.governorate !== undefined
          ? { governorate: input.governorate }
          : {}),
        ...(input.deliveryNotes !== undefined
          ? { deliveryNotes: input.deliveryNotes }
          : {}),
      },
    })
    return this.format(updated)
  }

  async softDelete(
    customerId: string,
    addressId: string,
    _userId: string,
    boutiqueId: string,
  ): Promise<void> {
    await this.assertCustomer(customerId, boutiqueId)

    // CAS-style. Deleting the default just leaves the slot empty —
    // no auto-promote (locked-in decision).
    const result = await this.prisma.customerAddress.updateMany({
      where: {
        id: addressId,
        customerId,
        boutiqueId,
        deletedAt: null,
      },
      data: { deletedAt: new Date() },
    })
    if (result.count === 0) {
      throw new NotFoundError('Address not found.')
    }
  }

  async setDefault(
    customerId: string,
    addressId: string,
    _userId: string,
    boutiqueId: string,
  ): Promise<CustomerAddressResponse> {
    await this.assertCustomer(customerId, boutiqueId)

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.customerAddress.findFirst({
        where: {
          id: addressId,
          customerId,
          boutiqueId,
          deletedAt: null,
        },
        select: { id: true, isDefault: true },
      })
      if (!existing) throw new NotFoundError('Address not found.')

      // Idempotent: already-default re-call just refreshes the row.
      // The lock is still acquired so a concurrent setDefault on a
      // different row can't slip past while we're returning early.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`customer-address:${customerId}`}))`

      if (!existing.isDefault) {
        await tx.customerAddress.updateMany({
          where: {
            customerId,
            boutiqueId,
            deletedAt: null,
            isDefault: true,
            id: { not: addressId },
          },
          data: { isDefault: false },
        })
      }

      const updated = await tx.customerAddress.update({
        where: { id: addressId },
        data: { isDefault: true },
      })
      return this.format(updated)
    })
  }

  private format(row: {
    id: string
    customerId: string
    label: string | null
    addressLine: string
    city: string
    governorate: string
    deliveryNotes: string | null
    isDefault: boolean
    createdAt: Date
    updatedAt: Date
  }): CustomerAddressResponse {
    return {
      id: row.id,
      customerId: row.customerId,
      label: row.label,
      addressLine: row.addressLine,
      city: row.city,
      governorate: row.governorate,
      deliveryNotes: row.deliveryNotes,
      isDefault: row.isDefault,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  }
}
