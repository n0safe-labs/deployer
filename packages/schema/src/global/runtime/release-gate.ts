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

/** The persisted verdicts of a verify-before-flip smoke gate run. */
export const RELEASE_GATE_RUN_STATUSES = [
    'pending',
    'running',
    'passed',
    'failed',
    'refused',
    'not_configured',
] as const
export type ReleaseGateRunStatus = (typeof RELEASE_GATE_RUN_STATUSES)[number]

export const RELEASE_GATE_CHECK_STATUSES = [
    'passed',
    'failed',
    'refused',
] as const
export type ReleaseGateCheckStatus =
    (typeof RELEASE_GATE_CHECK_STATUSES)[number]

export const TRAFFIC_SHADOW_STATE_STATUSES = [
    'disabled',
    'configured',
    'refused',
    'unknown',
    'observed',
] as const
export type TrafficShadowStateStatus =
    (typeof TRAFFIC_SHADOW_STATE_STATUSES)[number]

/** The private-lane candidate a smoke gate or shadow policy targets. */
export type ReleaseGateCandidateTarget = {
    readonly host?: string
    readonly url?: string
    readonly containerName?: string
    readonly swarmServiceName?: string
    readonly network?: string
    readonly port?: number
}

export type ReleaseGateCheckResult = {
    readonly name: string
    readonly kind: 'http' | 'tcp' | 'script'
    readonly status: ReleaseGateCheckStatus
    readonly attempts: number
    readonly durationMs: number
    readonly startedAt: string
    readonly finishedAt: string
    readonly message: string | null
    readonly refusalCode: string | null
    readonly detail: Record<string, unknown> | null
}

export type TrafficShadowDescriptorRecord = {
    readonly kind: 'traefik_mirroring'
    readonly serviceName: string
    readonly primaryServiceName: string
    readonly mirrorServiceName: string
    readonly config: {
        readonly mirroring: {
            readonly service: string
            readonly mirrors: readonly {
                readonly name: string
                readonly percent: number
            }[]
        }
    }
    readonly mirrorBackend: {
        readonly name: string
        readonly url: string
    }
    readonly match: {
        readonly headers: Readonly<Record<string, string>>
        readonly methods: readonly string[]
        readonly pathPrefix: string | null
    } | null
}

/**
 * One verify-before-flip smoke gate execution, keyed by deployment. A new run
 * inserts a row in `running` and finishes it with the full per-check result
 * list. `checks` is the JSONB result projection (never the request body or
 * command output); the latest row decides whether a weight flip may proceed.
 */
export const releaseGateRuns = pgTable(
    'release_gate_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        deploymentId: uuid('deployment_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        environment: text('environment').notNull(),
        status: text('status')
            .$type<ReleaseGateRunStatus>()
            .default('pending')
            .notNull(),
        candidate: jsonb('candidate')
            .$type<ReleaseGateCandidateTarget>()
            .notNull(),
        checks: jsonb('checks')
            .$type<ReleaseGateCheckResult[]>()
            .notNull()
            .default([]),
        refusalCode: text('refusal_code'),
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        durationMs: integer('duration_ms'),
        actorId: text('actor_id'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('release_gate_runs_deployment_created_idx').on(
            table.organizationId,
            table.deploymentId,
            table.createdAt
        ),
        index('release_gate_runs_service_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.status
        ),
        check(
            'release_gate_runs_status_check',
            sql`${table.status} IN ('pending', 'running', 'passed', 'failed', 'refused', 'not_configured')`
        ),
        check(
            'release_gate_runs_environment_check',
            sql`char_length(${table.environment}) BETWEEN 1 AND 128`
        ),
        check(
            'release_gate_runs_candidate_object_check',
            sql`jsonb_typeof(${table.candidate}) = 'object'`
        ),
        check(
            'release_gate_runs_checks_array_check',
            sql`jsonb_typeof(${table.checks}) = 'array'`
        ),
        check(
            'release_gate_runs_duration_check',
            sql`${table.durationMs} IS NULL OR ${table.durationMs} >= 0`
        ),
        check(
            'release_gate_runs_refusal_check',
            sql`${table.status} NOT IN ('failed', 'refused', 'not_configured') OR ${table.refusalCode} IS NOT NULL`
        ),
    ]
)

/**
 * Per service/environment traffic shadow policy. The candidate target is the
 * private-lane backend that receives mirrored requests; sampling is the mirror
 * weight (1-100) and the optional match filters narrow which requests are
 * mirrored. One policy per (organization, service, environment).
 */
