import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { ConflictError, NotFoundError } from '../../utils/errors'
import type { CreateCategoryInput, UpdateCategoryInput } from './categories.schema'

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export class CategoryService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async list(boutiqueId: string) {
    return this.prisma.category.findMany({
      where: { boutiqueId, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        slug: true,
        color: true,
        icon: true,
        sortOrder: true,
        _count: { select: { products: true } },
      },
    })
  }

  async create(boutiqueId: string, input: CreateCategoryInput) {
    const slug = toSlug(input.name)

    const existing = await this.prisma.category.findFirst({
      where: { boutiqueId, slug, deletedAt: null },
      select: { id: true },
    })
    if (existing) throw new ConflictError('Une catégorie avec ce nom existe déjà.')

    return this.prisma.category.create({
      data: {
        boutiqueId,
        name: input.name,
        slug,
        color: input.color ?? null,
        icon: input.icon ?? null,
        sortOrder: input.sortOrder,
      },
    })
  }

  async update(categoryId: string, boutiqueId: string, input: UpdateCategoryInput) {
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, boutiqueId, deletedAt: null },
    })
    if (!category) throw new NotFoundError('Catégorie introuvable.')

    const updateData: {
      name?: string
      slug?: string
      color?: string
      icon?: string
      sortOrder?: number
    } = {}

    if (input.name !== undefined) {
      updateData.name = input.name
      updateData.slug = toSlug(input.name)

      const conflict = await this.prisma.category.findFirst({
        where: {
          boutiqueId,
          slug: updateData.slug,
          deletedAt: null,
          id: { not: categoryId },
        },
        select: { id: true },
      })
      if (conflict) throw new ConflictError('Une catégorie avec ce nom existe déjà.')
    }
    if (input.color !== undefined) updateData.color = input.color
    if (input.icon !== undefined) updateData.icon = input.icon
    if (input.sortOrder !== undefined) updateData.sortOrder = input.sortOrder

    return this.prisma.category.update({
      where: { id: categoryId },
      data: updateData,
    })
  }

  async delete(categoryId: string, boutiqueId: string) {
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, boutiqueId, deletedAt: null },
      include: { _count: { select: { products: true } } },
    })
    if (!category) throw new NotFoundError('Catégorie introuvable.')

    await this.prisma.category.update({
      where: { id: categoryId },
      data: { deletedAt: new Date() },
    })

    return {
      success: true,
      affectedProducts: category._count.products,
    }
  }
}
