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

/**
 * Sliding-window IP rate limiter backed by Redis ZSET.
 *
 * Behaviour notes:
 *   - Window is `windowSec` seconds, max `max` requests in that window.
 *   - We use a single MULTI for ZREMRANGEBYSCORE + ZADD + EXPIRE + ZCARD
 *     so the count is atomic with the insert (no over- or under-count
 *     race that the previous separate-zcard pattern allowed).
 *   - Fail-open on Redis errors — a Redis blip shouldn't take down login.
 */
async function rateLimit(
  redis: any,
  key: string,
  max: number,
  windowSec: number
): Promise<void> {
  try {
    const now = Math.floor(Date.now() / 1000);
    const windowStart = now - windowSec;
    const member = `${now}-${Math.random()}`;
    const results = await redis
      .multi()
      .zremrangebyscore(key, 0, windowStart)
      .zadd(key, now, member)
      .expire(key, windowSec)
      .zcard(key)
      .exec();
    // ioredis multi.exec returns [[err, val], ...]. The ZCARD result is at
    // index 3.
    const zcardEntry = results?.[3];
    const count = Array.isArray(zcardEntry) ? Number(zcardEntry[1] ?? 0) : 0;
    if (count > max) {
      throw new TooManyRequestsError('Too many requests');
    }
  } catch (err) {
    // Re-throw the rate-limit reject; swallow infrastructure errors.
    if (err instanceof TooManyRequestsError) throw err;
    // fall through (fail-open)
  }
}

/**
 * Build per-route preHandler that combines IP and (optionally) email-key
 * sliding-window limits. Used by /forgot-password, /reset-password,
 * /verify-email — endpoints that must resist both broad spray and
 * targeted brute force.
 */
function ipAndKeyLimiter(
  redis: any,
  bucket: string,
  ipMax: number,
  ipWindowSec: number,
  keyMax: number,
  keyWindowSec: number,
) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    await rateLimit(redis, `rl:${bucket}:ip:${request.ip}`, ipMax, ipWindowSec);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const target =
      typeof body.email === 'string'
        ? body.email.toLowerCase()
        : typeof body.userId === 'string'
          ? body.userId
          : null;
    if (target) {
      await rateLimit(redis, `rl:${bucket}:key:${target}`, keyMax, keyWindowSec);
    }
  };
}

const cookieSecure = env.NODE_ENV === 'production';

export default async function authRoutes(fastify: FastifyInstance) {
  const authService = new AuthService(fastify.prisma);

  fastify.post(
    '/register',
    {
      schema: { body: registerSchema },
      preHandler: async (request, _reply) => {
        await rateLimit(fastify.redis, `rl:register:ip:${request.ip}`, 3, 3600);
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
        await rateLimit(fastify.redis, `rl:login:ip:${request.ip}`, 5, 900);
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { email, password, fcmToken } = request.body as any;
      const deviceFingerprint = request.headers['x-device-fingerprint'] as string | undefined;
      const loginInput: any = { email, password };
      if (deviceFingerprint) loginInput.deviceFingerprint = deviceFingerprint;
      if (fcmToken) loginInput.fcmToken = fcmToken;
      const { accessToken, refreshToken, user } = await authService.login(loginInput);
      reply.setCookie('refreshToken', refreshToken, {
        httpOnly: true,
        secure: cookieSecure,
        sameSite: 'strict',
        path: '/api/v1/auth/refresh',
        maxAge: 30 * 24 * 60 * 60,
      });
      reply.send({ accessToken, refreshToken, user });
    }
  );

  fastify.post(
    '/login/google',
    {
      schema: { body: googleLoginSchema },
      preHandler: async (request, _reply) => {
        await rateLimit(fastify.redis, `rl:login:ip:${request.ip}`, 10, 900);
      },
    },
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
        secure: cookieSecure,
        sameSite: 'strict',
        path: '/api/v1/auth/refresh',
        maxAge: 30 * 24 * 60 * 60,
      });
      reply.send({ accessToken, refreshToken, user });
    }
  );

  fastify.post(
    '/refresh',
    {
      schema: { body: refreshSchema },
      preHandler: async (request, _reply) => {
        // 30 refreshes / minute / IP — covers normal cold-start bursts but
        // limits an attacker hammering a stolen cookie before the legit
        // user notices.
        await rateLimit(fastify.redis, `rl:refresh:ip:${request.ip}`, 30, 60);
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const bodyToken = (request.body as any)?.refreshToken;
      const refreshToken = bodyToken || request.cookies.refreshToken;
      if (!refreshToken) {
        throw new UnauthorizedError('Refresh token missing');
      }
      const { accessToken, refreshToken: newRefreshToken } = await authService.refresh(refreshToken);
      reply.setCookie('refreshToken', newRefreshToken, {
        httpOnly: true,
        secure: cookieSecure,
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
    {
      schema: { body: verifyEmailSchema },
      // 5/15min per IP + 5/15min per userId — combined with the Redis
      // sliding-window OTP attempt counter inside verifyOtp (10/hr per
      // user+type) this closes the previous unlimited-brute-force window.
      preHandler: ipAndKeyLimiter(
        fastify.redis,
        'verify-email',
        5,
        15 * 60,
        5,
        15 * 60,
      ),
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { userId, otp } = request.body as any;
      const { accessToken, refreshToken, user } =
        await authService.verifyEmail(userId, otp);
      reply.setCookie('refreshToken', refreshToken, {
        httpOnly: true,
        secure: cookieSecure,
        sameSite: 'strict',
        path: '/api/v1/auth/refresh',
        maxAge: 30 * 24 * 60 * 60,
      });
      reply.send({ accessToken, refreshToken, user, message: 'Email verified' });
    }
  );

  if (env.PHONE_OTP_ENABLED) {
    fastify.post(
      '/verify-phone',
      {
        schema: { body: verifyPhoneSchema },
        preHandler: ipAndKeyLimiter(
          fastify.redis,
          'verify-phone',
          5,
          15 * 60,
          5,
          15 * 60,
        ),
      },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { userId, otp } = request.body as any;
        await authService.verifyPhone(userId, otp);
        reply.send({ message: 'Phone verified' });
      }
    );
  }

  fastify.post(
    '/forgot-password',
    {
      schema: { body: forgotPasswordSchema },
      // 3/hour per IP + 3/hour per email — controls Brevo cost AND
      // prevents an attacker from using /forgot-password as a way to wipe
      // OTP attempt records (see verifyOtp comments).
      preHandler: ipAndKeyLimiter(
        fastify.redis,
        'forgot-password',
        3,
        3600,
        3,
        3600,
      ),
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { email } = request.body as any;
      await authService.forgotPassword(email);
      reply.send({ message: 'If email exists, OTP sent' });
    }
  );

  fastify.post(
    '/reset-password',
    {
      schema: { body: resetPasswordSchema },
      preHandler: ipAndKeyLimiter(
        fastify.redis,
        'reset-password',
        5,
        15 * 60,
        5,
        15 * 60,
      ),
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { email, otp, newPassword } = request.body as any;
      await authService.resetPassword(email, otp, newPassword);
      reply.send({ message: 'Password reset successful' });
    }
  );
}
