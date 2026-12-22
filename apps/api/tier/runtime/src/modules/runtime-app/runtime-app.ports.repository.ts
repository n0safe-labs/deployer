import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppPortPublications,
    type RuntimeAppPortPublicationRow,
} from '@deployer/schema/global/runtime/runtime-app-h04-sidecars'
import { runtimeAppSidecars } from '@deployer/schema/global/runtime/runtime-app-h04-sidecars'
import { runtimePortLeases } from '@deployer/schema/global/runtime/runtime-app-port-leases'
import { runtimeAppProcesses } from '@deployer/schema/global/runtime/runtime-app-processes'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    activePublicationStatuses,
    type RuntimeAppPublicPortProtocol,
    type RuntimePortPublicationPatch,
    type RuntimePortPublicationRecord,
} from './runtime-app.ports.rules'

import type { RuntimeAppG04AuditEvent } from './runtime-app.g04.rules'

export type RuntimePortPublicationAuditEvent = RuntimeAppG04AuditEvent

export type RuntimeAppPortsRepositoryShape = {
    readonly listPublications: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimePortPublicationRecord[]>
    readonly findPublication: (
        claims: WorkloadAssertionClaims,
        publicationId: string
    ) => Promise<RuntimePortPublicationRecord | null>
    readonly findPublicationByIdempotency: (
        claims: WorkloadAssertionClaims,
        idempotencyKey: string
    ) => Promise<RuntimePortPublicationRecord | null>
    readonly insertPublication: (
        row: RuntimePortPublicationRecord
    ) => Promise<RuntimePortPublicationRecord>
    readonly updatePublication: (
        claims: WorkloadAssertionClaims,
        publicationId: string,
        patch: RuntimePortPublicationPatch
    ) => Promise<RuntimePortPublicationRecord | null>
    readonly countActivePublications: (
        claims: WorkloadAssertionClaims
    ) => Promise<number>
    readonly countPublicationsSince: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>
    readonly findUsedPorts: (input: {
        readonly nodeId: string
        readonly protocol: RuntimeAppPublicPortProtocol
        readonly rangeStart: number
        readonly rangeEnd: number
    }) => Promise<number[]>
    readonly listExpiredPublications: (
        now: Date,
        limit?: number
    ) => Promise<RuntimePortPublicationRecord[]>
    readonly findOwnedSidecarRef: (
        claims: WorkloadAssertionClaims,
        sidecarId: string
    ) => Promise<{ readonly id: string; readonly status: string } | null>
    readonly findOwnedProcessRef: (
        claims: WorkloadAssertionClaims,
        processId: string
    ) => Promise<{ readonly id: string; readonly status: string } | null>
    readonly recordAudit: (
        event: RuntimePortPublicationAuditEvent
    ) => Promise<void>
}

function mapPublicationRow(
    row: RuntimeAppPortPublicationRow
): RuntimePortPublicationRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        portLeaseId: row.portLeaseId,
        processId: row.processId,
        sidecarId: row.sidecarId,
        targetPort: row.targetPort,
        protocol: row.protocol,
        publicHost: row.publicHost,
        publicPort: row.publicPort,
        publicUrl: row.publicUrl,
        status: row.status,
        ingressProvider: row.ingressProvider,
        ingressRouteId: row.ingressRouteId,
        ingressRouteName: row.ingressRouteName,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        manualPath: row.manualPath,
        routeRevokedAt: row.routeRevokedAt,
        revokeRefusalCode: row.revokeRefusalCode,
        revokeDependency: row.revokeDependency,
        revokeManualPath: row.revokeManualPath,
        expiresAt: row.expiresAt,
        releasedAt: row.releasedAt,
        idempotencyKey: row.idempotencyKey,
        requestFingerprint: row.requestFingerprint,
        metadata: row.metadata,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function scopeOf(claims: WorkloadAssertionClaims) {
    return [
        eq(runtimeAppPortPublications.organizationId, claims.organizationId),
        eq(runtimeAppPortPublications.serviceId, claims.serviceId),
        eq(runtimeAppPortPublications.deploymentId, claims.deploymentId),
        eq(runtimeAppPortPublications.workloadId, claims.sub),
    ]
}

