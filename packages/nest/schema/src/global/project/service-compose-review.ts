import {
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from '@deployer/nest-schema/global/project/deployment'

/**
 * A service's compose review — WHERE its compose file lives, WHAT a reviewer
 * accepted, and WHAT a later read found.
 *
 * One row per service. The baseline snapshot and its fingerprint are the truth
 * a release is checked against; a fresh read that differs becomes a PENDING
 * plan (`pending_*`), never a silent baseline move. `version` is the
 * optimistic-concurrency token an accept must name.
 *
 * `service_config_hash` binds the accepted baseline to the service's compose
 * configuration (`builderId`, `composeFile`, profiles). The runtime gate refuses
 * a deployment when the current configuration hashes differently: a review of
 * file A does not approve a release that now builds file B.
 *
 * The table is owned by svc-project (the writer); svc-runtime only READS it in
 * the deployment gate (see `table-ownership.ts`).
 */
export const serviceComposeReviews = pgTable(
    'service_compose_reviews',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** The code host the file lives on. `github` is the only provider today. */
        provider: text('provider').default('github').notNull(),
        /** The provider connection/app the file was read through. */
        appId: text('app_id').default('').notNull(),
        owner: text('owner').notNull(),
        repo: text('repo').notNull(),
        /** The branch the file is read at; empty means the repository default. */
        branch: text('branch').default('').notNull(),
        path: text('path').notNull(),
        /** The fingerprint of the last snapshot the server computed. */
        fingerprint: text('fingerprint').notNull(),
        /** The fingerprint a reviewer accepted: the release gate's baseline. */
        reviewedFingerprint: text('reviewed_fingerprint').notNull(),
        /**
         * Hash of `{builderId, composeFile, profiles}` at review time. The gate
         * refuses a deployment whose current configuration hashes differently.
         */
        serviceConfigHash: text('service_config_hash').default('').notNull(),
        /** The parsed snapshot a reviewer accepted (`ComposeSnapshot`). */
        baselineSnapshot: jsonb('baseline_snapshot')
            .$type<unknown>()
            .notNull(),
        /** A newer read no reviewer has accepted yet. */
        pendingSnapshot: jsonb('pending_snapshot').$type<unknown>(),
        /** The structural diff between the baseline and `pending_snapshot`. */
        pendingDiff: jsonb('pending_diff').$type<unknown>(),
        pendingFingerprint: text('pending_fingerprint'),
        pendingAt: timestamp('pending_at'),
        /** When the file was last read (whether or not it changed). */
        checkedAt: timestamp('checked_at'),
        reviewedAt: timestamp('reviewed_at'),
        reviewedBy: text('reviewed_by'),
        /** Monotonic per service; an accept must name the version it read. */
        version: integer('version').default(1).notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('service_compose_reviews_service_uniq').on(table.serviceId),
        index('service_compose_reviews_updated_idx').on(table.updatedAt),
        index('service_compose_reviews_source_idx').on(
            table.owner,
            table.repo,
            table.branch,
            table.path
        ),
    ]
)

export type ServiceComposeReviewRow =
    typeof serviceComposeReviews.$inferSelect
export type NewServiceComposeReviewRow =
    typeof serviceComposeReviews.$inferInsert
