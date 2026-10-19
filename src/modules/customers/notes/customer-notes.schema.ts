import { z } from 'zod'
import { MAX_NOTE_CONTENT_LENGTH } from './customer-notes.types'

// POST /customers/:id/notes
export const createNoteSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, 'Le contenu de la note est requis.')
      .max(
        MAX_NOTE_CONTENT_LENGTH,
        `Le contenu ne doit pas dépasser ${MAX_NOTE_CONTENT_LENGTH} caractères.`,
      ),
    isPinned: z.boolean().optional(),
  })
  .strict()

export type CreateNoteInput = z.infer<typeof createNoteSchema>

// PATCH /customers/:id/notes/:noteId — at least one of `content` or
// `isPinned` must be present (refine rejects an all-undefined payload).
export const updateNoteSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, 'Le contenu de la note est requis.')
      .max(
        MAX_NOTE_CONTENT_LENGTH,
        `Le contenu ne doit pas dépasser ${MAX_NOTE_CONTENT_LENGTH} caractères.`,
      )
      .optional(),
    isPinned: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) => v.content !== undefined || v.isPinned !== undefined,
    'Au moins un champ à modifier est requis.',
  )

export type UpdateNoteInput = z.infer<typeof updateNoteSchema>
