import { FastifyRequest, FastifyReply } from 'fastify';
import { verifyAccessToken } from '../lib/jwt';
import { UnauthorizedError } from '../utils/errors';

export async function authenticate(
  request: FastifyRequest,
  _reply: FastifyReply
) {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid authorization header');
  }
  const token = authHeader.slice(7);
  try {
    const payload = await verifyAccessToken(token);
    request.userId = payload.userId;
    request.userTier = payload.tier;
    request.userStatus = payload.status;
  } catch (err) {
    throw new UnauthorizedError('Invalid or expired token');
  }
}