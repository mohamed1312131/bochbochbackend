import type { ExtendedPrismaClient } from '../../../plugins/prisma'
import { NotFoundError } from '../../../utils/errors'
import type {
  CreateNoteInput,
  UpdateNoteInput,
} from './customer-notes.schema'

export interface CustomerNoteResponse {
  id: string
  customerId: string
  content: string
  isPinned: boolean
  createdAt: Date
  updatedAt: Date
}

export class CustomerNotesService {
  constructor(private prisma: ExtendedPrismaClient) {}

  // Helper: confirm the customer exists in the caller's boutique.
  // Throws NotFoundError so cross-tenant access yields 404 rather than
  // leaking existence via a 403.
  private async assertCustomer(
    customerId: string,
    boutiqueId: string,
  ): Promise<void> {
    const c = await this.prisma.customer.findFirst({
      where: { id: customerId, boutiqueId, deletedAt: null },
      select: { id: true },
    })
    if (!c) throw new NotFoundError('Customer not found.')
  }

  async list(
    customerId: string,
    _userId: string,
    boutiqueId: string,
  ): Promise<CustomerNoteResponse[]> {
    await this.assertCustomer(customerId, boutiqueId)

    const rows = await this.prisma.customerNote.findMany({
      where: { customerId, boutiqueId, deletedAt: null },
      // Pinned first (at most one), then chronological DESC. Postgres
      // sorts booleans with TRUE > FALSE by default, but we want pinned
      // up top — `isPinned: 'desc'` puts TRUE first.
      orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
    })

    return rows.map((r) => this.format(r))
  }

  async create(
    customerId: string,
    userId: string,
    boutiqueId: string,
    input: CreateNoteInput,
  ): Promise<CustomerNoteResponse> {
    await this.assertCustomer(customerId, boutiqueId)

    return this.prisma.$transaction(async (tx) => {
      // Single-pin invariant. We hold a per-customer advisory lock so
      // two parallel creates with isPinned=true don't end up with two
      // pinned rows.
      if (input.isPinned) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`customer-note:${customerId}`}))`
        await tx.customerNote.updateMany({
          where: {
            customerId,
            boutiqueId,
            deletedAt: null,
            isPinned: true,
          },
          data: { isPinned: false },
        })
      }

      const created = await tx.customerNote.create({
        data: {
          boutiqueId,
          userId,
          customerId,
          content: input.content,
          isPinned: input.isPinned ?? false,
        },
      })

      return this.format(created)
    })
  }

  async update(
    customerId: string,
    noteId: string,
    _userId: string,
    boutiqueId: string,
    input: UpdateNoteInput,
  ): Promise<CustomerNoteResponse> {
    await this.assertCustomer(customerId, boutiqueId)

    return this.prisma.$transaction(async (tx) => {
      // Lock + load the target note. The customerId scope also
      // protects against cross-customer IDOR (noteId from a different
      // customer would 404 here).
      const existing = await tx.customerNote.findFirst({
        where: {
          id: noteId,
          customerId,
          boutiqueId,
          deletedAt: null,
        },
        select: { id: true, isPinned: true },
      })
      if (!existing) throw new NotFoundError('Note not found.')

      // If the caller is pinning this note (and it isn't already
      // pinned), enforce the single-pin invariant.
      const willPin = input.isPinned === true && !existing.isPinned
      if (willPin) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`customer-note:${customerId}`}))`
        await tx.customerNote.updateMany({
          where: {
            customerId,
            boutiqueId,
            deletedAt: null,
            isPinned: true,
            id: { not: noteId },
          },
          data: { isPinned: false },
        })
      }

      const updated = await tx.customerNote.update({
        where: { id: noteId },
        data: {
          ...(input.content !== undefined ? { content: input.content } : {}),
          ...(input.isPinned !== undefined
            ? { isPinned: input.isPinned }
            : {}),
          // userId is the original author; intentionally not bumped on
          // edit. updatedAt is bumped automatically by @updatedAt.
        },
      })
      return this.format(updated)
    })
  }

  async softDelete(
    customerId: string,
    noteId: string,
    _userId: string,
    boutiqueId: string,
  ): Promise<void> {
    await this.assertCustomer(customerId, boutiqueId)

    // CAS-style deletion — return 0 if the note was already deleted
    // or never existed under this customer.
    const result = await this.prisma.customerNote.updateMany({
      where: {
        id: noteId,
        customerId,
        boutiqueId,
        deletedAt: null,
      },
      data: { deletedAt: new Date() },
    })
    if (result.count === 0) {
      throw new NotFoundError('Note not found.')
    }
  }

  private format(note: {
    id: string
    customerId: string
    content: string
    isPinned: boolean
    createdAt: Date
    updatedAt: Date
  }): CustomerNoteResponse {
    return {
      id: note.id,
      customerId: note.customerId,
      content: note.content,
      isPinned: note.isPinned,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    }
  }
}
