import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    featureFlags,
    type FeatureFlagCandidate,
    type FeatureFlagRow,
} from '@deployer/schema/global/platform/feature-flag'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

/**
 * Read-only feature-flag store for workload evaluation.
 *
 * ── READ ONLY BY CONSTRUCTION ────────────────────────────────────────────────
 * The runtime owns feature-flag writes and the audit trail. A workload only asks
 * what a flag evaluates to in its own project/service/environment, so this store
 * exposes SELECTs only and never writes `feature_flags` or `feature_flag_events`.
 *
 * ── WHY QUERIES TAKE THE ORGANIZATION EXPLICITLY ────────────────────────────
 * There is no browser request tenant here: the organization is resolved from the
 * project id in the signed workload token, and every flag query is then scoped to
 * that organization. A candidate from another tenant can never be returned.
 */

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const toCandidate = (row: FeatureFlagRow): FeatureFlagCandidate => ({
    id: row.id,
    key: row.key,
    kind: row.kind,
    value: row.value,
    enabled: row.enabled,
    scopeKind: row.scopeKind,
    scopeRef: row.scopeRef,
    projectId: row.projectId,
    environmentId: row.environmentId,
    serviceId: row.serviceId,
    priority: row.priority,
    rolloutPercentage: row.rolloutPercentage,
    updatedAt: row.updatedAt.toISOString(),
})

export type WorkloadFeatureFlagStoreShape = {
    /** The organization that owns `projectId`; null when the project does not exist. */
    readonly findProjectOrganization: (
        projectId: string
    ) => Effect.Effect<string | null, StorageFailure, DatabasePort>
    /** Does the service exist and belong to this project? */
    readonly serviceBelongsToProject: (
        projectId: string,
        serviceId: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    /** Resolve an environment in the project by name or id; null when it does not exist. */
    readonly findEnvironmentId: (
        projectId: string,
        environment: string
    ) => Effect.Effect<string | null, StorageFailure, DatabasePort>
    /** Distinct flag keys for the organization, sorted ascending. */
    readonly listFlagKeys: (
        organizationId: string
    ) => Effect.Effect<string[], StorageFailure, DatabasePort>
    /**
     * Flag candidates for one organization, optionally narrowed to `keys`.
     * Disabled rows are included: the evaluator treats a disabled winner as a
     * kill switch and must see it instead of falling through to a lower scope.
     */
    readonly findFlagCandidates: (
        organizationId: string,
        keys?: readonly string[]
    ) => Effect.Effect<FeatureFlagCandidate[], StorageFailure, DatabasePort>
}

export class WorkloadFeatureFlagStore extends Context.Service<
    WorkloadFeatureFlagStore,
    WorkloadFeatureFlagStoreShape
>()('runtime/WorkloadFeatureFlagStore') {
    static readonly live = class WorkloadFeatureFlagStoreImpl implements WorkloadFeatureFlagStoreShape {
        constructor(private readonly peer?: PeerReads) {}

        findProjectOrganization(
            projectId: string
        ): ReturnType<
            WorkloadFeatureFlagStoreShape['findProjectOrganization']
        > {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { projects } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.projectRefs({ ids: [projectId] })
                )
                return projects[0]?.organizationId ?? null
            })
        }

        serviceBelongsToProject(
            projectId: string,
            serviceId: string
        ): ReturnType<
            WorkloadFeatureFlagStoreShape['serviceBelongsToProject']
        > {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.serviceRefs({ ids: [serviceId] })
                )
                return services.some(
                    (service) =>
                        service.id === serviceId &&
                        service.projectId === projectId
                )
            })
        }

        findEnvironmentId(
            projectId: string,
            environment: string
        ): ReturnType<WorkloadFeatureFlagStoreShape['findEnvironmentId']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { environments } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.environmentRefs({ projectId })
                )
                const byId = UUID_PATTERN.test(environment)
                const match = environments.find(
                    (row) =>
                        row.projectId === projectId &&
                        (byId
                            ? row.name === environment ||
                              row.id === environment
                            : row.name === environment)
                )
                return match?.id ?? null
            })
        }

        listFlagKeys(
            organizationId: string
        ): ReturnType<WorkloadFeatureFlagStoreShape['listFlagKeys']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .selectDistinct({ key: featureFlags.key })
                            .from(featureFlags)
                            .where(
                                eq(featureFlags.organizationId, organizationId)
                            )
                            .orderBy(asc(featureFlags.key))
                        return rows.map((row) => row.key)
                    })
                )
            })
        }

        findFlagCandidates(
            organizationId: string,
            keys?: readonly string[]
        ): ReturnType<WorkloadFeatureFlagStoreShape['findFlagCandidates']> {
            if (keys?.length === 0) {
                return Effect.succeed([])
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const conditions = [
                            eq(featureFlags.organizationId, organizationId),
                            ...(keys === undefined
                                ? []
                                : [inArray(featureFlags.key, [...keys])]),
                        ]
                        const rows = yield* db
                            .select()
                            .from(featureFlags)
                            .where(and(...conditions))
                            .orderBy(
                                asc(featureFlags.key),
                                asc(featureFlags.scopeKind),
                                desc(featureFlags.priority),
                                asc(featureFlags.id)
                            )
                        return rows.map(toCandidate)
                    })
                )
            })
        }
    }
}
