import { sql } from 'drizzle-orm'
import {
    boolean,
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
import { middlewareDefinitions } from '../traefik/ingress'

import { encryptedText } from '../../codecs/codec-registry'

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

// ─── F05: preview protection, approvals, scoped resources and operator ledger ─

/**
 * One approval request for a preview that requires a person's decision before
 * it deploys. The partial unique index keeps at most one `pending` request per
 * preview, so two concurrent webhook deliveries cannot open two queues.
 */
export type PreviewApprovalStatus =
    'pending' | 'approved' | 'rejected' | 'withdrawn'

export const previewApprovals = pgTable(
    'preview_approvals',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        previewId: uuid('preview_id')
            .notNull()
            .references(() => pullRequestPreviews.id, { onDelete: 'cascade' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        status: text('status')
            .$type<PreviewApprovalStatus>()
            .notNull()
            .default('pending'),
        requestedBy: text('requested_by').notNull(),
        requestedDeliveryId: text('requested_delivery_id'),
        decidedBy: text('decided_by'),
        decidedAt: timestamp('decided_at', { withTimezone: true }),
        decisionReason: text('decision_reason'),
        headSha: text('head_sha').notNull(),
        pullRequestNumber: integer('pull_request_number').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('preview_approvals_pending_preview_uidx')
            .on(table.previewId)
            .where(sql`${table.status} = 'pending'`),
        index('preview_approvals_project_status_idx').on(
            table.projectId,
            table.status
        ),
        index('preview_approvals_service_status_idx').on(
            table.serviceId,
            table.status
        ),
        check(
            'preview_approvals_status_check',
            sql`${table.status} IN ('pending', 'approved', 'rejected', 'withdrawn')`
        ),
        check(
            'preview_approvals_pull_request_number_check',
            sql`${table.pullRequestNumber} > 0`
        ),
    ]
)

export type PreviewApprovalRow = typeof previewApprovals.$inferSelect
export type PreviewApprovalInsert = typeof previewApprovals.$inferInsert

/** The access gate enforced for one preview: open, sign-in, or link token. */
export type PreviewAccessMode = 'none' | 'sign-in' | 'token'
export type PreviewAccessStatus = 'active' | 'pending' | 'refused'

export const previewAccessStates = pgTable(
    'preview_access_states',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        previewId: uuid('preview_id')
            .notNull()
            .references(() => pullRequestPreviews.id, { onDelete: 'cascade' }),
        mode: text('mode').$type<PreviewAccessMode>().notNull().default('none'),
        status: text('status')
            .$type<PreviewAccessStatus>()
            .notNull()
            .default('pending'),
        enforced: boolean('enforced').notNull().default(false),
        reason: text('reason'),
        tokenHash: text('token_hash'),
        /** Persisted auth-provider ref the route middleware was bound to. */
        authProviderRef: text('auth_provider_ref'),
        /** Traefik middleware name attached to the preview route. */
        middlewareRef: text('middleware_ref'),
        /** Traefik route/router identity the middleware is attached to. */
        routerRef: text('router_ref'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('preview_access_states_preview_id_uidx').on(
            table.previewId
        ),
        check(
            'preview_access_states_mode_check',
            sql`${table.mode} IN ('none', 'sign-in', 'token')`
        ),
        check(
            'preview_access_states_status_check',
            sql`${table.status} IN ('active', 'pending', 'refused')`
        ),
    ]
)

export type PreviewAccessStateRow = typeof previewAccessStates.$inferSelect
export type PreviewAccessStateInsert = typeof previewAccessStates.$inferInsert

/** A preview-scoped secret: a literal, an environment-variable reference, or a named platform secret. */
export type PreviewSecretSource =
    'literal' | 'environment-variable' | 'platform-secret'

/** Explicit classification of a preview secret binding; unclassified values default to secret. */
export type PreviewSecretBindingClassification =
    'secret' | 'non-secret' | 'sealed'

export const previewSecretBindings = pgTable(
    'preview_secret_bindings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        key: text('key').notNull(),
        source: text('source').$type<PreviewSecretSource>().notNull(),
        value: encryptedText('value'),
        secretRef: text('secret_ref'),
        required: boolean('required').notNull().default(true),
        classification: text('classification')
            .$type<PreviewSecretBindingClassification>()
            .notNull()
            .default('secret'),
        inheritFromBaseline: boolean('inherit_from_baseline')
            .notNull()
            .default(false),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('preview_secret_bindings_service_key_uidx').on(
            table.serviceId,
            table.key
        ),
        index('preview_secret_bindings_project_service_idx').on(
            table.projectId,
            table.serviceId
        ),
        check(
            'preview_secret_bindings_source_check',
            sql`${table.source} IN ('literal', 'environment-variable', 'platform-secret')`
        ),
        check(
            'preview_secret_bindings_classification_check',
            sql`${table.classification} IN ('secret', 'non-secret', 'sealed')`
        ),
        check(
            'preview_secret_bindings_key_check',
            sql`${table.key} ~ '^[A-Za-z_][A-Za-z0-9_]*$'`
        ),
    ]
)

export type PreviewSecretBindingRow = typeof previewSecretBindings.$inferSelect
export type PreviewSecretBindingInsert =
    typeof previewSecretBindings.$inferInsert

/** How a preview's dependency is bound: shared, staging, isolated, ephemeral or external. */
export type PreviewDependencyBindingMode =
    'shared' | 'staging' | 'isolated' | 'ephemeral' | 'external'
export type PreviewDependencyBindingSeed = 'none' | 'schema' | 'latest-backup'

export const previewDependencyBindings = pgTable(
    'preview_dependency_bindings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        dependencyKey: text('dependency_key').notNull(),
        dependencyServiceId: uuid('dependency_service_id'),
        mode: text('mode')
            .$type<PreviewDependencyBindingMode>()
            .notNull()
            .default('shared'),
        seed: text('seed')
            .$type<PreviewDependencyBindingSeed>()
            .notNull()
            .default('none'),
        externalUrl: text('external_url'),
        linkConfig: jsonb('link_config')
            .$type<Record<string, string>>()
            .notNull()
            .default({}),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('preview_dependency_bindings_service_key_uidx').on(
            table.serviceId,
            table.dependencyKey
        ),
        index('preview_dependency_bindings_project_service_idx').on(
            table.projectId,
            table.serviceId
        ),
        check(
            'preview_dependency_bindings_mode_check',
            sql`${table.mode} IN ('shared', 'staging', 'isolated', 'ephemeral', 'external')`
        ),
        check(
            'preview_dependency_bindings_seed_check',
            sql`${table.seed} IN ('none', 'schema', 'latest-backup')`
        ),
    ]
)

