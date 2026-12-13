import { sql } from 'drizzle-orm'
import {
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { pullRequestPreviews } from './preview-environment'

/**
 * C06 — the status check the platform publishes for a pull-request preview.
 *
 * One row per `(preview, commit)` is the local record of what the provider was
 * told: the state the platform computed, the provider-side check id (GitHub's
 * check-run id; null for providers that update by `context`), and the delivery
 * that last wrote it. A provider that cannot be updated in place re-posts with
 * the same `context`; `providerSupportsUpdate` in the client result says which
 * path ran. `refusalReason` records a typed refusal (missing scope, no status
 * permission) instead of pretending the check succeeded.
 */
export type PreviewStatusCheckState =
    'queued' | 'in_progress' | 'success' | 'failure' | 'error'

export const previewStatusChecks = pgTable(
    'preview_status_checks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        previewId: uuid('preview_id')
            .notNull()
            .references(() => pullRequestPreviews.id, { onDelete: 'cascade' }),
        provider: text('provider').notNull(),
        repositoryFullName: text('repository_full_name').notNull(),
        commitSha: text('commit_sha').notNull(),
        state: text('state').$type<PreviewStatusCheckState>().notNull(),
        /** The check context/name the provider shows (`deployer/preview`). */
        context: text('context').notNull().default('deployer/preview'),
        /** Where the check links (the preview URL, once it exists). */
        targetUrl: text('target_url'),
        /** Provider-side check id (GitHub check-run id); null when updating by context. */
        externalCheckId: text('external_check_id'),
        deliveryId: text('delivery_id').notNull(),
        lastDeliveryId: text('last_delivery_id'),
        /** Why the last write was refused, when it was (never contains a secret). */
        refusalReason: text('refusal_reason'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('preview_status_checks_preview_commit_uidx').on(
            table.previewId,
            table.commitSha
        ),
        index('preview_status_checks_external_check_id_idx').on(
            table.externalCheckId
        ),
        index('preview_status_checks_state_idx').on(table.state),
        check(
            'preview_status_checks_state_check',
            sql`${table.state} IN ('queued', 'in_progress', 'success', 'failure', 'error')`
        ),
    ]
)

export type PreviewStatusCheckRow = typeof previewStatusChecks.$inferSelect
export type PreviewStatusCheckInsert = typeof previewStatusChecks.$inferInsert
