import { FastifyRequest, FastifyReply } from 'fastify'
import { ForbiddenError, NotFoundError, BadRequestError } from '../utils/errors'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * preHandler hook: resolves the active boutique for the authenticated user.
 * Reads X-Boutique-Id header. If present, validates ownership and that the
 * boutique is non-archived and non-deleted. If absent, falls back to the
 * user's earliest active boutique. Sets request.boutiqueId.
 *
 * TODO: cache (userId → first-active boutiqueId) in Redis with a 5-minute
 * TTL once load justifies it; v1 keeps the single per-request lookup.
 */
export async function boutiqueContext(
  request: FastifyRequest,
  _reply: FastifyReply,
): Promise<void> {
  const headerValueRaw = request.headers['x-boutique-id']
  const headerValue = Array.isArray(headerValueRaw) ? headerValueRaw[0] : headerValueRaw

  const prisma = request.server.prisma

  if (headerValue && headerValue.length > 0) {
    if (!UUID_RE.test(headerValue)) {
      throw new BadRequestError('X-Boutique-Id must be a valid UUID')
    }
    const boutique = await prisma.boutique.findFirst({
      where: {
        id: headerValue,
        userId: request.userId,
        archivedAt: null,
        deletedAt: null,
      },
      select: { id: true },
    })
    if (!boutique) {
      throw new ForbiddenError('Boutique not found or not accessible')
    }
    request.boutiqueId = boutique.id
    return
  }

  const fallback = await prisma.boutique.findFirst({
    where: {
      userId: request.userId,
      archivedAt: null,
      deletedAt: null,
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
  if (!fallback) {
    throw new NotFoundError(
      'No active boutique found for this account. Please contact support.',
    )
  }
  request.boutiqueId = fallback.id
}
