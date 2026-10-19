import { z } from 'zod'

const envSchema = z.object({
  // Server
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z.string().optional().describe('Comma-separated list of allowed origins for production'),

  // Database
  DATABASE_URL: z.string().url(),

  // Redis
  REDIS_URL: z.string(),
  REDIS_TOKEN: z.string().optional(),

  // JWT
  JWT_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRY: z.string().default('15m'),
  JWT_REFRESH_EXPIRY: z.string().default('30d'),

  // Bcrypt
  BCRYPT_ROUNDS: z.coerce.number().default(12),

  // Google OAuth
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  // Brevo
  BREVO_API_KEY: z.string().optional(),
  BREVO_SENDER_EMAIL: z.string().email().default('noreply@yourapp.tn'),
  BREVO_SENDER_NAME: z.string().default('Social Commerce App'),

  // InfoBip
  INFOBIP_API_KEY: z.string().optional(),
  INFOBIP_BASE_URL: z.string().optional(),
  INFOBIP_SENDER: z.string().optional(),

  // Twilio
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_PHONE_NUMBER: z.string().optional(),

  // Cloudinary
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),

  // Firebase FCM
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),

  // Sentry
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENV: z.string().optional(),
  SENTRY_RELEASE: z.string().optional(),
  SENTRY_FORCE_ENABLE: z
    .enum(['true', 'false'])
    .optional()
    .transform(v => v === 'true'),

  // PostHog
  POSTHOG_API_KEY: z.string().min(1).optional(),
  POSTHOG_HOST: z.string().url().default('https://eu.i.posthog.com'),
  POSTHOG_ENABLED: z.coerce.boolean().default(false),

  // Admin
  ADMIN_ALLOWED_IPS: z.string().default('127.0.0.1'),

  // Phone OTP via SMS — cut from v1 scope, kept dormant for v1.x
  PHONE_OTP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform(v => v === 'true'),

  // Trial
  TRIAL_DAYS: z.coerce.number().default(30),
  GRACE_PERIOD_DAYS: z.coerce.number().default(5),

  // Subscription pricing (admin grants access manually until a payment
  // gateway is added; SUBSCRIPTION_STANDARD_PRICE_MILLIMES is informational
  // and used in `/subscriptions/plans` + email copy).
  SUBSCRIPTION_STANDARD_PRICE_MILLIMES: z.coerce.number().int().min(1).default(29000),

  // Email links — used by goal-period-end self-report capability URLs
  // and (future) renewal CTA buttons. Public origin of the API.
  API_BASE_URL: z.string().url(),

  // Optional support contact for "contact us" CTAs in lifecycle emails
  // (trial-warning, soft-lock, suspended, renewal-reminder).
  SUPPORT_CONTACT_URL: z.string().url().optional(),
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  console.error('❌ Invalid environment variables:')
  console.error(parsed.error.flatten().fieldErrors)
  process.exit(1)
}

export const env = parsed.data
export type Env = typeof env