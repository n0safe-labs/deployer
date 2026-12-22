import { and, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    ReleaseGateCandidateTarget,
    ReleaseGateHttpMethod,
    TrafficShadowDescriptor,
    TrafficShadowPolicy,
    TrafficShadowState,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'
import { services } from '@deployer/schema/global/project/deployment'
import {
    trafficShadowPolicies,
    trafficShadowStates,
} from '@deployer/schema/global/runtime/release-gate'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    trafficShadowStorageFailed,
    type TrafficShadowStorageFailed,
} from './traffic-shadow.errors'

export type TrafficShadowServiceScope = {
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly servicePort: number | null
}

export type TrafficShadowPolicyUpsertRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly environment: string
    readonly enabled: boolean
    readonly candidate: ReleaseGateCandidateTarget
    readonly samplePercent: number
    readonly headerMatches: Record<string, string> | null
    readonly methods: ReleaseGateHttpMethod[] | null
    readonly pathPrefix: string | null
    readonly updatedBy: string | null
}

export type TrafficShadowStateUpsertRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly environment: string
    readonly policyId: string
    readonly enabled: boolean
    readonly status: TrafficShadowState['status']
    readonly descriptor: TrafficShadowDescriptor | null
    readonly refusalCode: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly mirroredRequests: number | null
    readonly totalRequests: number | null
    readonly windowStartedAt: Date | null
    readonly windowEndedAt: Date | null
    readonly observedAt: Date | null
}

export type TrafficShadowRepositoryShape = {
    readonly findServiceScope: (
        serviceId: string
    ) => Effect.Effect<
        TrafficShadowServiceScope | null,
        TrafficShadowStorageFailed
    >
    readonly findPolicy: (
        organizationId: string,
        serviceId: string,
        environment: string
    ) => Effect.Effect<TrafficShadowPolicy | null, TrafficShadowStorageFailed>
    readonly upsertPolicy: (
        input: TrafficShadowPolicyUpsertRecord
    ) => Effect.Effect<TrafficShadowPolicy, TrafficShadowStorageFailed>
    readonly findState: (
        organizationId: string,
        serviceId: string,
        environment: string
    ) => Effect.Effect<TrafficShadowState | null, TrafficShadowStorageFailed>
    readonly upsertState: (
        input: TrafficShadowStateUpsertRecord
    ) => Effect.Effect<TrafficShadowState, TrafficShadowStorageFailed>
}

