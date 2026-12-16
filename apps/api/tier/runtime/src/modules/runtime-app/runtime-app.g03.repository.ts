import { Context, Effect } from 'effect'
import { and, asc, eq, gte, inArray, or, sql } from 'drizzle-orm'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { StorageBucketStatus } from '@deployer/schema/global/platform/storage-bucket'
import { storageBuckets } from '@deployer/schema/global/platform/storage-bucket'
import { services } from '@deployer/schema/global/project/deployment'
import { managedDatabases } from '@deployer/schema/global/runtime/managed-database'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditOutcome,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppStorageCredentialLeases,
    type RuntimeAppStorageCredentialLeaseStatus,
} from '@deployer/schema/global/runtime/runtime-app-storage-lease'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type {
    WorkloadManagedDatabaseRow,
    WorkloadStorageSource,
} from './runtime-app.g03.rules'

export type RuntimeAppBucketRow = {
    readonly id: string
    readonly projectId: string | null
    readonly name: string
    readonly bucketName: string
    readonly endpoint: string
    readonly region: string
    readonly prefix: string | null
    readonly forcePathStyle: boolean
    readonly status: StorageBucketStatus
}

export type RuntimeAppG03AuditEvent = {
    readonly claims: WorkloadAssertionClaims
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly outcome: RuntimeAppAuditOutcome
    readonly reason?: string | null
    readonly leaseId?: string | null
    readonly metadata?: Record<string, unknown> | null
    readonly createdAt?: Date
}

export type RuntimeAppG03LeaseRow = {
    readonly id: string
    readonly accessKeyId: string
    readonly status: RuntimeAppStorageCredentialLeaseStatus
    readonly expiresAt: Date
    readonly issuedAt: Date
}

export type RuntimeAppG03LeaseInsert = {
    readonly claims: WorkloadAssertionClaims
    readonly bucketId: string
    readonly bucketName: string
    readonly prefix: string | null
    readonly accessKeyId: string
    readonly status: RuntimeAppStorageCredentialLeaseStatus
    readonly issuedAt: Date
    readonly expiresAt: Date
}

export type RuntimeAppBucketLookupInput = {
    readonly projectId: string
    readonly bucketId?: string | null
    readonly bucketRef?: string | null
}

export type RuntimeAppG03RepositoryShape = {
    readonly workloadStorageSource: (
        claims: WorkloadAssertionClaims
    ) => Promise<WorkloadStorageSource | null>
    readonly findProjectBucket: (
        input: RuntimeAppBucketLookupInput
    ) => Promise<RuntimeAppBucketRow | null>
    readonly countAllowedPresigns: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>
    readonly recordAudit: (event: RuntimeAppG03AuditEvent) => Promise<void>
    readonly activeLeasesForWorkloadBucket: (
        claims: WorkloadAssertionClaims,
        bucketId: string
    ) => Promise<RuntimeAppG03LeaseRow[]>
    readonly markLeaseStatus: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly leaseId: string
        readonly status: Extract<
            RuntimeAppStorageCredentialLeaseStatus,
            'expired' | 'revoked' | 'failed'
        >
        readonly revokedAt?: Date | null
        readonly lastError?: string | null
    }) => Promise<void>
    readonly insertLease: (
        input: RuntimeAppG03LeaseInsert
    ) => Promise<{ readonly id: string }>
    readonly managedDatabasesForWorkload: (
        claims: WorkloadAssertionClaims
    ) => Promise<WorkloadManagedDatabaseRow[]>
}

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const BUCKET_COLUMNS = {
    id: storageBuckets.id,
    projectId: storageBuckets.projectId,
    name: storageBuckets.name,
    bucketName: storageBuckets.bucketName,
    endpoint: storageBuckets.endpoint,
    region: storageBuckets.region,
    prefix: storageBuckets.prefix,
    forcePathStyle: storageBuckets.forcePathStyle,
    status: storageBuckets.status,
} as const

const LEASE_COLUMNS = {
    id: runtimeAppStorageCredentialLeases.id,
    accessKeyId: runtimeAppStorageCredentialLeases.accessKeyId,
    status: runtimeAppStorageCredentialLeases.status,
    expiresAt: runtimeAppStorageCredentialLeases.expiresAt,
    issuedAt: runtimeAppStorageCredentialLeases.issuedAt,
} as const

/** Safe managed-database projection: the sealed password column is absent. */
const MANAGED_DATABASE_COLUMNS = {
    id: managedDatabases.id,
    projectId: managedDatabases.projectId,
    serviceId: managedDatabases.serviceId,
    name: managedDatabases.name,
    engine: managedDatabases.engine,
    port: managedDatabases.port,
    databaseName: managedDatabases.databaseName,
    username: managedDatabases.username,
    status: managedDatabases.status,
    publicPort: managedDatabases.publicPort,
    publicPortExpiresAt: managedDatabases.publicPortExpiresAt,
    metadata: managedDatabases.metadata,
    createdAt: managedDatabases.createdAt,
    updatedAt: managedDatabases.updatedAt,
} as const