export const trafficShadowPolicies = pgTable(
    'traffic_shadow_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        environment: text('environment').notNull(),
        enabled: boolean('enabled').default(false).notNull(),
        candidate: jsonb('candidate')
            .$type<ReleaseGateCandidateTarget>()
            .notNull(),
        samplePercent: integer('sample_percent').default(100).notNull(),
        headerMatches: jsonb('header_matches').$type<Record<string, string>>(),
        methods: jsonb('methods').$type<string[]>(),
        pathPrefix: text('path_prefix'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('traffic_shadow_policies_org_service_env_uidx').on(
            table.organizationId,
            table.serviceId,
            table.environment
        ),
        index('traffic_shadow_policies_org_service_idx').on(
            table.organizationId,
            table.serviceId
        ),
        check(
            'traffic_shadow_policies_environment_check',
            sql`char_length(${table.environment}) BETWEEN 1 AND 128`
        ),
        check(
            'traffic_shadow_policies_sample_percent_check',
            sql`${table.samplePercent} BETWEEN 1 AND 100`
        ),
        check(
            'traffic_shadow_policies_candidate_object_check',
            sql`jsonb_typeof(${table.candidate}) = 'object'`
        ),
        check(
            'traffic_shadow_policies_header_matches_object_check',
            sql`${table.headerMatches} IS NULL OR jsonb_typeof(${table.headerMatches}) = 'object'`
        ),
        check(
            'traffic_shadow_policies_methods_array_check',
            sql`${table.methods} IS NULL OR jsonb_typeof(${table.methods}) = 'array'`
        ),
        check(
            'traffic_shadow_policies_path_prefix_check',
            sql`${table.pathPrefix} IS NULL OR (char_length(${table.pathPrefix}) BETWEEN 1 AND 255 AND left(${table.pathPrefix}, 1) = '/')`
        ),
    ]
)

/**
 * Materialized shadow state: current mirroring descriptor plus the latest
 * observation result. Counts are nullable on purpose: null means "not
 * observed/unavailable", never a fabricated zero.
 */
export const trafficShadowStates = pgTable(
    'traffic_shadow_states',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        environment: text('environment').notNull(),
        policyId: uuid('policy_id').notNull(),
        enabled: boolean('enabled').default(false).notNull(),
        status: text('status')
            .$type<TrafficShadowStateStatus>()
            .default('disabled')
            .notNull(),
        descriptor: jsonb('descriptor').$type<TrafficShadowDescriptorRecord>(),
        refusalCode: text('refusal_code'),
        refusalReason: text('refusal_reason'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        mirroredRequests: integer('mirrored_requests'),
        totalRequests: integer('total_requests'),
        windowStartedAt: timestamp('window_started_at', {
            withTimezone: true,
        }),
        windowEndedAt: timestamp('window_ended_at', { withTimezone: true }),
        observedAt: timestamp('observed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('traffic_shadow_states_org_service_env_uidx').on(
            table.organizationId,
            table.serviceId,
            table.environment
        ),
        index('traffic_shadow_states_policy_idx').on(table.policyId),
        check(
            'traffic_shadow_states_status_check',
            sql`${table.status} IN ('disabled', 'configured', 'refused', 'unknown', 'observed')`
        ),
        check(
            'traffic_shadow_states_environment_check',
            sql`char_length(${table.environment}) BETWEEN 1 AND 128`
        ),
        check(
            'traffic_shadow_states_mirrored_requests_check',
            sql`${table.mirroredRequests} IS NULL OR ${table.mirroredRequests} >= 0`
        ),
        check(
            'traffic_shadow_states_total_requests_check',
            sql`${table.totalRequests} IS NULL OR ${table.totalRequests} >= 0`
        ),
        check(
            'traffic_shadow_states_counts_order_check',
            sql`${table.mirroredRequests} IS NULL OR ${table.totalRequests} IS NULL OR ${table.mirroredRequests} <= ${table.totalRequests}`
        ),
        check(
            'traffic_shadow_states_descriptor_check',
            sql`${table.status} <> 'configured' OR ${table.descriptor} IS NOT NULL`
        ),
        check(
            'traffic_shadow_states_refusal_check',
            sql`${table.status} NOT IN ('refused', 'unknown') OR ${table.refusalCode} IS NOT NULL`
        ),
    ]
)
