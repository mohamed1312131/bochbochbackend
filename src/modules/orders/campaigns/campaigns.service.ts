import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { assertOwnership } from '../../../utils/assert-ownership'
import { BadRequestError, NotFoundError } from '../../../utils/errors'
import type { CreateCampaignInput, UpdateCampaignInput } from './campaigns.schema'

export class CampaignService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async list(userId: string, boutiqueId: string) {
    return this.prisma.adCampaign.findMany({
      where: { userId, boutiqueId },
      orderBy: { createdAt: 'desc' },
    })
  }

  async create(userId: string, boutiqueId: string, input: CreateCampaignInput) {
    return this.prisma.adCampaign.create({
      data: {
        userId,
        boutiqueId,
        name: input.name,
        platform: input.platform,
        totalSpend: input.totalSpend,
        startDate: new Date(input.startDate),
        endDate: input.endDate ? new Date(input.endDate) : null,
      },
    })
  }

  async update(campaignId: string, userId: string, boutiqueId: string, input: UpdateCampaignInput) {
    const campaign = await this.prisma.adCampaign.findFirst({
      where: { id: campaignId, boutiqueId },
    })

    if (!campaign) throw new NotFoundError('Campaign not found.')
    assertOwnership(campaign.userId, userId, 'Campaign')

    return this.prisma.adCampaign.update({
      where: { id: campaignId },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.platform !== undefined && { platform: input.platform }),
        ...(input.totalSpend !== undefined && { totalSpend: input.totalSpend }),
        ...(input.startDate !== undefined && { startDate: new Date(input.startDate) }),
        ...('endDate' in input && { endDate: input.endDate ? new Date(input.endDate) : null }),
      },
    })
  }

  async delete(campaignId: string, userId: string, boutiqueId: string) {
    const campaign = await this.prisma.adCampaign.findFirst({
      where: { id: campaignId, boutiqueId },
    })

    if (!campaign) throw new NotFoundError('Campaign not found.')
    assertOwnership(campaign.userId, userId, 'Campaign')

    // Check for linked orders
    const linkedOrders = await this.prisma.order.count({
      where: { adCampaignId: campaignId, boutiqueId, deletedAt: null },
    })

    if (linkedOrders > 0) {
      throw new BadRequestError(
        'Campaign has linked orders and cannot be deleted.'
      )
    }

    await this.prisma.adCampaign.delete({ where: { id: campaignId } })
    return { success: true }
  }
}