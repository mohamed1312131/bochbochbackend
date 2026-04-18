import { FastifyRequest, FastifyReply } from 'fastify'
import { SoftLockedError, SuspendedError, UnauthorizedError } from '../utils/errors'

export async function requireActiveSubscription(
  request: FastifyRequest,
  _reply: FastifyReply
) {
  const prisma = request.server.prisma

  const user = await prisma.user.findFirst({
    where: { id: request.userId, deletedAt: null },
  })

  if (!user) throw new UnauthorizedError('User not found')

  if (user.accountStatus === 'SOFT_LOCKED') {
    throw new SoftLockedError()
  }

  if (user.accountStatus === 'SUSPENDED') {
    throw new SuspendedError()
  }
}