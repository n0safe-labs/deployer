import { Context } from 'effect'
import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppSidecars,
    type RuntimeAppSidecarRow,
} from '@deployer/schema/global/runtime/runtime-app-h04-sidecars'
import { runtimeAppProcessHardeningPolicies } from '@deployer/schema/global/runtime/runtime-app-process-hardening'
import {
    runtimeAppProcessPolicies,
    runtimeAppProcesses,
} from '@deployer/schema/global/runtime/runtime-app-processes'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type {
    RuntimeAppG04AuditEvent,
    RuntimeAppProcessPolicy,
} from './runtime-app.g04.rules'
import {
    normalizeHardeningPolicy,
    type ProcessHardeningPolicy,
} from './runtime-app.process-hardening'
import { defaultProcessPolicyRecord } from './runtime-app.process-policy.repository'
import type {
    RuntimeAppSidecarPatch,
    RuntimeAppSidecarRecord,
} from './runtime-app.sidecars.rules'

export type RuntimeAppSidecarAuditEvent = RuntimeAppG04AuditEvent

export type RuntimeAppSidecarWorkloadPolicySnapshot = {
    readonly base: RuntimeAppProcessPolicy | null
    readonly hardening: ProcessHardeningPolicy | null
}

export type RuntimeAppSidecarParentProcessRef = {
    readonly id: string
    readonly name: string
    readonly status: string
    readonly containerId: string | null
    readonly nodeId: string
}

export type RuntimeAppSidecarsRepositoryShape = {
    readonly listSidecars: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppSidecarRecord[]>
    readonly findSidecar: (
        claims: WorkloadAssertionClaims,
        sidecarId: string
    ) => Promise<RuntimeAppSidecarRecord | null>
    readonly findSidecarByName: (
        claims: WorkloadAssertionClaims,
        name: string
    ) => Promise<RuntimeAppSidecarRecord | null>
    readonly countActiveSidecars: (
        claims: WorkloadAssertionClaims
    ) => Promise<number>
    readonly countCreatesSince: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>
    readonly insertSidecar: (
        row: RuntimeAppSidecarRecord
    ) => Promise<RuntimeAppSidecarRecord>
    readonly updateSidecar: (
        claims: WorkloadAssertionClaims,
        sidecarId: string,
        patch: RuntimeAppSidecarPatch
    ) => Promise<RuntimeAppSidecarRecord | null>
    readonly findParentProcess: (
        claims: WorkloadAssertionClaims,
        processId: string
    ) => Promise<RuntimeAppSidecarParentProcessRef | null>
    readonly getWorkloadPolicy: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppSidecarWorkloadPolicySnapshot>
    readonly listExpiredSidecars: (
        now: Date,
        limit?: number
    ) => Promise<RuntimeAppSidecarRecord[]>
    readonly recordAudit: (event: RuntimeAppSidecarAuditEvent) => Promise<void>
}