export type RuntimeAppPortsRepositoryRequirements = GlobalDatabaseServiceShape

/** Live Drizzle repository for public child port publications. */
export class RuntimeAppPortsRepository extends Context.Service<
    RuntimeAppPortsRepository,
    RuntimeAppPortsRepositoryShape
>()('runtime/RuntimeAppPortsRepository') {
    static readonly live = class RuntimeAppPortsRepositoryImpl implements RuntimeAppPortsRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        async listPublications(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimePortPublicationRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppPortPublications)
                .where(and(...scopeOf(claims)))
                .orderBy(
                    desc(runtimeAppPortPublications.createdAt),
                    desc(runtimeAppPortPublications.id)
                )
            return rows.map(mapPublicationRow)
        }

        async findPublication(
            claims: WorkloadAssertionClaims,
            publicationId: string
        ): Promise<RuntimePortPublicationRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppPortPublications)
                .where(
                    and(
                        eq(runtimeAppPortPublications.id, publicationId),
                        ...scopeOf(claims)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapPublicationRow(rows[0])
        }

        async findPublicationByIdempotency(
            claims: WorkloadAssertionClaims,
            idempotencyKey: string
        ): Promise<RuntimePortPublicationRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppPortPublications)
                .where(
                    and(
                        ...scopeOf(claims),
                        eq(
                            runtimeAppPortPublications.idempotencyKey,
                            idempotencyKey
                        )
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapPublicationRow(rows[0])
        }

        async insertPublication(
            row: RuntimePortPublicationRecord
        ): Promise<RuntimePortPublicationRecord> {
            const rows = await this.db
                .insert(runtimeAppPortPublications)
                .values({
                    id: row.id,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    nodeId: row.nodeId,
                    portLeaseId: row.portLeaseId,
                    processId: row.processId,
                    sidecarId: row.sidecarId,
                    targetPort: row.targetPort,
                    protocol: row.protocol,
                    publicHost: row.publicHost,
                    publicPort: row.publicPort,
                    publicUrl: row.publicUrl,
                    status: row.status,
                    ingressProvider: row.ingressProvider,
                    ingressRouteId: row.ingressRouteId,
                    ingressRouteName: row.ingressRouteName,
                    refusalCode: row.refusalCode,
                    dependency: row.dependency,
                    manualPath: row.manualPath,
                    routeRevokedAt: row.routeRevokedAt,
                    revokeRefusalCode: row.revokeRefusalCode,
                    revokeDependency: row.revokeDependency,
                    revokeManualPath: row.revokeManualPath,
                    expiresAt: row.expiresAt,
                    releasedAt: row.releasedAt,
                    idempotencyKey: row.idempotencyKey,
                    requestFingerprint: row.requestFingerprint,
                    metadata: row.metadata,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            const inserted = rows[0]
            if (inserted === undefined) {
                throw new Error('Port publication insert returned no row')
            }
            return mapPublicationRow(inserted)
        }

        async updatePublication(
            claims: WorkloadAssertionClaims,
            publicationId: string,
            patch: RuntimePortPublicationPatch
        ): Promise<RuntimePortPublicationRecord | null> {
            const { updatedAt: patchUpdatedAt, ...rest } = patch
            const clean = Object.fromEntries(Object.entries(rest))
            const rows = await this.db
                .update(runtimeAppPortPublications)
                .set({
                    ...clean,
                    updatedAt: patchUpdatedAt ?? new Date(),
                })
                .where(
                    and(
                        eq(runtimeAppPortPublications.id, publicationId),
                        ...scopeOf(claims)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapPublicationRow(rows[0])
        }

        async countActivePublications(
            claims: WorkloadAssertionClaims
        ): Promise<number> {
            const rows = await this.db
                .select({ id: runtimeAppPortPublications.id })
                .from(runtimeAppPortPublications)
                .where(
                    and(
                        ...scopeOf(claims),
                        inArray(runtimeAppPortPublications.status, [
                            ...activePublicationStatuses(),
                        ])
                    )
                )
            return rows.length
        }

        async countPublicationsSince(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.db
                .select({ id: runtimeAppPortPublications.id })
                .from(runtimeAppPortPublications)
                .where(
                    and(
                        ...scopeOf(claims),
                        gte(runtimeAppPortPublications.createdAt, since)
                    )
                )
            return rows.length
        }

        async findUsedPorts(input: {
            readonly nodeId: string
            readonly protocol: RuntimeAppPublicPortProtocol
            readonly rangeStart: number
            readonly rangeEnd: number
        }): Promise<number[]> {
            const leaseRows = await this.db
                .select({ port: runtimePortLeases.port })
                .from(runtimePortLeases)
                .where(
                    and(
                        eq(runtimePortLeases.nodeId, input.nodeId),
                        eq(runtimePortLeases.protocol, input.protocol),
                        eq(runtimePortLeases.status, 'active'),
                        gte(runtimePortLeases.port, input.rangeStart),
                        lte(runtimePortLeases.port, input.rangeEnd)
                    )
                )
            const publicationRows = await this.db
                .select({ port: runtimeAppPortPublications.publicPort })
                .from(runtimeAppPortPublications)
                .where(
                    and(
                        eq(runtimeAppPortPublications.nodeId, input.nodeId),
                        eq(runtimeAppPortPublications.protocol, input.protocol),
                        inArray(runtimeAppPortPublications.status, [
                            ...activePublicationStatuses(),
                        ]),
                        gte(
                            runtimeAppPortPublications.publicPort,
                            input.rangeStart
                        ),
                        lte(
                            runtimeAppPortPublications.publicPort,
                            input.rangeEnd
                        )
                    )
                )
            const used = new Set<number>()
            for (const row of leaseRows) used.add(row.port)
            for (const row of publicationRows) used.add(row.port)
            return [...used].sort((a, b) => a - b)
        }

        async listExpiredPublications(
            now: Date,
            limit = 100
        ): Promise<RuntimePortPublicationRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppPortPublications)
                .where(
                    and(
                        inArray(runtimeAppPortPublications.status, [
                            ...activePublicationStatuses(),
                        ]),
                        lte(runtimeAppPortPublications.expiresAt, now)
                    )
                )
                .orderBy(
                    asc(runtimeAppPortPublications.expiresAt),
                    asc(runtimeAppPortPublications.id)
                )
                .limit(limit)
            return rows.map(mapPublicationRow)
        }

        async findOwnedSidecarRef(
            claims: WorkloadAssertionClaims,
            sidecarId: string
        ): Promise<{ readonly id: string; readonly status: string } | null> {
            const rows = await this.db
                .select({
                    id: runtimeAppSidecars.id,
                    status: runtimeAppSidecars.status,
                })
                .from(runtimeAppSidecars)
                .where(
                    and(
                        eq(runtimeAppSidecars.id, sidecarId),
                        eq(
                            runtimeAppSidecars.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppSidecars.serviceId, claims.serviceId),
                        eq(
                            runtimeAppSidecars.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppSidecars.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async findOwnedProcessRef(
            claims: WorkloadAssertionClaims,
            processId: string
        ): Promise<{ readonly id: string; readonly status: string } | null> {
            const rows = await this.db
                .select({
                    id: runtimeAppProcesses.id,
                    status: runtimeAppProcesses.status,
                })
                .from(runtimeAppProcesses)
                .where(
                    and(
                        eq(runtimeAppProcesses.id, processId),
                        eq(
                            runtimeAppProcesses.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppProcesses.serviceId, claims.serviceId),
                        eq(
                            runtimeAppProcesses.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppProcesses.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async recordAudit(
            event: RuntimePortPublicationAuditEvent
        ): Promise<void> {
            const claims = event.claims
            await this.db.insert(runtimeAppAuditEvents).values({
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
                leaseId: null,
                metadata: event.metadata ?? null,
                createdAt: event.createdAt ?? new Date(),
            })
        }
    }
}
