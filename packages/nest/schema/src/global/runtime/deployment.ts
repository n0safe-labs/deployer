import {
    pgTable,
    text,
    timestamp,
    boolean,
    integer,
    uuid,
    jsonb,
    pgEnum,
    index,
    uniqueIndex,
    type AnyPgColumn,
} from 'drizzle-orm/pg-core'

import {
    deploymentPhaseSchema,
    deploymentStatusSchema,
    logLevelSchema,
    rollbackStatusSchema,
} from '@deployer/contracts-common'
import { user } from '@deployer/nest-schema/global/identity/auth'
import { sourceTypeEnum } from '@deployer/nest-schema/global/platform/deployment'
import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import { environments } from '@deployer/nest-schema/global/project/environment'
import { zodEnumToPgEnumValues } from '@deployer/nest-schema/global/utils/zod-enum'

import { encryptedJson } from '../../codecs/codec-registry'
import { organization } from '../identity/organization'

export const deploymentStatusEnum = pgEnum('deployment_status', [
    ...zodEnumToPgEnumValues(deploymentStatusSchema),
])

export const deploymentPhaseEnum = pgEnum('deployment_phase', [
    ...zodEnumToPgEnumValues(deploymentPhaseSchema),
])

/** PROJ-089: one second-person decision per parked production deployment. */
export const deploymentApprovalStatusEnum = pgEnum(
    'deployment_approval_status',
    ['pending', 'approved', 'rejected', 'expired']
)

export const deploymentApprovalVoteDecisionEnum = pgEnum(
    'deployment_approval_vote_decision',
    ['approved', 'rejected', 'break_glass']
)

export const logLevelEnum = pgEnum('log_level', [
    ...zodEnumToPgEnumValues(logLevelSchema),
])

