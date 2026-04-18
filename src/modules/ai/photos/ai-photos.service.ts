// AI photo upload service.
// Reference: AI_CAPTION_IMAGE_FLOW.md §4 (upload + dedup)
//
// Responsibilities:
//   - Validate file (MIME type, size)
//   - Compute SHA-256 hash for session-scoped dedup
//   - Upload to Cloudinary (folder: ai-sessions-temp)
//   - Extract dimensions from Cloudinary response
//   - Create ai_session_photos row
//   - Enforce session ownership, status (ACTIVE only), and 3-photo cap
//
// Design decisions (Step 4):
//   - 2MB file size cap (matches multipart plugin config)
//   - Session-scoped dedup: same hash in same session → return existing row
//   - No retry on Cloudinary failure → hard 502
//   - TTL/cleanup deferred to a later batch step
//
// Schema note: DB column is `bytes` (nullable), service API uses `sizeBytes`.
// We normalize null→0 in responses so callers see a consistent number.

import { type PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { cloudinary } from '../../../lib/cloudinary'
import {
  AppError,
  BadRequestError,
  NotFoundError,
} from '../../../utils/errors'
import { assertOwnership } from '../../../utils/assert-ownership'

// ─── Constants ──────────────────────────────────────────────────────────────

const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024 // 2MB
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
const MAX_PHOTOS_PER_SESSION = 3
const CLOUDINARY_FOLDER = 'ai-sessions-temp'

// ─── Types ──────────────────────────────────────────────────────────────────

export interface UploadPhotoInput {
  fileBuffer: Buffer
  mimeType: string
  sizeBytes: number
}

export interface PhotoResponse {
  id: string
  sessionId: string
  displayOrder: number
  cloudinaryUrl: string
  cloudinaryPublicId: string
  widthPx: number | null
  heightPx: number | null
  sizeBytes: number
  imageHash: string
  status: string
  uploadedAt: string
  deduped: boolean
}

// ─── Service ───────────────────────────────────────────────────────────────

export class AiPhotoService {
  constructor(private readonly prisma: PrismaClient) {}

  async upload(
    sessionId: string,
    userId: string,
    input: UploadPhotoInput,
  ): Promise<PhotoResponse> {
    // ─── 1. File validation ────────────────────────────────────────────────
    if (
      !ALLOWED_MIME_TYPES.includes(
        input.mimeType as (typeof ALLOWED_MIME_TYPES)[number],
      )
    ) {
      throw new BadRequestError(
        `Unsupported file type: ${input.mimeType}. Allowed: ${ALLOWED_MIME_TYPES.join(', ')}`,
      )
    }

    if (input.sizeBytes > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestError(
        `File too large: ${input.sizeBytes} bytes. Max: ${MAX_FILE_SIZE_BYTES} bytes (2MB)`,
      )
    }

    if (input.sizeBytes === 0) {
      throw new BadRequestError('Empty file')
    }

    // ─── 2. Session validation ─────────────────────────────────────────────
    const session = await this.prisma.aiSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        status: true,
        _count: { select: { photos: true } },
      },
    })

    if (!session) {
      throw new NotFoundError('Session not found')
    }

    assertOwnership(session.userId, userId, 'Session')

    if (session.status !== 'ACTIVE') {
      throw new BadRequestError(
        `Cannot upload to session in status ${session.status}`,
      )
    }

    // ─── 3. Hash computation ───────────────────────────────────────────────
    const imageHash = createHash('sha256').update(input.fileBuffer).digest('hex')

    // ─── 4. Dedup check (session-scoped) ───────────────────────────────────
    const existing = await this.prisma.aiSessionPhoto.findFirst({
      where: {
        sessionId,
        imageHash,
        status: { not: 'DROPPED' },
      },
    })

    if (existing) {
      return this.formatPhoto(existing, true)
    }

    // ─── 5. Photo cap ──────────────────────────────────────────────────────
    if (session._count.photos >= MAX_PHOTOS_PER_SESSION) {
      throw new BadRequestError(
        `Session already has ${MAX_PHOTOS_PER_SESSION} photos (max)`,
      )
    }

    // ─── 6. Cloudinary upload ──────────────────────────────────────────────
    let cloudinaryResult: {
      public_id: string
      secure_url: string
      width?: number
      height?: number
    }
    try {
      cloudinaryResult = await this.uploadToCloudinary(input.fileBuffer)
    } catch {
      throw new AppError(
        502,
        'Upload to storage failed. Please try again.',
        'STORAGE_UPLOAD_FAILED',
      )
    }

    // ─── 7. Insert photo row ───────────────────────────────────────────────
    const displayOrder = session._count.photos + 1

    const photo = await this.prisma.aiSessionPhoto.create({
      data: {
        sessionId,
        displayOrder,
        cloudinaryUrl: cloudinaryResult.secure_url,
        cloudinaryPublicId: cloudinaryResult.public_id,
        widthPx: cloudinaryResult.width ?? null,
        heightPx: cloudinaryResult.height ?? null,
        bytes: input.sizeBytes,
        imageHash,
        status: 'UPLOADED',
      },
    })

    return this.formatPhoto(photo, false)
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private uploadToCloudinary(buffer: Buffer): Promise<{
    public_id: string
    secure_url: string
    width?: number
    height?: number
  }> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: CLOUDINARY_FOLDER,
          resource_type: 'image',
          quality: 'auto',
          fetch_format: 'auto',
          tags: ['ai-session-temp'],
        },
        (error, result) => {
          if (error || !result) {
            return reject(error ?? new Error('Cloudinary returned no result'))
          }
          resolve({
            public_id: result.public_id,
            secure_url: result.secure_url,
            width: result.width,
            height: result.height,
          })
        },
      )
      stream.end(buffer)
    })
  }

  private formatPhoto(
    photo: {
      id: string
      sessionId: string
      displayOrder: number
      cloudinaryUrl: string
      cloudinaryPublicId: string
      widthPx: number | null
      heightPx: number | null
      bytes: number | null
      imageHash: string
      status: string
      uploadedAt: Date
    },
    deduped: boolean,
  ): PhotoResponse {
    return {
      id: photo.id,
      sessionId: photo.sessionId,
      displayOrder: photo.displayOrder,
      cloudinaryUrl: photo.cloudinaryUrl,
      cloudinaryPublicId: photo.cloudinaryPublicId,
      widthPx: photo.widthPx,
      heightPx: photo.heightPx,
      sizeBytes: photo.bytes ?? 0,
      imageHash: photo.imageHash,
      status: photo.status,
      uploadedAt: photo.uploadedAt.toISOString(),
      deduped,
    }
  }
}
