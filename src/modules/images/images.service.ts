import type { ExtendedPrismaClient } from '../../plugins/prisma'
import { cloudinary } from '../../lib/cloudinary'
import { BadRequestError } from '../../utils/errors'
import {
  PLATFORM_SIZES,
  MAX_FILE_SIZE_BYTES,
  ALLOWED_MIME_TYPES,
  type UploadResult,
} from './images.types'

export class ImageService {
  // Prisma kept on the constructor for future audit logging (no rows
  // currently persisted — the ProcessedImage table was removed alongside
  // the AI module).
  constructor(_prisma: ExtendedPrismaClient) {
    void _prisma
  }

  async upload(
    userId: string,
    boutiqueId: string,
    fileBuffer: Buffer,
    mimeType: string,
    fileSize: number
  ): Promise<UploadResult> {
    // Validate mime type
    if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
      throw new BadRequestError(
        'Invalid file type. Only JPEG, PNG, and WebP are allowed.'
      )
    }

    // Validate file size
    if (fileSize > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestError(
        'File too large. Maximum size is 2MB.'
      )
    }

    // Upload to Cloudinary
    const uploadResult = await new Promise<any>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'products',
          resource_type: 'image',
          quality: 'auto',
          fetch_format: 'auto',
        },
        (error, result) => {
          if (error) return reject(new BadRequestError('Image upload failed.'))
          resolve(result)
        }
      )
      stream.end(fileBuffer)
    })

    const publicId = uploadResult.public_id
    const baseUrl = uploadResult.secure_url

    // Generate all 4 platform-sized URLs
    // Cloudinary generates these lazily on first request — zero extra cost here
    const sizes = {
      instagramFeed: cloudinary.url(publicId, {
        width: PLATFORM_SIZES.instagramFeed.width,
        height: PLATFORM_SIZES.instagramFeed.height,
        crop: PLATFORM_SIZES.instagramFeed.crop,
        secure: true,
        quality: 'auto',
        fetch_format: 'auto',
      }),
      instagramStory: cloudinary.url(publicId, {
        width: PLATFORM_SIZES.instagramStory.width,
        height: PLATFORM_SIZES.instagramStory.height,
        crop: PLATFORM_SIZES.instagramStory.crop,
        secure: true,
        quality: 'auto',
        fetch_format: 'auto',
      }),
      facebookPost: cloudinary.url(publicId, {
        width: PLATFORM_SIZES.facebookPost.width,
        height: PLATFORM_SIZES.facebookPost.height,
        crop: PLATFORM_SIZES.facebookPost.crop,
        secure: true,
        quality: 'auto',
        fetch_format: 'auto',
      }),
      tiktok: cloudinary.url(publicId, {
        width: PLATFORM_SIZES.tiktok.width,
        height: PLATFORM_SIZES.tiktok.height,
        crop: PLATFORM_SIZES.tiktok.crop,
        secure: true,
        quality: 'auto',
        fetch_format: 'auto',
      }),
    }

    // userId/boutiqueId are accepted for future audit logging; no per-image
    // row is persisted in v1 (the previous ProcessedImage table was removed
    // alongside the AI module).
    void userId
    void boutiqueId

    return {
      cloudinaryPublicId: publicId,
      url: baseUrl,
      sizes,
    }
  }
}