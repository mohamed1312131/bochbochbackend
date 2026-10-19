import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { assertOwnership } from '../../utils/assert-ownership'
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors'
import { captureEvent } from '../../lib/posthog-client'
import { generateSku } from './sku/sku.service'
import {
  PRODUCT_LIMITS,
  MAX_IMAGES_PER_PRODUCT,
  type SubscriptionTier,
} from './products.types'
import type {
  CreateProductInput,
  UpdateProductInput,
  QuickStockUpdateInput,
  AttachImageInput,
  ListProductsQuery,
} from './products.schema'

export class ProductService {
  constructor(private prisma: ExtendedPrismaClient) {}

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private decodeCursor(cursor: string): Date {
    return new Date(Buffer.from(cursor, 'base64').toString('utf-8'))
  }

  private encodeCursor(date: Date): string {
    return Buffer.from(date.toISOString()).toString('base64')
  }

  private resolvePrice(
    variantPrice: number | null,
    basePrice: number
  ): number {
    return variantPrice ?? basePrice
  }

  private formatVariant(
    variant: any,
    baseCostPrice: number,
    baseSellPrice: number
  ) {
    return {
      id: variant.id,
      sku: variant.sku,
      stockQuantity: variant.stockQuantity,
      onHandQuantity: variant.onHandQuantity,
      committedQuantity: variant.committedQuantity,
      backorderedQuantity: variant.backorderedQuantity,
      availableQuantity: variant.onHandQuantity - variant.committedQuantity,
      lowStockThreshold: variant.lowStockThreshold,
      backorderEnabled: variant.backorderEnabled,
      currentAvgCostMillimes: variant.currentAvgCostMillimes,
      effectiveCostPrice: this.resolvePrice(variant.costPrice, baseCostPrice),
      effectiveSellPrice: this.resolvePrice(variant.sellPrice, baseSellPrice),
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

  private formatFullProduct(product: any) {
    const activeVariants = product.variants.filter((v: any) => !v.deletedAt)
    return {
      id: product.id,
      name: product.name,
      description: product.description,
      category: product.category,
      categoryId: product.categoryId,
      isBundle: product.isBundle,
      baseCostPrice: product.baseCostPrice,
      baseSellPrice: product.baseSellPrice,
      isActive: product.isActive,
      isMultiVariant: activeVariants.length > 1,
      images: product.images,
      variants: activeVariants.map((v: any) =>
        this.formatVariant(v, product.baseCostPrice, product.baseSellPrice)
      ),
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
    }
  }

  // ─── List ──────────────────────────────────────────────────────────────────

  async list(userId: string, boutiqueId: string, query: ListProductsQuery) {
    const { cursor, limit, name, category, isActive } = query

    const where: any = {
      userId,
      boutiqueId,
      deletedAt: null,
    }

    if (name) where.name = { contains: name, mode: 'insensitive' }
    if (category !== undefined) where.category = category
    if (isActive !== undefined) where.isActive = isActive
    if (cursor) where.createdAt = { lt: this.decodeCursor(cursor) }

    const products = await this.prisma.product.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      select: {
        id: true,
        name: true,
        category: true,
        baseCostPrice: true,
        baseSellPrice: true,
        isActive: true,
        createdAt: true,
        images: {
          where: { isPrimary: true },
          take: 1,
          select: { url: true },
        },
        variants: {
          where: { isActive: true, deletedAt: null },
          select: {
            stockQuantity: true,
            stockAlertSettings: {
              where: { isActive: true },
              select: { threshold: true },
              take: 1,
            },
          },
        },
      },
    })

    const hasMore = products.length > limit
    const page = hasMore ? products.slice(0, limit) : products

    const data = page.map(p => {
      const totalStock = p.variants.reduce(
        (sum, v) => sum + v.stockQuantity, 0
      )
      const hasLowStock = p.variants.some(v => {
        const threshold = v.stockAlertSettings[0]?.threshold ?? 5
        return v.stockQuantity <= threshold
      })

      return {
        id: p.id,
        name: p.name,
        category: p.category,
        baseCostPrice: p.baseCostPrice,
        baseSellPrice: p.baseSellPrice,
        primaryImageUrl: p.images[0]?.url ?? null,
        totalStock,
        hasLowStock,
        isActive: p.isActive,
        isMultiVariant: p.variants.length > 1,
        createdAt: p.createdAt,
      }
    })

    const nextCursor = hasMore
      ? this.encodeCursor(page[page.length - 1].createdAt)
      : null

    return { data, nextCursor, hasMore }
  }