/**
 * G03 repository: workload-scoped storage bindings, credential leases, audit
 * events and the safe managed-database read model. No secret column (bucket
 * sealed secret, database password) is ever selected.
 */
export class RuntimeAppG03Repository extends Context.Service<
    RuntimeAppG03Repository,
    RuntimeAppG03RepositoryShape
>()('runtime/RuntimeAppG03Repository') {
    static readonly live = class RuntimeAppG03RepositoryImpl implements RuntimeAppG03RepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async workloadStorageSource(
            claims: WorkloadAssertionClaims
        ): Promise<WorkloadStorageSource | null> {
            const deploymentRows = await this.databaseService.db
                .select({
                    id: deployments.id,
                    organizationId: deployments.organizationId,
                    serviceId: deployments.serviceId,
                    environment: deployments.environment,
                    environmentId: deployments.environmentId,
                    releaseManifest: deployments.releaseManifest,
                    metadata: deployments.metadata,
                    sourceConfig: deployments.sourceConfig,
                })
                .from(deployments)
                .where(
                    and(
                        eq(deployments.id, claims.deploymentId),
                        eq(deployments.organizationId, claims.organizationId)
                    )
                )
                .limit(1)
            const deployment = deploymentRows[0]
            if (deployment === undefined) return null
            const serviceRows = await this.databaseService.db
                .select({
                    id: services.id,
                    organizationId: services.organizationId,
                    projectId: services.projectId,
                    metadata: services.metadata,
                })
                .from(services)
                .where(eq(services.id, deployment.serviceId))
                .limit(1)
            const service = serviceRows[0]
            if (service === undefined) return null
            return {
                deployment: {
                    id: deployment.id,
                    organizationId: deployment.organizationId,
                    serviceId: deployment.serviceId,
                    environment: deployment.environment,
                    environmentId: deployment.environmentId,
                    releaseManifest: deployment.releaseManifest,
                    metadata: deployment.metadata,
                    sourceConfig: deployment.sourceConfig,
                },
                service: {
                    id: service.id,
                    organizationId: service.organizationId,
                    projectId: service.projectId,
                    metadata: service.metadata,
                },
            }
        }

        async findProjectBucket(
            input: RuntimeAppBucketLookupInput
        ): Promise<RuntimeAppBucketRow | null> {
            const db = this.databaseService.db
            const bucketId = input.bucketId?.trim() ?? ''
            if (bucketId !== '') {
                const rows = await db
                    .select(BUCKET_COLUMNS)
                    .from(storageBuckets)
                    .where(
                        and(
                            eq(storageBuckets.id, bucketId),
                            eq(storageBuckets.projectId, input.projectId)
                        )
                    )
                    .limit(1)
                return rows[0] ?? null
            }
            const reference = input.bucketRef?.trim() ?? ''
            if (reference === '') return null
            if (UUID_SHAPE.test(reference)) {
                const byId = await db
                    .select(BUCKET_COLUMNS)
                    .from(storageBuckets)
                    .where(
                        and(
                            eq(storageBuckets.id, reference),
                            eq(storageBuckets.projectId, input.projectId)
                        )
                    )
                    .limit(1)
                if (byId[0] !== undefined) return byId[0]
            }
            const byName = await db
                .select(BUCKET_COLUMNS)
                .from(storageBuckets)
                .where(
                    and(
                        eq(storageBuckets.projectId, input.projectId),
                        or(
                            eq(storageBuckets.name, reference),
                            eq(storageBuckets.bucketName, reference)
                        )
                    )
                )
                .limit(1)
            return byName[0] ?? null
        }

        async countAllowedPresigns(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.databaseService.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppAuditEvents)
                .where(
                    and(
                        eq(
                            runtimeAppAuditEvents.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppAuditEvents.serviceId, claims.serviceId),
                        eq(
                            runtimeAppAuditEvents.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppAuditEvents.workloadId, claims.sub),
                        inArray(runtimeAppAuditEvents.action, [
                            'storage.presign.get',
                            'storage.presign.put',
                        ]),
                        eq(runtimeAppAuditEvents.outcome, 'allowed'),
                        gte(runtimeAppAuditEvents.createdAt, since)
                    )
                )
            const count = rows[0]?.count
            return typeof count === 'number' ? count : Number(count ?? 0)
        }

        async recordAudit(event: RuntimeAppG03AuditEvent): Promise<void> {
            const claims = event.claims
            await this.databaseService.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action: event.action,
                resourceType: event.resourceType,
                resourceId: event.resourceId ?? null,
                outcome: event.outcome,
                reason: event.reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                leaseId: event.leaseId ?? null,
                metadata: event.metadata ?? null,
                createdAt: event.createdAt ?? new Date(),
            })
        }

        async activeLeasesForWorkloadBucket(
            claims: WorkloadAssertionClaims,
            bucketId: string
        ): Promise<RuntimeAppG03LeaseRow[]> {
            return this.databaseService.db
                .select(LEASE_COLUMNS)
                .from(runtimeAppStorageCredentialLeases)
                .where(
                    and(
                        eq(
                            runtimeAppStorageCredentialLeases.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppStorageCredentialLeases.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppStorageCredentialLeases.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeAppStorageCredentialLeases.bucketId,
                            bucketId
                        ),
                        eq(runtimeAppStorageCredentialLeases.status, 'active')
                    )
                )
                .orderBy(asc(runtimeAppStorageCredentialLeases.createdAt))
        }

        async markLeaseStatus(input: {
            readonly claims: WorkloadAssertionClaims
            readonly leaseId: string
            readonly status: Extract<
                RuntimeAppStorageCredentialLeaseStatus,
                'expired' | 'revoked' | 'failed'
            >
            readonly revokedAt?: Date | null
            readonly lastError?: string | null
        }): Promise<void> {
            const patch: Partial<
                typeof runtimeAppStorageCredentialLeases.$inferInsert
            > = {
                status: input.status,
            }
            if (input.revokedAt !== undefined) {
                patch.revokedAt = input.revokedAt
            }
            if (input.lastError !== undefined) {
                patch.lastError = input.lastError
            }
            await this.databaseService.db
                .update(runtimeAppStorageCredentialLeases)
                .set(patch)
                .where(
                    and(
                        eq(runtimeAppStorageCredentialLeases.id, input.leaseId),
                        eq(
                            runtimeAppStorageCredentialLeases.organizationId,
                            input.claims.organizationId
                        ),
                        eq(
                            runtimeAppStorageCredentialLeases.serviceId,
                            input.claims.serviceId
                        ),
                        eq(
                            runtimeAppStorageCredentialLeases.deploymentId,
                            input.claims.deploymentId
                        )
                    )
                )
        }

        async insertLease(
            input: RuntimeAppG03LeaseInsert
        ): Promise<{ readonly id: string }> {
            const claims = input.claims
            const rows = await this.databaseService.db
                .insert(runtimeAppStorageCredentialLeases)
                .values({
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    bucketId: input.bucketId,
                    bucketName: input.bucketName,
                    prefix: input.prefix,
                    accessKeyId: input.accessKeyId,
                    status: input.status,
                    issuedAt: input.issuedAt,
                    expiresAt: input.expiresAt,
                    revokedAt: null,
                    lastError: null,
                    createdAt: input.issuedAt,
                })
                .returning({
                    id: runtimeAppStorageCredentialLeases.id,
                })
            const row = rows[0]
            if (row === undefined) {
                throw new Error(
                    'The storage credential lease row was not created'
                )
            }
            return row
        }

        async managedDatabasesForWorkload(
            claims: WorkloadAssertionClaims
        ): Promise<WorkloadManagedDatabaseRow[]> {
            return this.databaseService.db
                .select(MANAGED_DATABASE_COLUMNS)
                .from(managedDatabases)
                .innerJoin(
                    services,
                    eq(services.id, managedDatabases.serviceId)
                )
                .innerJoin(
                    deployments,
                    and(
                        eq(deployments.serviceId, services.id),
                        eq(deployments.organizationId, services.organizationId)
                    )
                )
                .where(
                    and(
                        eq(managedDatabases.serviceId, claims.serviceId),
                        eq(services.id, claims.serviceId),
                        eq(services.projectId, claims.projectId),
                        eq(services.organizationId, claims.organizationId),
                        eq(managedDatabases.projectId, claims.projectId),
                        eq(managedDatabases.projectId, services.projectId),
                        eq(deployments.id, claims.deploymentId),
                        eq(deployments.organizationId, claims.organizationId),
                        eq(deployments.serviceId, claims.serviceId)
                    )
                )
                .orderBy(asc(managedDatabases.name), asc(managedDatabases.id))
        }
    }
}

/** Record an audit event without ever masking the primary outcome. */
export function recordRuntimeAppG03Audit(
    repository: Pick<RuntimeAppG03RepositoryShape, 'recordAudit'>,
    event: RuntimeAppG03AuditEvent
): Effect.Effect<void, never> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            await repository.recordAudit(event)
            signal.throwIfAborted()
        },
        catch: (cause) => cause,
    }).pipe(Effect.catch(() => Effect.void))
}
