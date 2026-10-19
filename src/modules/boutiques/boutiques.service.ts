import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { BadRequestError, NotFoundError } from '../../utils/errors'
import { cloudinary } from '../../lib/cloudinary'
import {
  ALLOWED_CATEGORIES,
  HEX_COLOR_RE,
  type BoutiquePatchInput,
} from './boutiques.schema'

const SELECT = {
  id: true,
  name: true,
  category: true,
  city: true,
  logoUrl: true,
  logoCloudinaryPublicId: true,
  brandColor: true,
  address: true,
  email: true,
  mf: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const

const ALLOWED_LOGO_MIME = ['image/jpeg', 'image/png', 'image/webp']
const MAX_LOGO_BYTES = 2 * 1024 * 1024

export type BoutiqueRow = {
  id: string
  name: string
  category: string | null
  city: string | null
  logoUrl: string | null
  logoCloudinaryPublicId: string | null
  brandColor: string | null
  address: string | null
  email: string | null
  mf: string | null
  archivedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface UpdateResult {
  before: {
    name: string
    category: string | null
    city: string | null
  }
  after: BoutiqueRow
}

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

  async getCurrent(userId: string, boutiqueId: string) {
    const boutique = await this.prisma.boutique.findFirst({
      where: { id: boutiqueId, userId, deletedAt: null },
      select: SELECT,
    })
    if (!boutique) throw new NotFoundError('Boutique not found')
    return boutique
  }

  /**
   * Updates branding fields. Returns both the pre-update onboarded
   * snapshot and the updated row so the route handler can decide
   * whether to fire the onboarding_step_1_complete event.
   */
  async update(
    boutiqueId: string,
    userId: string,
    patch: BoutiquePatchInput,
  ): Promise<UpdateResult> {
    const existing = await this.prisma.boutique.findFirst({
      where: { id: boutiqueId, userId, deletedAt: null },
      select: { id: true, name: true, category: true, city: true },
    })
    if (!existing) throw new NotFoundError('Boutique not found')

    if (patch.brandColor && !HEX_COLOR_RE.test(patch.brandColor)) {
      throw new BadRequestError('brandColor must be #RRGGBB')
    }
    if (
      patch.category &&
      !ALLOWED_CATEGORIES.includes(patch.category as (typeof ALLOWED_CATEGORIES)[number])
    ) {
      throw new BadRequestError('Invalid category')
    }

    // Strip undefined keys for exactOptionalPropertyTypes compatibility.
    const data: Record<string, string> = {}
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) data[k] = v as string
    }

    const after = await this.prisma.boutique.update({
      where: { id: boutiqueId },
      data,
      select: SELECT,
    })

    return {
      before: {
        name: existing.name,
        category: existing.category,
        city: existing.city,
      },
      after,
    }
  }

  async updateLogo(
    boutiqueId: string,
    userId: string,
    fileBuffer: Buffer,
    mimetype: string,
    fileSize: number,
  ): Promise<{ logoUrl: string }> {
    const existing = await this.prisma.boutique.findFirst({
      where: { id: boutiqueId, userId, deletedAt: null },
      select: { id: true, logoCloudinaryPublicId: true },
    })
    if (!existing) throw new NotFoundError('Boutique not found')

    if (!ALLOWED_LOGO_MIME.includes(mimetype)) {
      throw new BadRequestError('Logo must be JPEG, PNG, or WebP.')
    }
    if (fileSize > MAX_LOGO_BYTES) {
      throw new BadRequestError('Logo file too large. Max 2MB.')
    }

    // Best-effort delete of the previous asset.
    if (existing.logoCloudinaryPublicId) {
      try {
        await cloudinary.uploader.destroy(existing.logoCloudinaryPublicId)
      } catch {
        /* leftover Cloudinary asset is acceptable waste */
      }
    }

    const uploadResult = await new Promise<{
      secure_url: string
      public_id: string
    }>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'boutique-logos',
          resource_type: 'image',
          quality: 'auto',
          fetch_format: 'auto',
          transformation: [{ width: 400, height: 400, crop: 'fill' }],
        },
        (error, result) => {
          if (error || !result) {
            return reject(new BadRequestError('Logo upload failed.'))
          }
          resolve(result as { secure_url: string; public_id: string })
        },
      )
      stream.end(fileBuffer)
    })

    await this.prisma.boutique.update({
      where: { id: boutiqueId },
      data: {
        logoUrl: uploadResult.secure_url,
        logoCloudinaryPublicId: uploadResult.public_id,
      },
    })

    return { logoUrl: uploadResult.secure_url }
  }
}
