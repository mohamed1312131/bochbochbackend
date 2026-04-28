import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { AuthService } from './auth.service';
import {
  registerSchema,
  loginSchema,
  googleLoginSchema,
  verifyEmailSchema,
  verifyPhoneSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  refreshSchema,
} from './auth.schema';
import { UnauthorizedError, TooManyRequestsError } from '../../utils/errors';
import { env } from '../../config/env';

async function rateLimit(
  redis: any,
  key: string,
  max: number,
  windowSec: number
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - windowSec;
  const multi = redis.multi();
  multi.zremrangebyscore(key, 0, windowStart);
  multi.zadd(key, now, `${now}-${Math.random()}`);
  multi.expire(key, windowSec);
  await multi.exec();
  const count = await redis.zcard(key);
  if (count > max) {
    throw new TooManyRequestsError('Too many requests');
  }
}

export default async function authRoutes(fastify: FastifyInstance) {
  const authService = new AuthService(fastify.prisma);

  fastify.post(
    '/register',
    {
      schema: { body: registerSchema },
      preHandler: async (request, _reply) => {
        const ip = request.ip;
        await rateLimit(fastify.redis, `rate:register:${ip}`, 3, 3600);
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { email, password, fullName, phone } = request.body as any;
      const result = await authService.register({ email, password, fullName, phone });
      reply.status(201).send(result);
    }
  );

  fastify.post(
    '/login',
    {
      schema: { body: loginSchema },
      preHandler: async (request, _reply) => {
        const ip = request.ip;
        await rateLimit(fastify.redis, `rate:login:${ip}`, 5, 900);
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { email, password, fcmToken } = request.body as any;
      const deviceFingerprint = request.headers['x-device-fingerprint'] as string | undefined;
      // Only pass deviceFingerprint if it exists
      const loginInput: any = { email, password };
      if (deviceFingerprint) loginInput.deviceFingerprint = deviceFingerprint;
      if (fcmToken) loginInput.fcmToken = fcmToken;
      const { accessToken, refreshToken, user } = await authService.login(loginInput);
      reply.setCookie('refreshToken', refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/v1/auth/refresh',
        maxAge: 30 * 24 * 60 * 60,
      });
      reply.send({ accessToken, refreshToken, user });
    }
  );

  fastify.post(
    '/login/google',
    { schema: { body: googleLoginSchema } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { idToken, fcmToken } = request.body as any;
      const deviceFingerprint = request.headers['x-device-fingerprint'] as string | undefined;
      const { accessToken, refreshToken, user } = await authService.loginGoogle(
        idToken,
        deviceFingerprint,
        fcmToken
      );
      reply.setCookie('refreshToken', refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/v1/auth/refresh',
        maxAge: 30 * 24 * 60 * 60,
      });
      reply.send({ accessToken, refreshToken, user });
    }
  );

  fastify.post(
    '/refresh',
    { schema: { body: refreshSchema } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      // Accept refreshToken from either cookie or request body
      const bodyToken = (request.body as any)?.refreshToken;
      const refreshToken = bodyToken || request.cookies.refreshToken;
      if (!refreshToken) {
        throw new UnauthorizedError('Refresh token missing');
      }
      const { accessToken, refreshToken: newRefreshToken } = await authService.refresh(refreshToken);
      reply.setCookie('refreshToken', newRefreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/v1/auth/refresh',
        maxAge: 30 * 24 * 60 * 60,
      });
      reply.send({ accessToken, refreshToken: newRefreshToken });
    }
  );

  fastify.post('/logout', async (request: FastifyRequest, reply: FastifyReply) => {
    const refreshToken = request.cookies.refreshToken;
    if (refreshToken) {
      await authService.logout(refreshToken);
    }
    reply.clearCookie('refreshToken', { path: '/api/v1/auth/refresh' });
    reply.status(204).send();
  });

  fastify.post(
    '/verify-email',
    { schema: { body: verifyEmailSchema } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { userId, otp } = request.body as any;
      await authService.verifyEmail(userId, otp);
      reply.send({ message: 'Email verified' });
    }
  );

  // Phone OTP cut from v1; route only registered when feature flag is on.
  if (env.PHONE_OTP_ENABLED) {
    fastify.post(
      '/verify-phone',
      { schema: { body: verifyPhoneSchema } },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { userId, otp } = request.body as any;
        await authService.verifyPhone(userId, otp);
        reply.send({ message: 'Phone verified' });
      }
    );
  }

  fastify.post(
    '/forgot-password',
    { schema: { body: forgotPasswordSchema } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { email } = request.body as any;
      await authService.forgotPassword(email);
      reply.send({ message: 'If email exists, OTP sent' });
    }
  );

  fastify.post(
    '/reset-password',
    { schema: { body: resetPasswordSchema } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { email, otp, newPassword } = request.body as any;
      await authService.resetPassword(email, otp, newPassword);
      reply.send({ message: 'Password reset successful' });
    }
  );
}