export type PreviewDependencyBindingRow =
    typeof previewDependencyBindings.$inferSelect
export type PreviewDependencyBindingInsert =
    typeof previewDependencyBindings.$inferInsert

/** Operator action ledger for preview controls (trigger, retry, extend, teardown, approval). */
export type PreviewOperatorAction =
    | 'trigger'
    | 'retry'
    | 'redeploy'
    | 'extend'
    | 'teardown'
    | 'approve'
    | 'reject'
export type PreviewOperatorActionOutcome = 'succeeded' | 'refused' | 'failed'

export const previewOperatorActions = pgTable(
    'preview_operator_actions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        previewId: uuid('preview_id').references(() => pullRequestPreviews.id, {
            onDelete: 'set null',
        }),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id'),
        action: text('action').$type<PreviewOperatorAction>().notNull(),
        actorId: text('actor_id').notNull(),
        outcome: text('outcome')
            .$type<PreviewOperatorActionOutcome>()
            .notNull(),
        reason: text('reason'),
        detail: jsonb('detail').$type<Record<string, unknown>>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('preview_operator_actions_preview_created_idx').on(
            table.previewId,
            table.createdAt
        ),
        index('preview_operator_actions_service_created_idx').on(
            table.serviceId,
            table.createdAt
        ),
        check(
            'preview_operator_actions_action_check',
            sql`${table.action} IN ('trigger', 'retry', 'redeploy', 'extend', 'teardown', 'approve', 'reject')`
        ),
        check(
            'preview_operator_actions_outcome_check',
            sql`${table.outcome} IN ('succeeded', 'refused', 'failed')`
        ),
    ]
)

export type PreviewOperatorActionRow =
    typeof previewOperatorActions.$inferSelect
export type PreviewOperatorActionInsert =
    typeof previewOperatorActions.$inferInsert

// ─── G09: persisted preview protection binding (auth provider + Traefik) ────

export type PreviewProtectionBindingMode = 'sign-in' | 'token'
export type PreviewProtectionTokenStatus = 'active' | 'revoked'

/**
 * The service-level protection binding resolved by the preview protection adapter.
 * `sign-in` binds an auth-provider ref to an enabled Traefik `forwardAuth` middleware
 * definition; `token` binds a generated token (only its hash is stored) to an enabled
 * Traefik `basicAuth`/`forwardAuth` middleware. `routerName` is the Traefik router/route
 * binding identity used when the route is attached. No plaintext token is ever stored.
 */
export const previewProtectionBindings = pgTable(
    'preview_protection_bindings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        mode: text('mode').$type<PreviewProtectionBindingMode>().notNull(),
        authProviderRef: text('auth_provider_ref'),
        middlewareDefinitionId: uuid('middleware_definition_id').references(
            () => middlewareDefinitions.id,
            { onDelete: 'set null' }
        ),
        middlewareName: text('middleware_name').notNull(),
        routerName: text('router_name').notNull(),
        tokenHash: text('token_hash'),
        tokenStatus: text('token_status')
            .$type<PreviewProtectionTokenStatus>()
            .notNull()
            .default('active'),
        enabled: boolean('enabled').notNull().default(true),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('preview_protection_bindings_service_mode_uidx').on(
            table.serviceId,
            table.mode
        ),
        index('preview_protection_bindings_project_service_idx').on(
            table.projectId,
            table.serviceId
        ),
        check(
            'preview_protection_bindings_mode_check',
            sql`${table.mode} IN ('sign-in', 'token')`
        ),
        check(
            'preview_protection_bindings_token_status_check',
            sql`${table.tokenStatus} IN ('active', 'revoked')`
        ),
    ]
)

export type PreviewProtectionBindingRow =
    typeof previewProtectionBindings.$inferSelect
export type PreviewProtectionBindingInsert =
    typeof previewProtectionBindings.$inferInsert