// Deployments table - individual deployment instances
export const deployments = pgTable(
    'deployments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary, auto-stamped from `service_id` by migration 0121's trigger. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        triggeredBy: text('triggered_by').references(() => user.id, {
            onDelete: 'set null',
        }), // Can be null for webhook triggers
        status: deploymentStatusEnum('status').default('pending').notNull(),
        /**
         * DEPLOY-007: the target environment's NAME — free-form (`qa`,
         * `feature-x`, `production`, …). Was a 4-value pg enum, which made every
         * custom environment undeployable. `environmentId` points at the row.
         *
         * NOT NULL on purpose: an existing deployment always has a name. The
         * column has no DEFAULT, so a writer must supply the value explicitly.
         */
        environment: text('environment').notNull(),
        /** The environment this deployment was created FROM (its rules were active). */
        environmentId: uuid('environment_id').references(
            (): AnyPgColumn => environments.id,
            { onDelete: 'set null' }
        ),
        /**
         * DEPLOY-003: the immutable release manifest this attempt was queued with — the
         * resolved plan, effective config and env snapshot REFS (never secret values).
         * Persisted before the job is enqueued so a restart can re-run or audit the
         * attempt from the row alone.
         */
        releaseManifest:
            jsonb('release_manifest').$type<Record<string, unknown>>(),
        sourceType: sourceTypeEnum('source_type').notNull(),
        sourceConfig: jsonb('source_config').$type<{
            // Discriminated union shape — see DeploymentTriggerSourceSchema.
            sourceType:
                | 'github'
                | 'gitlab'
                | 'gitea'
                | 'bitbucket'
                | 'upload'
                | 'custom'
            // GitHub / GitLab / Gitea / Bitbucket
            repositoryUrl?: string
            branch?: string
            commitSha?: string
            // GitHub
            pullRequestNumber?: number
            // GitLab
            mergeRequestIid?: number
            // Bitbucket
            pullRequestId?: number
            // Upload
            uploadId?: string
            uploadPath?: string
            fileName?: string
            fileSize?: number
            // Custom
            customData?: Record<string, unknown>
        }>(),
        buildStartedAt: timestamp('build_started_at'),
        buildCompletedAt: timestamp('build_completed_at'),
        deployStartedAt: timestamp('deploy_started_at'),
        deployCompletedAt: timestamp('deploy_completed_at'),
        containerName: text('container_name'), // Docker container name
        containerImage: text('container_image'), // Docker image tag
        /**
         * DEPLOY-005: the immutable digest of the image this deployment runs —
         * `sha256:…` from the registry push (or a digest-pinned prebuilt pull), the local
         * image id for a single-node build. The tag alone cannot name the bytes that ran,
         * so rollback replay, CVE mapping and image GC pin on this.
         */
        imageDigest: text('image_digest'),
        domainUrl: text('domain_url'), // Full domain URL for the deployment
        healthCheckUrl: text('health_check_url'), // Full URL for health checks
        errorMessage: text('error_message'), // Error details if deployment fails
        // Phase tracking for reconciliation and crash recovery
        phase: deploymentPhaseEnum('phase').default('queued'),
        phaseProgress: integer('phase_progress').default(0),
        phaseMetadata: jsonb('phase_metadata').$type<{
            sourceCommit?: string
            filesCopied?: number
            totalFiles?: number
            containerId?: string
            error?: string
            stack?: string
        }>(),
        phaseUpdatedAt: timestamp('phase_updated_at').$defaultFn(
            () => new Date()
        ),
        metadata: jsonb('metadata').$type<{
            buildLogs?: string
            buildDuration?: number
            deployDuration?: number
            resourceUsage?: Record<string, unknown>
            // Additional fields for deployment controller
            stage?: string
            progress?: number
            cancelReason?: string
            cancelledAt?: Date
            version?: string
            // Git-related metadata
            branch?: string
            pr?: number
            customName?: string
            // Rollback metadata
            rollbackFrom?: string
            targetDeploymentId?: string
            // PROJ-089 approval metadata
            approvalStatus?: 'pending' | 'approved' | 'rejected' | 'expired'
            approvalExpiredAt?: string
            approvalRequestId?: string
            // Free-form extras written by newer code without a schema bump.
            [key: string]: unknown
        }>(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // Boot reconciliation scans four statuses; retention and the service page read the recent
        // rows of one service. Without these the queue's own tables were indexed and `deployments`
        // table-scanned on every tick.
        index('deployments_status_created_idx').on(
            table.status,
            table.createdAt
        ),
        index('deployments_service_created_idx').on(
            table.serviceId,
            table.createdAt
        ),
        index('deployments_created_idx').on(table.createdAt),
        index('deployments_organization_id_idx').on(table.organizationId),
    ]
)

// Deployment logs - structured logging for all deployment activities
export const deploymentLogs = pgTable(
    'deployment_logs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        deploymentId: uuid('deployment_id')
            .notNull()
            .references(() => deployments.id, { onDelete: 'cascade' }),
        level: logLevelEnum('level').default('info').notNull(),
        message: text('message').notNull(),
        phase: text('phase'), // e.g., "build", "deploy", "health-check"
        step: text('step'), // e.g., "clone-repository", "docker-build", "start-container"
        service: text('service'), // Service name for logs
        stage: text('stage'), // Current deployment stage
        metadata: jsonb('metadata').$type<{
            duration?: number
            exitCode?: number
            containerLogs?: string
            errorStack?: string
            correlationId?: string
            traceId?: string
            spanId?: string
        }>(),
        timestamp: timestamp('timestamp')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // The build-output sink and the log page both read one deployment's logs in time order.
        index('deployment_logs_deployment_timestamp_idx').on(
            table.deploymentId,
            table.timestamp
        ),
    ]
)

