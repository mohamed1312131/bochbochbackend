/**
 * Phase B backfill: ensure every user has a default Boutique and propagate
 * boutique_id to all 13 boutique-scoped tables for their existing rows.
 *
 * Idempotent: safe to re-run. A user with an existing non-archived,
 * non-deleted boutique reuses it; UPDATE statements only touch rows whose
 * boutique_id is still NULL.
 *
 * Uses prismaRaw (un-extended client) so the soft-delete extension does
 * not silently filter out users we need to backfill.
 *
 * Run with:  npx tsx src/scripts/backfill-boutiques.ts
 */
import 'dotenv/config'
import { prismaRaw } from '../plugins/prisma'

const BOUTIQUE_SCOPED_TABLES = [
  'products',
  'orders',
  'customers',
  'ad_campaigns',
  'stock_alert_settings',
  'attribute_definitions',
  'ai_generations',
  'ai_sessions',
  'processed_images',
  'weekly_summaries',
  'notifications',
  'notification_cooldowns',
  'brand_voice_profiles',
] as const

async function main() {
  const users = await prismaRaw.user.findMany({
    where: { deletedAt: null },
    select: { id: true, email: true },
    orderBy: { createdAt: 'asc' },
  })

  let usersProcessed = 0
  let boutiquesCreated = 0
  let totalRowsUpdated = 0
  const errors: Array<{ userId: string; error: string }> = []

  for (const user of users) {
    try {
      const result = await prismaRaw.$transaction(async (tx) => {
        let boutique = await tx.boutique.findFirst({
          where: { userId: user.id, archivedAt: null, deletedAt: null },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        })

        let createdNew = false
        if (!boutique) {
          boutique = await tx.boutique.create({
            data: { userId: user.id, name: 'Boutique principale' },
            select: { id: true },
          })
          createdNew = true
        }

        const counts: Record<string, number> = {}
        for (const table of BOUTIQUE_SCOPED_TABLES) {
          const r = await tx.$executeRawUnsafe(
            `UPDATE "${table}" SET boutique_id = $1::uuid WHERE user_id = $2::uuid AND boutique_id IS NULL`,
            boutique.id,
            user.id,
          )
          counts[table] = r
        }

        return { boutiqueId: boutique.id, createdNew, counts }
      })

      const updatedSum = Object.values(result.counts).reduce((a, b) => a + b, 0)
      totalRowsUpdated += updatedSum
      usersProcessed += 1
      if (result.createdNew) boutiquesCreated += 1

      const counts = result.counts
      const tableSummary = BOUTIQUE_SCOPED_TABLES
        .filter((t) => counts[t] > 0)
        .map((t) => `${counts[t]} ${t}`)
        .join(', ') || 'no rows to update'

      const verb = result.createdNew ? 'created' : 'reused'
      console.log(
        `user ${user.id} (${user.email}): ${verb} boutique ${result.boutiqueId} — ${tableSummary}`,
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      errors.push({ userId: user.id, error: message })
      console.error(`user ${user.id}: FAILED — ${message}`)
    }
  }

  console.log(
    `\nFinal: ${usersProcessed} users processed, ${boutiquesCreated} new boutiques created, ${totalRowsUpdated} rows updated. Errors: ${errors.length}.`,
  )

  await prismaRaw.$disconnect()
  process.exit(errors.length > 0 ? 1 : 0)
}

main().catch(async (err) => {
  console.error('FATAL:', err)
  await prismaRaw.$disconnect().catch(() => {})
  process.exit(1)
})
