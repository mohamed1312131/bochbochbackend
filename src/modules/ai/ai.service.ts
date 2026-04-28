// AI module — service layer
// Reference: AI_MODULE.md §6 (sessions), AI_CAPTION_IMAGE_FLOW.md §11

import { Prisma } from '@prisma/client'
import type { ExtendedPrismaClient } from '../../plugins/prisma'
import type Redis from 'ioredis'
import {
  BadRequestError,
  NotFoundError,
} from '../../utils/errors'
import type { CreateSessionInput, SessionResponse } from './ai.schema'
import type { AiPlatform, AiSessionStatus } from './ai.types'

/**
 * Session idle timeout — sessions with lastActivityAt older than this
 * are treated as abandoned. The background cleanup cron (added later)
 * uses this constant to decide what to mark as EXPIRED.
 *
 * Keep as a constant so tests and cron agree.
 */
export const SESSION_IDLE_TIMEOUT_MS = 60 * 60 * 1000 // 1 hour

export class AiService {
  constructor(
    private readonly prisma: ExtendedPrismaClient,
    private readonly redis: Redis,
  ) {}

  // ─── Health ──────────────────────────────────────────────────────────────

  async ping(): Promise<{
    status: 'ok'
    module: 'ai'
    dependencies: { database: 'ok' | 'error'; redis: 'ok' | 'error' }
    timestamp: string
  }> {
    let database: 'ok' | 'error' = 'ok'
    try {
      await this.prisma.$queryRaw`SELECT 1`
    } catch {
      database = 'error'
    }

    let redis: 'ok' | 'error' = 'ok'
    try {
      const result = await this.redis.ping()
      if (result !== 'PONG') redis = 'error'
    } catch {
      redis = 'error'
    }

    return {
      status: 'ok',
      module: 'ai',
      dependencies: { database, redis },
      timestamp: new Date().toISOString(),
    }
  }

  // ─── Sessions ────────────────────────────────────────────────────────────

  /**
   * Create a new AI session OR return the user's existing active session.
   *
   * Q3 decision: max 1 ACTIVE session per user. Creating while another is
   * active returns the existing one instead of erroring. Client never sees
   * a "you already have a session" error — we just hand back the old one.
   *
   * Q1 decision: no quota consumed here. Quota deducts on first real AI call
   * (analyze/enhance/captions). Session creation is free.
   */
  async createSession(
    userId: string,
    boutiqueId: string,
    input: CreateSessionInput,
  ): Promise<SessionResponse> {
    // If user supplied a productId, verify it belongs to this user + boutique.
    if (input.productId) {
      const product = await this.prisma.product.findFirst({
        where: { id: input.productId, userId, boutiqueId, deletedAt: null },
        select: { id: true },
      })
      if (!product) {
        throw new BadRequestError('Product not found')
      }
    }

    // Check for existing ACTIVE session — idempotent behavior.
    const existing = await this.prisma.aiSession.findFirst({
      where: { userId, boutiqueId, status: 'ACTIVE' },
      orderBy: { lastActivityAt: 'desc' },
    })

    if (existing) {
      // Update lastActivityAt so the cleanup cron doesn't expire it out from under us.
      const touched = await this.prisma.aiSession.update({
        where: { id: existing.id },
        data: { lastActivityAt: new Date() },
      })
      return this.formatSession(touched)
    }

    // Create fresh session.
    const session = await this.prisma.aiSession.create({
      data: {
        userId,
        boutiqueId,
        productId: input.productId ?? null,
        platform: input.platform ?? null,
        status: 'ACTIVE',
        clientMetadata: input.clientMetadata ?? Prisma.JsonNull,
      },
    })

    return this.formatSession(session)
  }

  /**
   * Get a single session by ID, with ownership check.
   */
  async getSession(sessionId: string, userId: string, boutiqueId: string): Promise<SessionResponse> {
    const session = await this.prisma.aiSession.findFirst({
      where: { id: sessionId, userId, boutiqueId },
    })

    if (!session) {
      throw new NotFoundError('Session not found')
    }

    return this.formatSession(session)
  }

  /**
   * List the user's ACTIVE session(s). In practice at most one per Q3 decision,
   * but we keep this as a list endpoint in case we later expand to multiple.
   */
  async listActiveSessions(userId: string, boutiqueId: string): Promise<SessionResponse[]> {
    const sessions = await this.prisma.aiSession.findMany({
      where: { userId, boutiqueId, status: 'ACTIVE' },
      orderBy: { lastActivityAt: 'desc' },
    })

    return sessions.map((s) => this.formatSession(s))
  }

  /**
   * Mark an active session as ABANDONED.
   * Idempotent — already-abandoned sessions return successfully.
   * Cannot abandon COMPLETED or EXPIRED sessions (different semantics).
   */
  async abandonSession(
    sessionId: string,
    userId: string,
    boutiqueId: string,
  ): Promise<SessionResponse> {
    const session = await this.prisma.aiSession.findFirst({
      where: { id: sessionId, userId, boutiqueId },
    })

    if (!session) {
      throw new NotFoundError('Session not found')
    }

    if (session.status === 'ABANDONED') {
      return this.formatSession(session)
    }

    if (session.status !== 'ACTIVE') {
      throw new BadRequestError(
        `Cannot abandon session in status ${session.status}`,
      )
    }

    const updated = await this.prisma.aiSession.update({
      where: { id: sessionId },
      data: {
        status: 'ABANDONED',
        abandonedAt: new Date(),
      },
    })

    return this.formatSession(updated)
  }

  /**
   * Update lastActivityAt on a session. Called internally by other endpoints
   * (photo upload, analyze, captions) to mark the session as alive.
   *
   * Not exposed as an HTTP endpoint — clients have no reason to call it.
   * Skips sessions in terminal states.
   */
  async touchSession(sessionId: string): Promise<void> {
    const session = await this.prisma.aiSession.findUnique({
      where: { id: sessionId },
      select: { status: true },
    })

    if (!session || session.status !== 'ACTIVE') {
      // Silently ignore — caller shouldn't need to care about session state
      // when all they want to do is record activity.
      return
    }

    await this.prisma.aiSession.update({
      where: { id: sessionId },
      data: { lastActivityAt: new Date() },
    })
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private formatSession(session: {
    id: string
    status: string
    productId: string | null
    platform: string | null
    startedAt: Date
    lastActivityAt: Date
    completedAt: Date | null
    abandonedAt: Date | null
  }): SessionResponse {
    return {
      id: session.id,
      status: session.status as AiSessionStatus,
      productId: session.productId,
      platform: session.platform as AiPlatform | null,
      startedAt: session.startedAt.toISOString(),
      lastActivityAt: session.lastActivityAt.toISOString(),
      completedAt: session.completedAt?.toISOString() ?? null,
      abandonedAt: session.abandonedAt?.toISOString() ?? null,
    }
  }
}