function toPolicy(
    row: typeof trafficShadowPolicies.$inferSelect
): TrafficShadowPolicy {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        environment: row.environment,
        enabled: row.enabled,
        candidate: row.candidate,
        samplePercent: row.samplePercent,
        headerMatches: row.headerMatches ?? null,
        methods: (row.methods as ReleaseGateHttpMethod[] | null) ?? null,
        pathPrefix: row.pathPrefix,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toState(
    row: typeof trafficShadowStates.$inferSelect
): TrafficShadowState {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        environment: row.environment,
        policyId: row.policyId,
        enabled: row.enabled,
        status: row.status,
        descriptor: row.descriptor as TrafficShadowDescriptor | null,
        refusalCode: row.refusalCode,
        refusalReason: row.refusalReason,
        dependency: row.dependency,
        manualPath: row.manualPath,
        mirroredRequests: row.mirroredRequests,
        totalRequests: row.totalRequests,
        windowStartedAt: row.windowStartedAt?.toISOString() ?? null,
        windowEndedAt: row.windowEndedAt?.toISOString() ?? null,
        observedAt: row.observedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * Drizzle access for traffic shadow policies/states, keyed by the stored
 * service scope (organization/project derived from `services`, never caller ids).
 */
export class TrafficShadowRepository extends Context.Service<
    TrafficShadowRepository,
    TrafficShadowRepositoryShape
>()('runtime/TrafficShadowRepository') {
    static readonly live = class TrafficShadowRepositoryImpl implements TrafficShadowRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        findServiceScope(
            serviceId: string
        ): ReturnType<TrafficShadowRepositoryShape['findServiceScope']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .select({
                            organizationId: services.organizationId,
                            projectId: services.projectId,
                            serviceId: services.id,
                            servicePort: services.port,
                        })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    return rows[0] ?? null
                },
                catch: (cause) =>
                    trafficShadowStorageFailed(
                        `Failed to read the service scope: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }

        findPolicy(
            organizationId: string,
            serviceId: string,
            environment: string
        ): ReturnType<TrafficShadowRepositoryShape['findPolicy']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .select()
                        .from(trafficShadowPolicies)
                        .where(
                            and(
                                eq(
                                    trafficShadowPolicies.organizationId,
                                    organizationId
                                ),
                                eq(trafficShadowPolicies.serviceId, serviceId),
                                eq(
                                    trafficShadowPolicies.environment,
                                    environment
                                )
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toPolicy(row)
                },
                catch: (cause) =>
                    trafficShadowStorageFailed(
                        `Failed to read the traffic shadow policy: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }

        upsertPolicy(
            input: TrafficShadowPolicyUpsertRecord
        ): ReturnType<TrafficShadowRepositoryShape['upsertPolicy']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .insert(trafficShadowPolicies)
                        .values({
                            id: input.id,
                            organizationId: input.organizationId,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            environment: input.environment,
                            enabled: input.enabled,
                            candidate: input.candidate,
                            samplePercent: input.samplePercent,
                            headerMatches: input.headerMatches,
                            methods: input.methods,
                            pathPrefix: input.pathPrefix,
                            updatedBy: input.updatedBy,
                        })
                        .onConflictDoUpdate({
                            target: [
                                trafficShadowPolicies.organizationId,
                                trafficShadowPolicies.serviceId,
                                trafficShadowPolicies.environment,
                            ],
                            set: {
                                enabled: input.enabled,
                                candidate: input.candidate,
                                samplePercent: input.samplePercent,
                                headerMatches: input.headerMatches,
                                methods: input.methods,
                                pathPrefix: input.pathPrefix,
                                updatedBy: input.updatedBy,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'traffic_shadow_policies upsert returned no row'
                        )
                    }
                    return toPolicy(row)
                },
                catch: (cause) =>
                    trafficShadowStorageFailed(
                        `Failed to persist the traffic shadow policy: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }

        findState(
            organizationId: string,
            serviceId: string,
            environment: string
        ): ReturnType<TrafficShadowRepositoryShape['findState']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .select()
                        .from(trafficShadowStates)
                        .where(
                            and(
                                eq(
                                    trafficShadowStates.organizationId,
                                    organizationId
                                ),
                                eq(trafficShadowStates.serviceId, serviceId),
                                eq(trafficShadowStates.environment, environment)
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toState(row)
                },
                catch: (cause) =>
                    trafficShadowStorageFailed(
                        `Failed to read the traffic shadow state: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }

        upsertState(
            input: TrafficShadowStateUpsertRecord
        ): ReturnType<TrafficShadowRepositoryShape['upsertState']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .insert(trafficShadowStates)
                        .values({
                            id: input.id,
                            organizationId: input.organizationId,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            environment: input.environment,
                            policyId: input.policyId,
                            enabled: input.enabled,
                            status: input.status,
                            descriptor: input.descriptor,
                            refusalCode: input.refusalCode,
                            refusalReason: input.refusalReason,
                            dependency: input.dependency,
                            manualPath: input.manualPath,
                            mirroredRequests: input.mirroredRequests,
                            totalRequests: input.totalRequests,
                            windowStartedAt: input.windowStartedAt,
                            windowEndedAt: input.windowEndedAt,
                            observedAt: input.observedAt,
                        })
                        .onConflictDoUpdate({
                            target: [
                                trafficShadowStates.organizationId,
                                trafficShadowStates.serviceId,
                                trafficShadowStates.environment,
                            ],
                            set: {
                                policyId: input.policyId,
                                enabled: input.enabled,
                                status: input.status,
                                descriptor: input.descriptor,
                                refusalCode: input.refusalCode,
                                refusalReason: input.refusalReason,
                                dependency: input.dependency,
                                manualPath: input.manualPath,
                                mirroredRequests: input.mirroredRequests,
                                totalRequests: input.totalRequests,
                                windowStartedAt: input.windowStartedAt,
                                windowEndedAt: input.windowEndedAt,
                                observedAt: input.observedAt,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'traffic_shadow_states upsert returned no row'
                        )
                    }
                    return toState(row)
                },
                catch: (cause) =>
                    trafficShadowStorageFailed(
                        `Failed to persist the traffic shadow state: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }
    }
}
