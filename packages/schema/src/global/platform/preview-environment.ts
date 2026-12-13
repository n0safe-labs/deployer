import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { projects, services } from '../project/deployment'
import { deployments } from '../runtime/deployment'

import { gitProviderConnections } from './git-provider-connection'

/**
 * C06 — one preview environment per pull request (per service).
 *
 * The row is the durable state machine of a pull-request preview:
 * `queued → provisioning → ready | failed → destroying → destroyed`, with
 * `skipped` for a PR the deployment rules refused. `deliveryId` is the webhook
 * delivery that created it and `lastDeliveryId` the newest one that touched it,
 * so a redelivery is traceable without a second ledger.
 *
 * `previewName` is the legacy subdomain shape (`pr-<n>`), `previewDomain` and
 * `previewUrl` are filled once the route/DNS exists, and `deploymentId` points
 * at the real deployment that backs the preview — the resource chip shows the
 * runtime state of that deployment, never a guessed one.
 *
 * `legacyPreviewId` mirrors the `preview_environments.id` when the legacy
 * lifecycle provisioned one. No FK: the legacy table is drained by its own
 * owner, and a cascade would delete this record as a side effect.
 */
export type PullRequestPreviewStatus =
    | 'queued'
    | 'provisioning'
    | 'ready'
    | 'failed'
    | 'destroying'
    | 'destroyed'
    | 'skipped'

export const pullRequestPreviews = pgTable(
    'pull_request_previews',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        connectionId: uuid('connection_id')
            .notNull()
            .references(() => gitProviderConnections.id, {
                onDelete: 'cascade',
            }),
        provider: text('provider').notNull(),
        /** The provider's own repository id (numeric for GitHub, string elsewhere). */
        repositoryExternalId: text('repository_external_id'),
        /** `owner/repo`; the provider-visible identity a PR belongs to. */
        repositoryFullName: text('repository_full_name').notNull(),
        repositoryUrl: text('repository_url').notNull(),
        pullRequestNumber: integer('pull_request_number').notNull(),
        /** The PR head commit the preview was (last) built from. */
        headSha: text('head_sha').notNull(),
        headBranch: text('head_branch'),
        baseBranch: text('base_branch').notNull(),
        baseSha: text('base_sha'),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        /** The environment name the preview runs as (`preview` by default). */
        environmentName: text('environment_name').notNull().default('preview'),
        status: text('status')
            .$type<PullRequestPreviewStatus>()
            .notNull()
            .default('queued'),
        /** Why the preview is in its current state (never contains a secret). */
        statusDetail: text('status_detail'),
        /** Legacy subdomain shape / `pr-<n>`. */
        previewName: text('preview_name').notNull(),
        previewDomain: text('preview_domain'),
        previewUrl: text('preview_url'),
        deploymentId: uuid('deployment_id').references(() => deployments.id, {
            onDelete: 'set null',
        }),
        /** Legacy `preview_environments.id`, when one exists. No FK on purpose. */
        legacyPreviewId: uuid('legacy_preview_id'),
        /** When the preview expires if nothing touches it (`ttlAt` is the GC seam). */
        ttlAt: timestamp('ttl_at', { withTimezone: true }),
        /** When the PR was closed/merged and the preview began tearing down. */
        closedAt: timestamp('closed_at', { withTimezone: true }),
        /** The delivery that created this preview; the idempotency checkpoint. */
        deliveryId: text('delivery_id').notNull(),
        /** The newest delivery that changed it. */
        lastDeliveryId: text('last_delivery_id'),
        metadata: jsonb('metadata').$type<Record<string, unknown>>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('pull_request_previews_connection_repo_pr_service_uidx').on(
            table.connectionId,
            table.repositoryFullName,
            table.pullRequestNumber,
            table.serviceId
        ),
        index('pull_request_previews_service_status_idx').on(
            table.serviceId,
            table.status
        ),
        index('pull_request_previews_deployment_id_idx').on(table.deploymentId),
        index('pull_request_previews_ttl_at_idx').on(table.ttlAt),
        check(
            'pull_request_previews_status_check',
            sql`${table.status} IN ('queued', 'provisioning', 'ready', 'failed', 'destroying', 'destroyed', 'skipped')`
        ),
        check(
            'pull_request_previews_pull_request_number_check',
            sql`${table.pullRequestNumber} > 0`
        ),
    ]
)

export type PullRequestPreviewRow = typeof pullRequestPreviews.$inferSelect
export type PullRequestPreviewInsert = typeof pullRequestPreviews.$inferInsert
