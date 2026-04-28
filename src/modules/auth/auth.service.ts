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
import {
  BadRequestError,
  UnauthorizedError,
  ConflictError,
  TooManyRequestsError,
  NotFoundError,
} from '../../utils/errors';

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
      await this.prisma.deviceToken.upsert({
        where: { deviceFingerprint: input.deviceFingerprint },
        update: {
          fcmToken: input.fcmToken,
          lastRefreshedAt: new Date(),
          isActive: true,
          platform, // required field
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
    } else {
      if (!user.passwordHash && googleUser.name && !user.fullName) {
        user = await this.prisma.user.update({
          where: { id: user.id },
          data: { fullName: googleUser.name },
        });
      }
    }

    const { accessToken, refreshToken, familyId } = await this.generateTokens(
      user.id,
      user.subscriptionTier,
      user.accountStatus
    );

    if (deviceFingerprint && fcmToken) {
      const plat = platform || 'mobile';
      await this.prisma.deviceToken.upsert({
        where: { deviceFingerprint },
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

  if (!foundToken || foundToken.revokedAt || foundToken.expiresAt < new Date()) {
    throw new UnauthorizedError('Invalid refresh token');
  }

  const isValid = await compareToken(tokenRaw, foundToken.tokenHash);
  if (!isValid) {
    throw new UnauthorizedError('Invalid refresh token');
  }

  if (foundToken.usedAt) {
    await this.prisma.refreshToken.updateMany({
      where: { familyId: foundToken.familyId },
      data: { revokedAt: new Date() },
    });
    throw new UnauthorizedError('Token reuse detected, session revoked');
  }

  await this.prisma.refreshToken.update({
    where: { id: foundToken.id },
    data: { usedAt: new Date() },
  });

  const user = await this.prisma.user.findFirst({
    where: { id: foundToken.userId, deletedAt: null },
  });
  if (!user) throw new UnauthorizedError('User not found');

  const newAccessToken = await signAccessToken({
    userId: user.id,
    tier: user.subscriptionTier,
    status: user.accountStatus,
  });

  const newRefreshTokenRaw = randomBytes(40).toString('hex');
  const newRefreshTokenHash = await hashToken(newRefreshTokenRaw);
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + parseInt(process.env.TRIAL_DAYS || '30', 10));

  const newToken = await this.prisma.refreshToken.create({
    data: {
      tokenHash: newRefreshTokenHash,
      familyId: foundToken.familyId,
      userId: user.id,
      expiresAt,
    },
  });

  const cookieValue = `${newToken.id}:${newRefreshTokenRaw}`;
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
    await this.prisma.user.update({
      where: { id: userId },
      data: { emailVerified: true },
    });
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
      console.log(`[DEV OTP] Email: ${destination} | OTP: ${otp}`);
      await sendEmail(destination, 'Your OTP Code', `Your OTP is ${otp}. It expires in 10 minutes.`);
    } else {
      // Twilio SMS placeholder
      console.log(`SMS OTP to ${destination}: ${otp}`);
    }
  }

  private async verifyOtp(userId: string, otp: string, type: 'EMAIL' | 'PHONE') {
    const otpRecord = await this.prisma.otpCode.findFirst({
      where: { userId, type, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!otpRecord) {
      throw new BadRequestError('OTP not found or expired');
    }
    if (otpRecord.attempts >= 3) {
      throw new TooManyRequestsError('Max OTP attempts exceeded');
    }
    const isValid = await verifyOtp(otp, otpRecord.codeHash);
    if (!isValid) {
      await this.prisma.otpCode.update({
        where: { id: otpRecord.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestError('Invalid OTP');
    }
    await this.prisma.otpCode.delete({ where: { id: otpRecord.id } });
  }

  private async generateTokens(userId: string, tier: string, status: string) {
  const accessToken = await signAccessToken({ userId, tier, status });
  const refreshTokenRaw = randomBytes(40).toString('hex');
  const refreshTokenHash = await hashToken(refreshTokenRaw);
  const familyId = randomUUID();
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + parseInt(process.env.TRIAL_DAYS || '30', 10));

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