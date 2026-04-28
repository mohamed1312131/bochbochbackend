// AI module — route registration
// Reference: AI_CAPTION_IMAGE_FLOW.md §12 (API surface), AI_MODULE.md §9/§10 (enforcement)
// Pattern mirrors src/modules/products/products.routes.ts

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { authenticate } from '../../middleware/authenticate'
import { requireQuota } from '../../middleware/require-quota'
import { requireCostCeiling } from '../../middleware/require-cost-ceiling'
import { AiService } from './ai.service'
import { AiPhotoService } from './photos/ai-photos.service'
import { AnalyzeService } from './analyze/analyze.service'
import { analyzeSessionIdParamSchema } from './analyze/analyze.schema'
import { CaptionsService } from './captions/captions.service'
import {
  captionsRequestSchema,
  captionsSessionIdParamSchema,
  type CaptionsRequest,
} from './captions/captions.schema'
import type { SubscriptionTier } from './ai.types'
import {
  createSessionSchema,
  sessionIdParamSchema,
  photoSessionIdParamSchema,
} from './ai.schema'

export default async function aiRoutes(fastify: FastifyInstance) {
  const aiService = new AiService(fastify.prisma, fastify.redis)
  const aiPhotoService = new AiPhotoService(fastify.prisma)
  const analyzeService = new AnalyzeService(
    fastify.prisma,
    fastify.aiProviders.text,
    fastify.circuitBreaker,
    fastify.quotaService,
    fastify.costTracker,
  )
  const captionsService = new CaptionsService(
    fastify.prisma,
    fastify.aiProviders.text,
    fastify.circuitBreaker,
    fastify.quotaService,
    fastify.costTracker,
    fastify.log,
  )

  fastify.addHook('preHandler', authenticate)

  // ─── Health ──────────────────────────────────────────────────────────────

  fastify.get('/ping', async (_request, reply) => {
    const result = await aiService.ping()
    reply.send(result)
  })

  // ─── Sessions ────────────────────────────────────────────────────────────

  fastify.post(
    '/sessions',
    { schema: { body: createSessionSchema } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = request.body as unknown as import('./ai.schema').CreateSessionInput
      const result = await aiService.createSession(request.userId, request.boutiqueId, input)
      // 200 instead of 201 because we may be returning an existing session
      reply.status(200).send(result)
    },
  )

  fastify.get(
    '/sessions',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const result = await aiService.listActiveSessions(request.userId, request.boutiqueId)
      reply.send(result)
    },
  )

  fastify.get(
    '/sessions/:id',
    { schema: { params: sessionIdParamSchema } },
    async (
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) => {
      const result = await aiService.getSession(request.params.id, request.userId, request.boutiqueId)
      reply.send(result)
    },
  )

  // ─── Session hydration (for app resume / re-entry) ──────────────────────
  // Returns session metadata + all photos + latest analyze result in one
  // round trip. latestAnalysis matches the analyze cache-hit response shape
  // so Flutter can reuse the same renderer regardless of origin.

  fastify.get(
    '/sessions/:id/state',
    { schema: { params: sessionIdParamSchema } },
    async (
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) => {
      const { id: sessionId } = request.params

      // Ownership + existence check via the session service.
      // Throws NotFoundError (404) for both missing and non-owned — matches
      // existing pattern on GET /sessions/:id.
      const session = await aiService.getSession(sessionId, request.userId, request.boutiqueId)

      const [photoRows, latestAnalysis] = await Promise.all([
        fastify.prisma.aiSessionPhoto.findMany({
          where: { sessionId },
          orderBy: { displayOrder: 'asc' },
          select: {
            id: true,
            cloudinaryUrl: true,
            status: true,
            displayOrder: true,
            uploadedAt: true,
          },
        }),
        analyzeService.findLatestAnalysisForSession(sessionId),
      ])

      reply.send({
        session,
        photos: photoRows.map((p) => ({
          id: p.id,
          cloudinaryUrl: p.cloudinaryUrl,
          status: p.status,
          displayOrder: p.displayOrder,
          uploadedAt: p.uploadedAt.toISOString(),
        })),
        latestAnalysis,
      })
    },
  )

  // ─── Quota status ────────────────────────────────────────────────────────
  // Read-only snapshot for the AI Studio hub. Intentionally NOT gated by
  // requireActiveSubscription — SOFT_LOCKED users must still see why they're
  // locked. Not rate-limited at the route level: global plugin (100/min/IP)
  // already covers it and this endpoint is called once per hub open.

  fastify.get(
    '/quota-status',
    async (request: FastifyRequest, reply: FastifyReply) => {
      // Read tier from DB rather than JWT — tier can change mid-session
      // (upgrade/downgrade) and hub should reflect reality.
      // TODO: re-audit when AI module is enabled (v2). Should be findFirst
      // with soft-delete filter; current findUnique bypasses the soft-delete
      // extension because findUnique only accepts unique fields.
      const user = await fastify.prisma.user.findUnique({
        where: { id: request.userId },
        select: { subscriptionTier: true },
      })

      if (!user) {
        reply.status(404).send({
          statusCode: 404,
          code: 'USER_NOT_FOUND',
          message: 'User not found',
        })
        return
      }

      const status = await fastify.quotaService.getStatusForUser(
        request.userId,
        user.subscriptionTier as SubscriptionTier,
      )
      reply.send(status)
    },
  )

  fastify.patch(
    '/sessions/:id/abandon',
    { schema: { params: sessionIdParamSchema } },
    async (
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) => {
      const result = await aiService.abandonSession(request.params.id, request.userId, request.boutiqueId)
      reply.send(result)
    },
  )

  // ─── Test endpoints for middleware chain verification (Step 3.4) ────────
  // These exist ONLY to prove the enforcement middleware works end-to-end
  // without waiting for real AI endpoints (Step 5+). Remove in Step 5.
  //
  // Each endpoint exercises a different quota feature so we can test all
  // three in the smoke script.
  //
  // The handler does zero real work — it just increments quota (to simulate
  // a successful AI call) and returns a marker payload. This proves the
  // middleware gate + quota increment flow is wired correctly.

  async function testEnforcementHandler(
    feature: 'analyze' | 'enhance' | 'captions',
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    // Simulate a successful "AI call" by incrementing quota.
    await fastify.quotaService.increment(request.userId, feature)
    reply.send({
      ok: true,
      feature,
      userId: request.userId,
      message: 'Test endpoint — middleware chain passed',
    })
  }

  fastify.post(
    '/_test-enforcement/analyze',
    {
      preHandler: [requireQuota('analyze'), requireCostCeiling],
    },
    async (request, reply) => testEnforcementHandler('analyze', request, reply),
  )

  fastify.post(
    '/_test-enforcement/enhance',
    {
      preHandler: [requireQuota('enhance'), requireCostCeiling],
    },
    async (request, reply) => testEnforcementHandler('enhance', request, reply),
  )

  fastify.post(
    '/_test-enforcement/captions',
    {
      preHandler: [requireQuota('captions'), requireCostCeiling],
    },
    async (request, reply) => testEnforcementHandler('captions', request, reply),
  )

  // ─── Photo upload ────────────────────────────────────────────────────────
  // NOT quota-gated: upload is free. Quota deducts on analyze/enhance.
  // NOT cost-gated: no AI provider hit on upload.

  fastify.post(
    '/sessions/:sessionId/photos',
    {
      schema: {
        params: photoSessionIdParamSchema,
      },
    },
    async (
      request: FastifyRequest<{ Params: { sessionId: string } }>,
      reply: FastifyReply,
    ) => {
      const multipart = await request.file()

      if (!multipart) {
        reply.status(400).send({
          statusCode: 400,
          code: 'NO_FILE',
          message: 'No file uploaded. Use multipart/form-data with a file field.',
        })
        return
      }

      const fileBuffer = await multipart.toBuffer()
      const mimeType = multipart.mimetype
      const sizeBytes = fileBuffer.length

      const photo = await aiPhotoService.upload(
        request.params.sessionId,
        request.userId,
        request.boutiqueId,
        { fileBuffer, mimeType, sizeBytes },
      )

      // Touch the session so the 1-hour idle timeout resets.
      await aiService.touchSession(request.params.sessionId)

      reply.status(photo.deduped ? 200 : 201).send({ photo })
    },
  )

  // ─── Analyze ─────────────────────────────────────────────────────────────
  // Quota-gated (feature: analyze) and cost-gated (daily ceiling).

  fastify.post(
    '/sessions/:sessionId/analyze',
    {
      schema: { params: analyzeSessionIdParamSchema },
      preHandler: [requireQuota('analyze'), requireCostCeiling],
    },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string }
      const { response, cached } = await analyzeService.analyze(
        sessionId,
        request.userId,
        request.boutiqueId,
        request.userTier as SubscriptionTier,
      )
      if (cached) {
        reply.header('X-Analyze-Cached', 'true')
        reply.status(200).send(response)
      } else {
        reply.status(201).send(response)
      }
    },
  )

  // ─── Captions ────────────────────────────────────────────────────────────
  // Gemini-backed. Requires a prior ANALYZE generation on the session.
  // Quota-gated (captions feature), cost-gated.

  fastify.post(
    '/sessions/:sessionId/captions',
    {
      schema: {
        params: captionsSessionIdParamSchema,
        body: captionsRequestSchema,
      },
      preHandler: [requireQuota('captions'), requireCostCeiling],
    },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string }
      const body = request.body as CaptionsRequest

      const result = await captionsService.generate(
        sessionId,
        request.userId,
        request.boutiqueId,
        body,
      )

      reply.status(201).send(result)
    },
  )
}
