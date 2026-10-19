import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { BadRequestError, NotFoundError } from '../../utils/errors'
import type { SetBundleComponentsInput } from './bundle.schema'

export class BundleService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async getComponents(productId: string, boutiqueId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null, isBundle: true },
    })
    if (!product) throw new NotFoundError('Bundle introuvable.')

    return this.prisma.bundleComponent.findMany({
      where: { bundleId: productId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        quantity: true,
        component: {
          select: {
            id: true,
            sku: true,
            onHandQuantity: true,
            committedQuantity: true,
            currentAvgCostMillimes: true,
            product: { select: { id: true, name: true } },
            variantAttributeValues: {
              select: {
                value: true,
                attributeDefinition: { select: { name: true } },
              },
            },
          },
        },
      },
    })
  }

  async setComponents(
    productId: string,
    boutiqueId: string,
    input: SetBundleComponentsInput,
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
    })
    if (!product) throw new NotFoundError('Produit introuvable.')

    const variantIds = input.components.map((c) => c.variantId)
    const validVariants = await this.prisma.productVariant.findMany({
      where: {
        id: { in: variantIds },
        boutiqueId,
        deletedAt: null,
      },
      select: { id: true, productId: true },
    })
    if (validVariants.length !== variantIds.length) {
      throw new BadRequestError('Un ou plusieurs variants sont introuvables.')
    }

    if (validVariants.some((v) => v.productId === productId)) {
      throw new BadRequestError('Un bundle ne peut pas se contenir lui-même.')
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: productId },
        data: { isBundle: true },
      })

      await tx.bundleComponent.deleteMany({
        where: { bundleId: productId },
      })

      await tx.bundleComponent.createMany({
        data: input.components.map((c) => ({
          bundleId: productId,
          componentId: c.variantId,
          quantity: c.quantity,
        })),
      })

      return tx.bundleComponent.findMany({
        where: { bundleId: productId },
        include: {
          component: {
            select: {
              id: true,
              sku: true,
              onHandQuantity: true,
              product: { select: { name: true } },
            },
          },
        },
      })
    })
  }
}