  // ─── Get by ID ─────────────────────────────────────────────────────────────

  async getById(productId: string, userId: string, boutiqueId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
      include: {
        images: { orderBy: { displayOrder: 'asc' } },
        variants: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'asc' },
          include: {
            variantAttributeValues: {
              include: {
                attributeDefinition: {
                  select: { name: true, type: true },
                },
              },
            },
          },
        },
      },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    return this.formatFullProduct(product)
  }

  // ─── Create ────────────────────────────────────────────────────────────────

  async create(
    userId: string,
    boutiqueId: string,
    tier: SubscriptionTier,
    input: CreateProductInput
  ) {
    const limit = PRODUCT_LIMITS[tier]

    if (input.baseCostPrice >= input.baseSellPrice) {
      throw new BadRequestError(
        'Sell price must be greater than cost price.'
      )
    }

    // IDOR defense: if categoryId is supplied, verify it belongs to this
    // boutique BEFORE acquiring the advisory lock. Foreign categoryId would
    // otherwise let a tenant attach products to another boutique's category.
    if (input.categoryId) {
      const category = await this.prisma.category.findFirst({
        where: { id: input.categoryId, boutiqueId, deletedAt: null },
        select: { id: true },
      })
      if (!category) {
        throw new BadRequestError('Invalid category for this boutique.')
      }
    }

    const multiVariant = Boolean(input.variants && input.variants.length > 0)

    // Normalize multi-variant attributes upfront. Names + values are stored
    // lowercased + trimmed so "Couleur"/"couleur" collide on the unique
    // (boutiqueId, category, name) constraint.
    const normalizedVariantInputs = multiVariant
      ? input.variants!.map(v => ({
          stockQuantity: v.stockQuantity,
          costPrice: v.costPrice ?? null,
          sellPrice: v.sellPrice ?? null,
          attributes: v.attributes.map(a => ({
            name: a.name.toLowerCase().trim(),
            value: a.value.toLowerCase().trim(),
          })),
        }))
      : []

    // Pre-generate SKUs outside the transaction. sku_sequence is its own
    // atomic counter; pre-generating avoids holding the advisory lock while
    // we round-trip nextval() N times. Wasted sequence numbers on rollback
    // are harmless.
    const skus = multiVariant
      ? await Promise.all(
          normalizedVariantInputs.map(v =>
            generateSku(
              this.prisma,
              input.category,
              v.attributes.map(a => a.value)
            )
          )
        )
      : [await generateSku(this.prisma, input.category, [])]

    // Serialize product creates per user via Postgres advisory lock so the
    // limit check and insert can't be split by a concurrent request. The
    // lock is held for the duration of this transaction and released on
    // commit/rollback. See AUDIT_CONCURRENCY.md P1.
    const product = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`products:${userId}`}))`

      if (limit !== Infinity) {
        const count = await tx.product.count({
          where: { userId, boutiqueId, deletedAt: null },
        })
        if (count >= limit) {
          throw new BadRequestError(
            'Product limit reached. Upgrade to PRO for unlimited products.'
          )
        }
      }

      const variantsCreate = multiVariant
        ? await (async () => {
            // Collect every distinct attribute name across all incoming
            // variants and upsert one AttributeDefinition per (boutique,
            // category, name). Names already normalized above.
            const attrNames = new Set<string>()
            for (const v of normalizedVariantInputs) {
              for (const a of v.attributes) attrNames.add(a.name)
            }
            const definitionIds: Record<string, string> = {}
            for (const name of attrNames) {
              const def = await tx.attributeDefinition.upsert({
                where: {
                  boutiqueId_category_name: {
                    boutiqueId,
                    category: input.category ?? 'uncategorized',
                    name,
                  },
                },
                create: {
                  userId,
                  boutiqueId,
                  category: input.category ?? 'uncategorized',
                  name,
                  type: 'text',
                },
                update: {},
              })
              definitionIds[name] = def.id
            }

            return normalizedVariantInputs.map((v, i) => ({
              boutiqueId,
              sku: skus[i],
              stockQuantity: v.stockQuantity,
              onHandQuantity: v.stockQuantity,
              costPrice: v.costPrice,
              sellPrice: v.sellPrice,
              lowStockThreshold: input.lowStockThreshold ?? null,
              backorderEnabled: input.backorderEnabled ?? false,
              variantAttributeValues: {
                create: v.attributes.map(a => ({
                  attributeDefinitionId: definitionIds[a.name],
                  value: a.value,
                })),
              },
            }))
          })()
        : [
            {
              boutiqueId,
              sku: skus[0],
              stockQuantity: input.initialStock,
              onHandQuantity: input.initialStock,
              lowStockThreshold: input.lowStockThreshold ?? null,
              backorderEnabled: input.backorderEnabled ?? false,
            },
          ]

      return tx.product.create({
        data: {
          userId,
          boutiqueId,
          name: input.name,
          description: input.description ?? null,
          category: input.category ?? null,
          categoryId: input.categoryId ?? null,
          isBundle: input.isBundle ?? false,
          baseCostPrice: input.baseCostPrice,
          baseSellPrice: input.baseSellPrice,
          variants: {
            create: variantsCreate,
          },
        },
        include: {
          images: true,
          variants: {
            where: { deletedAt: null },
            include: {
              variantAttributeValues: {
                include: {
                  attributeDefinition: {
                    select: { name: true, type: true },
                  },
                },
              },
            },
          },
        },
      })
    })

    const productCount = await this.prisma.product.count({
      where: { userId, boutiqueId, deletedAt: null },
    })
    if (productCount === 1) {
      captureEvent(userId, 'first_product_added', {
        category: product.category ?? 'unknown',
      })
    }

    return this.formatFullProduct(product)
  }

  // ─── Update ────────────────────────────────────────────────────────────────

  async update(
    productId: string,
    userId: string,
    boutiqueId: string,
    input: UpdateProductInput
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    // IDOR defense: a non-null categoryId in the patch must belong to this
    // boutique. `null` is allowed (it clears the link).
    if (input.categoryId) {
      const category = await this.prisma.category.findFirst({
        where: { id: input.categoryId, boutiqueId, deletedAt: null },
        select: { id: true },
      })
      if (!category) {
        throw new BadRequestError('Invalid category for this boutique.')
      }
    }

    const newCost = input.baseCostPrice ?? product.baseCostPrice
    const newSell = input.baseSellPrice ?? product.baseSellPrice

    if (newCost >= newSell) {
      throw new BadRequestError(
        'Sell price must be greater than cost price.'
      )
    }

    if (input.lowStockThreshold !== undefined || input.backorderEnabled !== undefined) {
      const variants = await this.prisma.productVariant.findMany({
        where: { productId, deletedAt: null },
        select: { id: true },
      })
      if (variants.length === 1) {
        await this.prisma.productVariant.update({
          where: { id: variants[0]!.id },
          data: {
            ...(input.lowStockThreshold !== undefined && { lowStockThreshold: input.lowStockThreshold }),
            ...(input.backorderEnabled !== undefined && { backorderEnabled: input.backorderEnabled }),
          },
        })
      }
    }

    const updated = await this.prisma.product.update({
      where: { id: productId },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.category !== undefined && { category: input.category }),
        ...(input.categoryId !== undefined && { categoryId: input.categoryId }),
        ...(input.baseCostPrice !== undefined && { baseCostPrice: input.baseCostPrice }),
        ...(input.baseSellPrice !== undefined && { baseSellPrice: input.baseSellPrice }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
      },
      include: {
        images: { orderBy: { displayOrder: 'asc' } },
        variants: {
          where: { deletedAt: null },
          include: {
            variantAttributeValues: {
              include: {
                attributeDefinition: { select: { name: true, type: true } },
              },
            },
          },
        },
      },
    })

    return this.formatFullProduct(updated)
  }

  // ─── Delete ────────────────────────────────────────────────────────────────

  async delete(productId: string, userId: string, boutiqueId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
      include: {
        _count: { select: { orderItems: true } },
      },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    await this.prisma.product.update({
      where: { id: productId },
      data: { deletedAt: new Date(), isActive: false },
    })

    return {
      success: true,
      ...(product._count.orderItems > 0 && {
        warning:
          'Product has order history. It has been deactivated and hidden but data is preserved.',
      }),
    }
  }

  // ─── Quick stock update ────────────────────────────────────────────────────

  async quickStockUpdate(
    productId: string,
    userId: string,
    boutiqueId: string,
    input: QuickStockUpdateInput
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
      include: {
        variants: {
          where: { isActive: true, deletedAt: null },
          select: { id: true, updatedAt: true },
        },
      },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    if (product.variants.length > 1) {
      throw new BadRequestError(
        'This product has multiple variants. Update stock per variant.'
      )
    }

    if (product.variants.length === 0) {
      throw new BadRequestError('No active variant found for this product.')
    }

    const variant = product.variants[0]
    const clientUpdatedAt = new Date(input.variantUpdatedAt).getTime()
    const dbUpdatedAt = variant.updatedAt.getTime()

    if (clientUpdatedAt !== dbUpdatedAt) {
      throw new ConflictError(
        'Stock was updated by another session. Please refresh and try again.'
      )
    }

    const updated = await this.prisma.productVariant.update({
      where: { id: variant.id },
      data: { stockQuantity: input.quantity },
    })

    return {
      variantId: updated.id,
      stockQuantity: updated.stockQuantity,
      updatedAt: updated.updatedAt,
    }
  }

  // ─── Images ────────────────────────────────────────────────────────────────

  async attachImage(
    productId: string,
    userId: string,
    boutiqueId: string,
    input: AttachImageInput
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
      include: {
        _count: { select: { images: true } },
      },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    if (product._count.images >= MAX_IMAGES_PER_PRODUCT) {
      throw new BadRequestError('Maximum 10 images per product.')
    }

    const isFirstImage = product._count.images === 0
    const shouldBePrimary = input.isPrimary || isFirstImage

    if (shouldBePrimary) {
      const [, image] = await this.prisma.$transaction([
        this.prisma.productImage.updateMany({
          where: { productId, isPrimary: true },
          data: { isPrimary: false },
        }),
        this.prisma.productImage.create({
          data: {
            productId,
            cloudinaryPublicId: input.cloudinaryPublicId,
            url: input.url,
            isPrimary: true,
            altText: input.altText ?? null,
            displayOrder: product._count.images,
          },
        }),
      ])
      return image
    }

    return this.prisma.productImage.create({
      data: {
        productId,
        cloudinaryPublicId: input.cloudinaryPublicId,
        url: input.url,
        isPrimary: false,
        altText: input.altText ?? null,
        displayOrder: product._count.images,
      },
    })
  }

  async removeImage(productId: string, imageId: string, userId: string, boutiqueId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, boutiqueId, deletedAt: null },
      include: { images: true },
    })

    if (!product) throw new NotFoundError('Product not found.')
    assertOwnership(product.userId, userId, 'Product')

    const image = product.images.find(img => img.id === imageId)
    if (!image) throw new NotFoundError('Image not found.')

    if (image.isPrimary && product.images.length > 1) {
      throw new BadRequestError(
        'Cannot remove primary image. Set another image as primary first.'
      )
    }

    await this.prisma.productImage.delete({ where: { id: imageId } })
    return { success: true }
  }
}