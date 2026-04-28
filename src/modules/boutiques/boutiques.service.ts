import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { NotFoundError } from '../../utils/errors'

const SELECT = {
  id: true,
  name: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const

export class BoutiquesService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async listForUser(userId: string) {
    return this.prisma.boutique.findMany({
      where: { userId, archivedAt: null, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: SELECT,
    })
  }

  async getById(id: string, userId: string) {
    const boutique = await this.prisma.boutique.findFirst({
      where: { id, userId, archivedAt: null, deletedAt: null },
      select: SELECT,
    })
    if (!boutique) throw new NotFoundError('Boutique not found')
    return boutique
  }

  async getCurrent(boutiqueId: string) {
    const boutique = await this.prisma.boutique.findFirst({
      where: { id: boutiqueId, deletedAt: null },
      select: SELECT,
    })
    if (!boutique) throw new NotFoundError('Boutique not found')
    return boutique
  }
}
