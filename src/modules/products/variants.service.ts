import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { assertOwnership } from '../../utils/assert-ownership'
import { BadRequestError, NotFoundError } from '../../utils/errors'
import { generateSku, regenerateSkuOnPromotion } from './sku/sku.service'
import type { CreateVariantInput, UpdateVariantInput } from './variants.schema'

export class VariantService {
  constructor(private prisma: ExtendedPrismaClient) {}

  private formatVariant(variant: any, baseCostPrice: number, baseSellPrice: number) {
    return {
      id: variant.id,
      sku: variant.sku,
      stockQuantity: variant.stockQuantity,
      effectiveCostPrice: variant.costPrice ?? baseCostPrice,
      effectiveSellPrice: variant.sellPrice ?? baseSellPrice,
      costPriceOverride: variant.costPrice,
      sellPriceOverride: variant.sellPrice,
      imageId: variant.imageId,
      isActive: variant.isActive,
      updatedAt: variant.updatedAt,
      attributes: variant.variantAttributeValues?.map((av: any) => ({
        name: av.attributeDefinition.name,
        type: av.attributeDefinition.type,
        value: av.value,
      })) ?? [],
    }
  }

  // ─── List ──────────────────────────────────────────────────────────────────

  async list(productId: string, userId: string, boutiqueId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    const variants = await this.prisma.productVariant.findMany({
      where: { productId, boutiqueId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: {
        variantAttributeValues: {
          include: {
            attributeDefinition: { select: { name: true, type: true } },
          },
        },
      },
    })

    return variants.map(v =>
      this.formatVariant(v, product.baseCostPrice, product.baseSellPrice)
    )
  }

  // ─── Create ────────────────────────────────────────────────────────────────

  async create(productId: string, userId: string, boutiqueId: string, input: CreateVariantInput) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
      include: {
        variants: {
          where: { deletedAt: null, isActive: true },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            sku: true,
            variantAttributeValues: {
              include: {
                attributeDefinition: { select: { name: true } },
              },
            },
          },
        },
      },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    // Normalize all attribute names and values
    const normalizedAttributes = input.attributes.map(attr => ({
      name: attr.name.toLowerCase().trim(),
      value: attr.value.toLowerCase().trim(),
    }))

    // Upsert attribute definitions inline — no pre-creation step
    const definitionIds: Record<string, string> = {}

    for (const attr of normalizedAttributes) {
      const definition = await this.prisma.attributeDefinition.upsert({
        where: {
          boutiqueId_category_name: {
            boutiqueId,
            category: product.category ?? 'uncategorized',
            name: attr.name,
          },
        },
        create: {
          userId,
          boutiqueId,
          category: product.category ?? 'uncategorized',
          name: attr.name,
          type: 'text',
        },
        update: {},
      })
      definitionIds[attr.name] = definition.id
    }

    const sku = await generateSku(
      this.prisma,
      product.category,
      normalizedAttributes.map(a => a.value)
    )

    // IDOR defense: imageId, if supplied, must reference an image of THIS
    // product. Without this check a tenant could attach another product's
    // (or another boutique's) image to their variant and leak its URL via
    // the variant read.
    if (input.imageId) {
      const image = await this.prisma.productImage.findFirst({
        where: { id: input.imageId, productId },
        select: { id: true },
      })
      if (!image) {
        throw new BadRequestError('Invalid imageId for this product.')
      }
    }

    const isFirstPromotion = product.variants.length === 1

    const newVariant = await this.prisma.$transaction(async tx => {
      const variant = await tx.productVariant.create({
        data: {
          productId,
          boutiqueId,
          sku,
          stockQuantity: input.stockQuantity ?? 0,
          costPrice: input.costPrice ?? null,
          sellPrice: input.sellPrice ?? null,
          imageId: input.imageId ?? null,
          variantAttributeValues: {
            create: normalizedAttributes.map(attr => ({
              attributeDefinitionId: definitionIds[attr.name],
              value: attr.value,
            })),
          },
        },
        include: {
          variantAttributeValues: {
            include: {
              attributeDefinition: { select: { name: true, type: true } },
            },
          },
        },
      })

      // Auto-promotion: regenerate default variant SKU on first promotion
      if (isFirstPromotion) {
        const defaultVariant = product.variants[0]
        const defaultAttrValues = defaultVariant.variantAttributeValues.map(
          av => av.attributeDefinition.name
        )
        const newDefaultSku = regenerateSkuOnPromotion(
          defaultVariant.sku,
          product.category,
          defaultAttrValues
        )
        await tx.productVariant.update({
          where: { id: defaultVariant.id },
          data: { sku: newDefaultSku },
        })
      }

      return variant
    })

    return {
      ...this.formatVariant(newVariant, product.baseCostPrice, product.baseSellPrice),
      promoted: isFirstPromotion,
    }
  }

  // ─── Update ────────────────────────────────────────────────────────────────

  async update(
    productId: string,
    variantId: string,
    userId: string,
    boutiqueId: string,
    input: UpdateVariantInput
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId, boutiqueId, deletedAt: null },
    })

    if (!variant) throw new NotFoundError('Variant not found.')

    // IDOR defense (mirrors create) — when a non-null imageId is supplied,
    // it must belong to this product. `null` clears the link.
    if (input.imageId) {
      const image = await this.prisma.productImage.findFirst({
        where: { id: input.imageId, productId },
        select: { id: true },
      })
      if (!image) {
        throw new BadRequestError('Invalid imageId for this product.')
      }
    }

    const updateData: any = {}
    if (input.stockQuantity !== undefined) updateData.stockQuantity = input.stockQuantity
    if ('costPrice' in input) updateData.costPrice = input.costPrice ?? null
    if ('sellPrice' in input) updateData.sellPrice = input.sellPrice ?? null
    if ('imageId' in input) updateData.imageId = input.imageId ?? null
    if (input.isActive !== undefined) updateData.isActive = input.isActive

    const updated = await this.prisma.productVariant.update({
      where: { id: variantId },
      data: updateData,
      include: {
        variantAttributeValues: {
          include: {
            attributeDefinition: { select: { name: true, type: true } },
          },
        },
      },
    })

    return this.formatVariant(updated, product.baseCostPrice, product.baseSellPrice)
  }

  // ─── Delete ────────────────────────────────────────────────────────────────

  async delete(productId: string, variantId: string, userId: string, boutiqueId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
      include: {
        variants: {
          where: { isActive: true, deletedAt: null },
          select: { id: true },
        },
      },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId, boutiqueId, deletedAt: null },
    })

    if (!variant) throw new NotFoundError('Variant not found.')

    if (product.variants.length <= 1) {
      throw new BadRequestError(
        'Cannot delete the only variant. Delete the product instead.'
      )
    }

    await this.prisma.productVariant.update({
      where: { id: variantId },
      data: { deletedAt: new Date(), isActive: false },
    })

    return { success: true }
  }
}