// Saved deployment stream definitions (typed stream search + CRUD)
export const deploymentStreams = pgTable('deployment_streams', {
    id: uuid('id').primaryKey().defaultRandom(),
    coreStreamId: uuid('core_stream_id'),
    name: text('name').notNull(),
    description: text('description'),
    isActive: boolean('is_active').default(true).notNull(),
    deploymentId: uuid('deployment_id').references(() => deployments.id, {
        onDelete: 'cascade',
    }),
    serviceId: uuid('service_id').references(() => services.id, {
        onDelete: 'cascade',
    }),
    projectId: uuid('project_id').references(() => projects.id, {
        onDelete: 'cascade',
    }),
    statusFilter: deploymentStatusEnum('status_filter'),
    /** Environment NAME filter (free-form since DEPLOY-007). */
    environmentFilter: text('environment_filter'),
    eventTypes: jsonb('event_types').$type<string[]>(),
    replayDefault: boolean('replay_default').default(true).notNull(),
    replayLimitDefault: integer('replay_limit_default').default(100).notNull(),
    createdBy: text('created_by').references(() => user.id, {
        onDelete: 'set null',
    }),
    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
    updatedAt: timestamp('updated_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

// Deployment Rollbacks - track rollback operations
export const rollbackStatusEnum = pgEnum('rollback_status', [
    ...zodEnumToPgEnumValues(rollbackStatusSchema),
])

export const deploymentRollbacks = pgTable('deployment_rollbacks', {
    id: uuid('id').primaryKey().defaultRandom(),
    fromDeploymentId: uuid('from_deployment_id')
        .notNull()
        .references(() => deployments.id, { onDelete: 'cascade' }),
    toDeploymentId: uuid('to_deployment_id')
        .notNull()
        .references(() => deployments.id, { onDelete: 'cascade' }),
    triggeredBy: text('triggered_by').references(() => user.id, {
        onDelete: 'set null',
    }),
    status: rollbackStatusEnum('status').default('pending').notNull(),
    reason: text('reason'), // Why the rollback was triggered
    startedAt: timestamp('started_at'),
    completedAt: timestamp('completed_at'),
    failedAt: timestamp('failed_at'),
    errorMessage: text('error_message'),
    metadata: jsonb('metadata').$type<{
        containersRemoved?: string[]
        routesUpdated?: string[]
        symlinksRecreated?: string[]
        filesRestored?: number
        [key: string]: unknown
    }>(),
    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
    updatedAt: timestamp('updated_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

// Deployment Rules - configure automatic deployments based on GitHub events
export const deploymentRuleTriggerEnum = pgEnum('deployment_rule_trigger', [
    'push', // On push to branch
    'pull_request', // On PR open/update
    'tag', // On tag creation
    'release', // On release creation
    'manual', // Manual trigger only
])

export const deploymentRules = pgTable('deployment_rules', {
    id: uuid('id').primaryKey().defaultRandom(),
    serviceId: uuid('service_id')
        .notNull()
        .references(() => services.id, { onDelete: 'cascade' }),
    name: text('name').notNull(), // e.g., "Production deployments", "Preview PRs"
    trigger: deploymentRuleTriggerEnum('trigger').notNull(),
    isEnabled: boolean('is_enabled').default(true).notNull(),
    priority: integer('priority').default(0).notNull(), // Higher number = higher priority

    // Branch/Tag matching
    branchPattern: text('branch_pattern'), // e.g., "main", "master", "release/*", "feature/*"
    excludeBranchPattern: text('exclude_branch_pattern'), // e.g., "dev/*"
    tagPattern: text('tag_pattern'), // e.g., "v*", "release-*"

    // PR-specific rules
    prLabels: jsonb('pr_labels').$type<string[]>(), // Only deploy PRs with these labels
    prTargetBranches: jsonb('pr_target_branches').$type<string[]>(), // Only PRs targeting these branches
    requireApproval: boolean('require_approval').default(false),
    minApprovals: integer('min_approvals').default(1),

    // Deployment configuration
    /** Target environment NAME (free-form since DEPLOY-007). */
    environment: text('environment').notNull(),
    autoMergeOnSuccess: boolean('auto_merge_on_success').default(false),
    autoDeleteOnMerge: boolean('auto_delete_on_merge').default(true), // For preview envs

    // Custom configuration overrides, encrypted at rest (PROJ-020).
    environmentVariables: encryptedJson('environment_variables').$type<
        Record<string, string>
    >(),
    builderConfigOverride: jsonb('builder_config_override').$type<{
        buildCommand?: string
        outputDirectory?: string
        [key: string]: unknown
    }>(),

    metadata: jsonb('metadata').$type<{
        description?: string
        lastTriggeredAt?: string
        triggerCount?: number
        [key: string]: unknown
    }>(),

    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
    updatedAt: timestamp('updated_at')
        .$defaultFn(() => new Date())
        .notNull(),
})

/**
 * PROJ-089/DEPLOY-009 — the production approval gate.
 *
 * One row per deployment that `requireApprovalForProduction` parked in
 * `awaiting_approval`. The queue job exists but is not claimable until `status`
 * becomes `approved`; a denial, a withdrawal or the expiry settles the deployment
 * as `failed` and cancels the job. `requestedBy` is null for a webhook/system
 * trigger, whose actor is recorded on the sealed manifest instead.
 *
 * `expiresAt` is enforced whenever the row is read or decided (there is no cron):
 * an expired request can never be approved later.
 */
export const deploymentApprovals = pgTable(
    'deployment_approvals',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** One approval per attempt; a retry is a new attempt and asks again. */
        deploymentId: uuid('deployment_id')
            .notNull()
            .unique()
            .references(() => deployments.id, { onDelete: 'cascade' }),
        status: deploymentApprovalStatusEnum('status')
            .default('pending')
            .notNull(),
        /** Who triggered the deploy; null when a system actor did. */
        requestedBy: text('requested_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** `system:<source>` for a webhook/schedule-triggered attempt. */
        requestedBySystem: text('requested_by_system'),
        /** The project role a decider needs: no deployer, member or viewer. */
        requiredRole: text('required_role').default('maintainer').notNull(),
        requiredApprovals: integer('required_approvals').default(1).notNull(),
        decidedBy: text('decided_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        decidedAt: timestamp('decided_at'),
        comment: text('comment'),
        expiresAt: timestamp('expires_at').notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        /** The expiry scan and the pending inbox both read by status. */
        index('deployment_approvals_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
    ]
)

/**
 * PROJ-089/DEPLOY-009 — one decision per distinct person.
 *
 * `status` on the request settles only when the policy is met: approved once
 * count(distinct approved user_id) >= required_approvals, rejected as soon as one
 * eligible person rejects. The unique index is the duplicate-vote guard.
 */
export const deploymentApprovalVotes = pgTable(
    'deployment_approval_votes',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        deploymentId: uuid('deployment_id')
            .notNull()
            .references(() => deployments.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        decision: deploymentApprovalVoteDecisionEnum('decision').notNull(),
        comment: text('comment'),
        decidedAt: timestamp('decided_at').notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('deployment_approval_votes_deployment_user_idx').on(
            table.deploymentId,
            table.userId
        ),
        index('deployment_approval_votes_deployment_decided_idx').on(
            table.deploymentId,
            table.decidedAt
        ),
    ]
)

/**
 * Environment-to-environment promotions.
 *
 * Declared here, beside the deployments they create, because runtime is the
 * single writer: the environment rows themselves stay project-owned, so this
 * table references them without joining the project tier's schema boundary.
 */
export const environmentPromotions = pgTable('environment_promotions', {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceEnvironmentId: uuid('source_environment_id')
        .notNull()
        .references(() => environments.id, { onDelete: 'cascade' }),
    targetEnvironmentId: uuid('target_environment_id')
        .notNull()
        .references(() => environments.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id').references(() => services.id, {
        onDelete: 'cascade',
    }), // Optional: specific service promotion
    status: text('status').default('pending').notNull(), // pending, success, failed, cancelled
    promotedBy: text('promoted_by')
        .notNull()
        .references(() => user.id, { onDelete: 'cascade' }),
    // Promotion details
    sourceDeploymentId: uuid('source_deployment_id'), // Source deployment being promoted
    targetDeploymentId: uuid('target_deployment_id'), // Resulting deployment in target
    metadata: jsonb('metadata').$type<{
        reason?: string
        approvedBy?: string
        approvalRequired?: boolean
        rollbackPlan?: string
        duration?: number
        errorMessage?: string
    }>(),
    startedAt: timestamp('started_at')
        .$defaultFn(() => new Date())
        .notNull(),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at')
        .$defaultFn(() => new Date())
        .notNull(),
})