function mapSidecarRow(row: RuntimeAppSidecarRow): RuntimeAppSidecarRecord {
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
        parentProcessId: row.parentProcessId,
        name: row.name,
        image: row.image,
        imageDigest: row.imageDigest,
        command: Array.isArray(row.command) ? [...row.command] : [],
        spec: row.spec ?? {},
        ownershipLabels: row.ownershipLabels ?? {},
        status: row.status,
        containerId: row.containerId,
        exitCode: row.exitCode,
        restartCount: row.restartCount,
        pidsLimit: row.pidsLimit,
        memoryBytes: row.memoryBytes,
        nanoCpus: row.nanoCpus,
        diskBytes: row.diskBytes,
        expiresAt: row.expiresAt,
        stoppedAt: row.stoppedAt,
        removedAt: row.removedAt,
        lastError: row.lastError,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function scopeOf(claims: WorkloadAssertionClaims) {
    return [
        eq(runtimeAppSidecars.organizationId, claims.organizationId),
        eq(runtimeAppSidecars.serviceId, claims.serviceId),
        eq(runtimeAppSidecars.deploymentId, claims.deploymentId),
        eq(runtimeAppSidecars.workloadId, claims.sub),
    ]
}

function policyFromRow(row: {
    readonly maxChildren: number
    readonly createRateLimitPerMinute: number
    readonly killSwitch: boolean
    readonly execEnabled: boolean
    readonly execRequiresApproval: boolean
    readonly taskCommandAllowlist: unknown
    readonly maxCpuNano: number
    readonly maxMemoryBytes: number
}): RuntimeAppProcessPolicy {
    const defaults = defaultProcessPolicyRecord()
    return {
        maxChildren: row.maxChildren ?? defaults.maxChildren,
        createRateLimitPerMinute:
            row.createRateLimitPerMinute ?? defaults.createRateLimitPerMinute,
        killSwitch: row.killSwitch ?? defaults.killSwitch,
        execEnabled: row.execEnabled ?? defaults.execEnabled,
        execRequiresApproval:
            row.execRequiresApproval ?? defaults.execRequiresApproval,
        taskCommandAllowlist: Array.isArray(row.taskCommandAllowlist)
            ? row.taskCommandAllowlist.filter(
                  (item): item is string => typeof item === 'string'
              )
            : null,
        maxCpuNano: Number(row.maxCpuNano ?? defaults.maxCpuNano),
        maxMemoryBytes: Number(row.maxMemoryBytes ?? defaults.maxMemoryBytes),
    }
}

export type RuntimeAppSidecarsRepositoryRequirements =
    GlobalDatabaseServiceShape

/** Live Drizzle repository for dynamic sidecars and sidecar policy reads. */
export class RuntimeAppSidecarsRepository extends Context.Service<
    RuntimeAppSidecarsRepository,
    RuntimeAppSidecarsRepositoryShape
>()('runtime/RuntimeAppSidecarsRepository') {
    static readonly live = class RuntimeAppSidecarsRepositoryImpl implements RuntimeAppSidecarsRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        async listSidecars(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppSidecarRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppSidecars)
                .where(and(...scopeOf(claims)))
                .orderBy(
                    desc(runtimeAppSidecars.createdAt),
                    desc(runtimeAppSidecars.id)
                )
            return rows.map(mapSidecarRow)
        }

        async findSidecar(
            claims: WorkloadAssertionClaims,
            sidecarId: string
        ): Promise<RuntimeAppSidecarRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppSidecars)
                .where(
                    and(
                        eq(runtimeAppSidecars.id, sidecarId),
                        ...scopeOf(claims)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapSidecarRow(rows[0])
        }

        async findSidecarByName(
            claims: WorkloadAssertionClaims,
            name: string
        ): Promise<RuntimeAppSidecarRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppSidecars)
                .where(
                    and(...scopeOf(claims), eq(runtimeAppSidecars.name, name))
                )
                .limit(1)
            return rows[0] === undefined ? null : mapSidecarRow(rows[0])
        }

        async countActiveSidecars(
            claims: WorkloadAssertionClaims
        ): Promise<number> {
            const rows = await this.db
                .select({ id: runtimeAppSidecars.id })
                .from(runtimeAppSidecars)
                .where(
                    and(
                        ...scopeOf(claims),
                        inArray(runtimeAppSidecars.status, [
                            'starting',
                            'running',
                        ])
                    )
                )
            return rows.length
        }

        async countCreatesSince(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.db
                .select({ id: runtimeAppSidecars.id })
                .from(runtimeAppSidecars)
                .where(
                    and(
                        ...scopeOf(claims),
                        gte(runtimeAppSidecars.createdAt, since)
                    )
                )
            return rows.length
        }

        async insertSidecar(
            row: RuntimeAppSidecarRecord
        ): Promise<RuntimeAppSidecarRecord> {
            const rows = await this.db
                .insert(runtimeAppSidecars)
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
                    parentProcessId: row.parentProcessId,
                    name: row.name,
                    image: row.image,
                    imageDigest: row.imageDigest,
                    command: row.command,
                    spec: row.spec,
                    ownershipLabels: row.ownershipLabels,
                    status: row.status,
                    containerId: row.containerId,
                    exitCode: row.exitCode,
                    restartCount: row.restartCount,
                    pidsLimit: row.pidsLimit,
                    memoryBytes: row.memoryBytes,
                    nanoCpus: row.nanoCpus,
                    diskBytes: row.diskBytes,
                    expiresAt: row.expiresAt,
                    stoppedAt: row.stoppedAt,
                    removedAt: row.removedAt,
                    lastError: row.lastError,
                    createdBy: row.createdBy,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            return mapSidecarRow(rows[0]!)
        }

        async updateSidecar(
            claims: WorkloadAssertionClaims,
            sidecarId: string,
            patch: RuntimeAppSidecarPatch
        ): Promise<RuntimeAppSidecarRecord | null> {
            const { updatedAt: patchUpdatedAt, ...rest } = patch
            const clean = Object.fromEntries(
                Object.entries(rest).filter(([, value]) => value !== undefined)
            )
            const rows = await this.db
                .update(runtimeAppSidecars)
                .set({
                    ...clean,
                    updatedAt: patchUpdatedAt ?? new Date(),
                })
                .where(
                    and(
                        eq(runtimeAppSidecars.id, sidecarId),
                        ...scopeOf(claims)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapSidecarRow(rows[0])
        }

        async findParentProcess(
            claims: WorkloadAssertionClaims,
            processId: string
        ): Promise<RuntimeAppSidecarParentProcessRef | null> {
            const rows = await this.db
                .select({
                    id: runtimeAppProcesses.id,
                    name: runtimeAppProcesses.name,
                    status: runtimeAppProcesses.status,
                    containerId: runtimeAppProcesses.containerId,
                    nodeId: runtimeAppProcesses.nodeId,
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

        async getWorkloadPolicy(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppSidecarWorkloadPolicySnapshot> {
            const baseRows = await this.db
                .select()
                .from(runtimeAppProcessPolicies)
                .where(
                    and(
                        eq(
                            runtimeAppProcessPolicies.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppProcessPolicies.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppProcessPolicies.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppProcessPolicies.workloadId, claims.sub)
                    )
                )
                .limit(1)
            const hardeningRows = await this.db
                .select()
                .from(runtimeAppProcessHardeningPolicies)
                .where(
                    and(
                        eq(
                            runtimeAppProcessHardeningPolicies.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppProcessHardeningPolicies.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppProcessHardeningPolicies.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeAppProcessHardeningPolicies.workloadId,
                            claims.sub
                        )
                    )
                )
                .limit(1)
            const hardeningRow = hardeningRows[0]
            return {
                base:
                    baseRows[0] === undefined
                        ? null
                        : policyFromRow(baseRows[0]),
                hardening:
                    hardeningRow === undefined
                        ? null
                        : normalizeHardeningPolicy({
                              runAsUid: hardeningRow.runAsUid,
                              runAsGid: hardeningRow.runAsGid,
                              privileged: hardeningRow.privileged,
                              capabilitiesDrop: hardeningRow.capabilitiesDrop,
                              capabilitiesAdd: hardeningRow.capabilitiesAdd,
                              readonlyRootfs: hardeningRow.readonlyRootfs,
                              noNewPrivileges: hardeningRow.noNewPrivileges,
                              seccompProfile: hardeningRow.seccompProfile,
                          }),
            }
        }

        async listExpiredSidecars(
            now: Date,
            limit = 100
        ): Promise<RuntimeAppSidecarRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppSidecars)
                .where(
                    and(
                        inArray(runtimeAppSidecars.status, [
                            'starting',
                            'running',
                        ]),
                        lte(runtimeAppSidecars.expiresAt, now)
                    )
                )
                .orderBy(
                    asc(runtimeAppSidecars.expiresAt),
                    asc(runtimeAppSidecars.id)
                )
                .limit(limit)
            return rows.map(mapSidecarRow)
        }

        async recordAudit(event: RuntimeAppSidecarAuditEvent): Promise<void> {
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
