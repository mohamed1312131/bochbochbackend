export const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024 // 2MB

export const PLATFORM_SIZES = {
  instagramFeed: {
    width: 1080,
    height: 1080,
    crop: 'fill' as const,
  },
  instagramStory: {
    width: 1080,
    height: 1920,
    crop: 'fill' as const,
  },
  facebookPost: {
    width: 1200,
    height: 628,
    crop: 'fill' as const,
  },
  tiktok: {
    width: 1080,
    height: 1920,
    crop: 'fill' as const,
  },
}

export type UploadResult = {
  cloudinaryPublicId: string
  url: string
  sizes: {
    instagramFeed: string
    instagramStory: string
    facebookPost: string
    tiktok: string
  }
}

export {}
