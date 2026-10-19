import type { ExtendedPrismaClient } from '../../plugins/prisma';
import { randomBytes, randomUUID } from 'crypto';
import {
  hashPassword,
  comparePassword,
  hashToken,
  compareToken,
} from '../../lib/bcrypt';
import { signAccessToken } from '../../lib/jwt';
import { generateOtp, hashOtp, verifyOtp } from '../../lib/otp';
import { sendEmail } from '../../lib/brevo';
import { verifyGoogleIdToken } from '../../lib/google-auth';
import { captureEvent } from '../../lib/posthog-client';
import { redis } from '../../plugins/redis';
import { env } from '../../config/env';
import {
  BadRequestError,
  UnauthorizedError,
  ConflictError,
  TooManyRequestsError,
  NotFoundError,
} from '../../utils/errors';

/**
 * Parse a JWT-style duration string (e.g. "30d", "12h", "15m", "45s")
 * into milliseconds. Throws on unrecognized format so a malformed env
 * var fails at first use rather than silently doing the wrong thing.
 */
function parseDurationMs(input: string): number {
  const m = input.match(/^(\d+)\s*(s|m|h|d)$/i);
  if (!m) {
    throw new Error(`Invalid duration string: ${input}`);
  }
  const n = parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  const mult: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return n * mult[unit];
}

const REFRESH_TOKEN_TTL_MS = parseDurationMs(env.JWT_REFRESH_EXPIRY);

// Sliding-window OTP attempt limit per (userId, type), enforced in Redis
// so /forgot-password (which deletes the locked OtpCode row) can't reset
// brute-force attempts.
const OTP_ATTEMPT_WINDOW_SEC = 60 * 60; // 1 hour
const OTP_ATTEMPT_MAX = 10;
function otpAttemptKey(userId: string, type: 'EMAIL' | 'PHONE'): string {
  return `otp:attempts:${type}:${userId}`;
}

export class AuthService {
  constructor(private prisma: ExtendedPrismaClient) {}

  async register(input: {
    email: string;
    password: string;
    fullName?: string;
    phone?: string;
  }) {
    const orConditions: { email?: string; phone?: string }[] = [
      { email: input.email },
    ];
    if (input.phone) {
      orConditions.push({ phone: input.phone });
    }

    const existing = await this.prisma.user.findFirst({
      where: { OR: orConditions, deletedAt: null },
    });
    if (existing) {
      throw new ConflictError('User with this email or phone already exists');
    }

    const hashedPassword = await hashPassword(input.password);
    const trialDays = parseInt(process.env.TRIAL_DAYS || '30', 10);
    const trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + trialDays);

    const user = await this.prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email: input.email,
          phone: input.phone ?? null,
          passwordHash: hashedPassword,
          fullName: input.fullName ?? null,
          subscriptionTier: 'TRIAL',
          accountStatus: 'ACTIVE',
          trialEndsAt: trialEndsAt,
          emailVerified: false,
          phoneVerified: false,
        },
      });
      await tx.subscription.create({
        data: {
          userId: newUser.id,
          tier: 'TRIAL',
          status: 'ACTIVE',
          currentPeriodStart: new Date(),
          currentPeriodEnd: trialEndsAt,
        },
      });
      await tx.boutique.create({
        data: {
          userId: newUser.id,
          name: 'Boutique principale',
        },
      });
      return newUser;
    });

    await this.sendOtp(user.id, user.email, 'EMAIL');
    if (input.phone) {
      await this.sendOtp(user.id, input.phone, 'PHONE');
    }

    return { user: this.sanitizeUser(user) };
  }

  async login(input: {
    email: string;
    password: string;
    deviceFingerprint?: string;
    fcmToken?: string;
    platform?: string; // optional, defaults to 'mobile'
  }) {
    const user = await this.prisma.user.findFirst({
  where: { email: input.email, deletedAt: null },
});
    if (!user || !user.passwordHash) {
      throw new UnauthorizedError('Invalid credentials');
    }
    if (user.accountStatus !== 'ACTIVE') {
      throw new UnauthorizedError('Account is not active');
    }
    const passwordValid = await comparePassword(input.password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedError('Invalid credentials');
    }

    const { accessToken, refreshToken, familyId } = await this.generateTokens(
      user.id,
      user.subscriptionTier,
      user.accountStatus
    );

    if (input.deviceFingerprint && input.fcmToken) {
      const platform = input.platform || 'mobile';
      // Compound (userId, deviceFingerprint) unique key — see schema.
      await this.prisma.deviceToken.upsert({
        where: {
          userId_deviceFingerprint: {
            userId: user.id,
            deviceFingerprint: input.deviceFingerprint,
          },
        },
        update: {
          fcmToken: input.fcmToken,
          lastRefreshedAt: new Date(),
          isActive: true,
          platform,
        },
        create: {
          userId: user.id,
          deviceFingerprint: input.deviceFingerprint,
          fcmToken: input.fcmToken,
          platform,
          lastRefreshedAt: new Date(),
          isActive: true,
        },
      });
    }

    return {
      accessToken,
      refreshToken,
      familyId,
      user: this.sanitizeUser(user),
    };
  }

  async loginGoogle(
    idToken: string,
    deviceFingerprint?: string,
    fcmToken?: string,
    platform?: string
  ) {
    const googleUser = await verifyGoogleIdToken(idToken);
    let user = await this.prisma.user.findFirst({
  where: { email: googleUser.email, deletedAt: null },
});

    if (!user) {
      const trialDays = parseInt(process.env.TRIAL_DAYS || '30', 10);
      const trialEndsAt = new Date();
      trialEndsAt.setDate(trialEndsAt.getDate() + trialDays);
      user = await this.prisma.$transaction(async (tx) => {
        const newUser = await tx.user.create({
          data: {
            email: googleUser.email,
            fullName: googleUser.name ?? null,
            subscriptionTier: 'TRIAL',
            accountStatus: 'ACTIVE',
            trialEndsAt: trialEndsAt,
            emailVerified: true, // Google emails are verified
            phoneVerified: false,
          },
        });
        await tx.subscription.create({
          data: {
            userId: newUser.id,
            tier: 'TRIAL',
            status: 'ACTIVE',
            currentPeriodStart: new Date(),
            currentPeriodEnd: trialEndsAt,
          },
        });
        await tx.boutique.create({
          data: {
            userId: newUser.id,
            name: 'Boutique principale',
          },
        });
        return newUser;
      });
      captureEvent(user.id, 'signup_complete', { method: 'google_oauth' });
      captureEvent(user.id, 'email_verified', { method: 'google_oauth' });
    } else {
      const existingUser = user;
      user = await this.prisma.$transaction(async (tx) => {
        await tx.subscription.upsert({
          where: { userId: existingUser.id },
          create: {
            userId: existingUser.id,
            tier: 'TRIAL',
            status: 'ACTIVE',
            currentPeriodStart: new Date(),
            currentPeriodEnd: new Date(Date.now() + 30 * 86400 * 1000),
          },
          update: {},
        });
        if (!existingUser.passwordHash && googleUser.name && !existingUser.fullName) {
          return tx.user.update({
            where: { id: existingUser.id },
            data: { fullName: googleUser.name },
          });
        }
        return existingUser;
      });
    }

    const { accessToken, refreshToken, familyId } = await this.generateTokens(
      user.id,
      user.subscriptionTier,
      user.accountStatus
    );

    if (deviceFingerprint && fcmToken) {
      const plat = platform || 'mobile';
      await this.prisma.deviceToken.upsert({
        where: {
          userId_deviceFingerprint: {
            userId: user.id,
            deviceFingerprint,
          },
        },
        update: {
          fcmToken,
          lastRefreshedAt: new Date(),
          isActive: true,
          platform: plat,
        },
        create: {
          userId: user.id,
          deviceFingerprint,
          fcmToken,
          platform: plat,
          lastRefreshedAt: new Date(),
          isActive: true,
        },
      });
    }

    return { accessToken, refreshToken, familyId, user: this.sanitizeUser(user) };
  }

  async refresh(refreshTokenCookie: string) {
    const [tokenId, tokenRaw] = refreshTokenCookie.split(':');
    if (!tokenId || !tokenRaw) {
      throw new UnauthorizedError('Invalid refresh token format');
    }

    const foundToken = await this.prisma.refreshToken.findUnique({
      where: { id: tokenId },
    });

    if (!foundToken || foundToken.expiresAt < new Date()) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    const isValid = await compareToken(tokenRaw, foundToken.tokenHash);
    if (!isValid) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    // Reuse detection. Two trigger conditions:
    //   - usedAt set: caller is replaying an already-rotated token.
    //   - revokedReason === 'rotated': we set both usedAt + revokedAt
    //     atomically on rotation (Wave 2). If we only checked
    //     `revokedAt`, the token would look "just revoked" and be
    //     bounced as Invalid — leaving the rest of the family alive.
    // Tokens revoked for other reasons (logout, password reset,
    // earlier reuse_detected) just bounce as Invalid below.
    const isRotated =
      !!foundToken.usedAt || foundToken.revokedReason === 'rotated';
    if (isRotated) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: foundToken.familyId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'reuse_detected' },
      });
      throw new UnauthorizedError('Token reuse detected, session revoked');
    }

    if (foundToken.revokedAt) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: foundToken.userId, deletedAt: null },
    });
    if (!user) throw new UnauthorizedError('User not found');

    // Mint the new token *outside* the transaction so the bcrypt cost
    // doesn't widen the lock window.
    const newRefreshTokenRaw = randomBytes(40).toString('hex');
    const newRefreshTokenHash = await hashToken(newRefreshTokenRaw);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    // Atomic rotation:
    //   - CAS the parent row from `usedAt: null` → `usedAt: now,
    //     revokedAt: now`. If two concurrent /refresh requests hit at the
    //     same time, only ONE updateMany returns count===1. The loser sees
    //     count===0 and we treat it as a reuse attempt (the parent token
    //     already changed under us).
    //   - Insert the child row in the same transaction so a partial commit
    //     can never leave a rotated parent without an active child.
    const newTokenId = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.refreshToken.updateMany({
        where: { id: foundToken.id, usedAt: null, revokedAt: null },
        data: {
          usedAt: new Date(),
          revokedAt: new Date(),
          revokedReason: 'rotated',
        },
      });
      if (claim.count !== 1) {
        // Lost the race — treat as reuse and revoke the family.
        await tx.refreshToken.updateMany({
          where: { familyId: foundToken.familyId, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'reuse_detected' },
        });
        throw new UnauthorizedError('Token reuse detected, session revoked');
      }
      const created = await tx.refreshToken.create({
        data: {
          tokenHash: newRefreshTokenHash,
          familyId: foundToken.familyId,
          userId: user.id,
          expiresAt,
        },
      });
      return created.id;
    });

    const newAccessToken = await signAccessToken({
      userId: user.id,
      tier: user.subscriptionTier,
      status: user.accountStatus,
    });

    const cookieValue = `${newTokenId}:${newRefreshTokenRaw}`;
    return { accessToken: newAccessToken, refreshToken: cookieValue };
  }

  async logout(refreshTokenCookie: string) {
  if (!refreshTokenCookie) return;
  const [tokenId, tokenRaw] = refreshTokenCookie.split(':');
  if (!tokenId || !tokenRaw) return;

  const foundToken = await this.prisma.refreshToken.findUnique({
    where: { id: tokenId },
  });

  if (foundToken && !foundToken.revokedAt) {
    const isValid = await compareToken(tokenRaw, foundToken.tokenHash);
    if (isValid) {
      await this.prisma.refreshToken.update({
        where: { id: foundToken.id },
        data: { revokedAt: new Date() },
      });
    }
  }
}

  async verifyEmail(userId: string, otp: string) {
    await this.verifyOtp(userId, otp, 'EMAIL');
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { emailVerified: true },
    });
    captureEvent(userId, 'signup_complete', { method: 'email_password' });
    captureEvent(userId, 'email_verified', { method: 'email_otp' });

    const { accessToken, refreshToken, familyId } = await this.generateTokens(
      user.id,
      user.subscriptionTier,
      user.accountStatus
    );
    return {
      accessToken,
      refreshToken,
      familyId,
      user: this.sanitizeUser(user),
    };
  }

  async verifyPhone(userId: string, otp: string) {
    await this.verifyOtp(userId, otp, 'PHONE');
    await this.prisma.user.update({
      where: { id: userId },
      data: { phoneVerified: true },
    });
  }

  async forgotPassword(email: string) {
    const user = await this.prisma.user.findFirst({
  where: { email, deletedAt: null },
});
    if (!user) return;
    await this.sendOtp(user.id, user.email, 'EMAIL');
  }

  async resetPassword(email: string, otp: string, newPassword: string) {
    const user = await this.prisma.user.findFirst({
  where: { email, deletedAt: null },
});
    if (!user) throw new NotFoundError('User not found');
    await this.verifyOtp(user.id, otp, 'EMAIL');
    const hashedPassword = await hashPassword(newPassword);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: hashedPassword },
    });
    await this.prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async sendOtp(userId: string, destination: string, type: 'EMAIL' | 'PHONE') {
    const otp = generateOtp();
    const hashedOtp = await hashOtp(otp);
    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + 10);

    await this.prisma.otpCode.deleteMany({ where: { userId, type } });
    await this.prisma.otpCode.create({
      data: {
        userId,
        codeHash: hashedOtp,
        type,
        expiresAt,
        attempts: 0,
      },
    });

    if (type === 'EMAIL') {
      // Plaintext OTP only printed in non-production envs. Production logs
      // (Datadog/Loki/Sentry breadcrumbs) must NEVER carry an active OTP
      // — that's effectively a credential.
      if (env.NODE_ENV !== 'production') {
        console.log(`[DEV OTP] Email: ${destination} | OTP: ${otp}`);
      }
      await sendEmail(destination, 'Your OTP Code', `Your OTP is ${otp}. It expires in 10 minutes.`);
    } else {
      // Twilio SMS placeholder — phone OTP cut from v1, dormant.
      if (env.NODE_ENV !== 'production') {
        console.log(`[DEV OTP] SMS to ${destination} | OTP: ${otp}`);
      }
    }
  }

  private async verifyOtp(userId: string, otp: string, type: 'EMAIL' | 'PHONE') {
    // Two layers of brute-force defense:
    //   1. Per-row `attempts` counter (3 max). Killed when /forgot-password
    //      deletes the OtpCode row, so it's not a real defense on its own.
    //   2. Per-(userId, type) Redis sliding-window counter (10 attempts /
    //      1 hour). Survives /forgot-password and /sendOtp, so an attacker
    //      who triggers a code reset cannot wipe the attempt history.
    //
    // Each invalid attempt increments BOTH counters. Each valid attempt
    // clears BOTH (so legitimate users aren't penalized for a prior typo).
    const slidingKey = otpAttemptKey(userId, type);
    const slidingCount = parseInt((await redis.get(slidingKey)) ?? '0', 10);
    if (slidingCount >= OTP_ATTEMPT_MAX) {
      throw new TooManyRequestsError('Max OTP attempts exceeded — try again in 1 hour');
    }

    const otpRecord = await this.prisma.otpCode.findFirst({
      where: { userId, type, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!otpRecord) {
      // Count "no record" as a failed attempt to slow down enumeration.
      await this.recordOtpFailure(slidingKey);
      throw new BadRequestError('OTP not found or expired');
    }
    if (otpRecord.attempts >= 3) {
      throw new TooManyRequestsError('Max OTP attempts exceeded for this code');
    }
    const isValid = await verifyOtp(otp, otpRecord.codeHash);
    if (!isValid) {
      await Promise.all([
        this.prisma.otpCode.update({
          where: { id: otpRecord.id },
          data: { attempts: { increment: 1 } },
        }),
        this.recordOtpFailure(slidingKey),
      ]);
      throw new BadRequestError('Invalid OTP');
    }
    await Promise.all([
      this.prisma.otpCode.delete({ where: { id: otpRecord.id } }),
      redis.del(slidingKey),
    ]);
  }

  private async recordOtpFailure(slidingKey: string): Promise<void> {
    const pipeline = redis.multi();
    pipeline.incr(slidingKey);
    pipeline.expire(slidingKey, OTP_ATTEMPT_WINDOW_SEC);
    await pipeline.exec();
  }

  private async generateTokens(userId: string, tier: string, status: string) {
    const accessToken = await signAccessToken({ userId, tier, status });
    const refreshTokenRaw = randomBytes(40).toString('hex');
    const refreshTokenHash = await hashToken(refreshTokenRaw);
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    const createdToken = await this.prisma.refreshToken.create({
      data: {
        tokenHash: refreshTokenHash,
        familyId,
        userId,
        expiresAt,
      },
    });

    const cookieValue = `${createdToken.id}:${refreshTokenRaw}`;
    return { accessToken, refreshToken: cookieValue, familyId };
  }

  private sanitizeUser(user: any) {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      subscriptionTier: user.subscriptionTier,
      accountStatus: user.accountStatus,
      emailVerified: user.emailVerified,
      phoneVerified: user.phoneVerified,
    };
  }
}