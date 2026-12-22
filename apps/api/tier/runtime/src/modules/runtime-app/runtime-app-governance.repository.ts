import { and, asc, desc, eq, isNull, or, sql, type SQL } from 'drizzle-orm'
import { Context } from 'effect'

import {
    runtimeGovernanceQuotaLimitsSchema,
    type RuntimeGovernanceAuditCheckpoint,
    type RuntimeGovernanceAuditRetentionPolicy,
    type RuntimeGovernanceQuotaPolicy,
    type RuntimeGovernanceQuotaScopeKind,
} from '@deployer/runtime-contracts'
import { projects, services } from '@deployer/schema/global/project/deployment'
import { environments } from '@deployer/schema/global/project/environment'
import {
    runtimeAuditCheckpoints,
    runtimeAuditExports,
    runtimeAuditRetentionPolicies,
    runtimeQuotaPolicies,
    type RuntimeAuditCheckpointRow,
    type RuntimeAuditRetentionPolicyRow,
    type RuntimeQuotaPolicyRow,
} from '@deployer/schema/global/runtime/runtime-governance'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type RuntimeGovernanceQuotaPolicyListFilter = {
    readonly scopeKind?: RuntimeGovernanceQuotaScopeKind
    readonly projectId?: string
    readonly serviceId?: string
    readonly workloadId?: string
    readonly enabled?: boolean
}

export type RuntimeGovernanceNewQuotaPolicy = {
    readonly organizationId: string
    readonly scopeKind: RuntimeGovernanceQuotaScopeKind
    readonly scopeRef: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
    readonly workloadId: string | null
    readonly limits: RuntimeGovernanceQuotaPolicy['limits']
    readonly enabled: boolean
    readonly createdBy: string
    readonly updatedBy: string
}

export type RuntimeGovernanceQuotaPolicyPatch = {
    readonly limits?: RuntimeGovernanceQuotaPolicy['limits']
    readonly enabled?: boolean
    readonly updatedBy: string
}

export type RuntimeGovernanceQuotaPolicyCandidates = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
    readonly workloadId: string | null
}

export type RuntimeGovernanceRetentionPolicyValues = {
    readonly organizationId: string
    readonly nodeId: string | null
    readonly maxAgeMs: number | null
    readonly maxEvents: number | null
    readonly maxBytes: number | null
    readonly enabled: boolean
    readonly userId: string
}

export type RuntimeGovernanceRetentionPolicyUpdate =
    RuntimeGovernanceRetentionPolicyValues & {
        readonly id: string
        readonly expectedRevision: number
    }

export type RuntimeGovernanceCheckpointMirrorInput = {
    readonly organizationId: string
    readonly nodeId: string
    readonly checkpointId: number
    readonly headSeq: number
    readonly headHash: string
    readonly digest: string
    readonly actor?: string | null
    readonly createdAt: Date
    readonly mirroredAt: Date
}

export type RuntimeGovernanceExportInsertInput = {
    readonly organizationId: string
    readonly nodeId: string
    readonly actor: string
    readonly fromSeq: number | null
    readonly toSeq: number | null
    readonly eventCount: number
    readonly contentHash: string
    readonly metadata: Record<string, unknown>
    readonly createdAt: Date
}

export type RuntimeGovernanceExportRecord = {
    readonly id: string
    readonly createdAt: string
}

export type RuntimeAppGovernanceRepositoryShape = {
    readonly listQuotaPolicies: (
        organizationId: string,
        filter: RuntimeGovernanceQuotaPolicyListFilter
    ) => Promise<RuntimeGovernanceQuotaPolicy[]>
    readonly getQuotaPolicy: (
        organizationId: string,
        id: string
    ) => Promise<RuntimeGovernanceQuotaPolicy | null>
    readonly findActiveQuotaPolicyByScope: (
        organizationId: string,
        scopeKind: RuntimeGovernanceQuotaScopeKind,
        scopeRef: string
    ) => Promise<RuntimeGovernanceQuotaPolicy | null>
    readonly quotaPolicyCandidates: (
        input: RuntimeGovernanceQuotaPolicyCandidates
    ) => Promise<RuntimeGovernanceQuotaPolicy[]>
    readonly insertQuotaPolicy: (
        input: RuntimeGovernanceNewQuotaPolicy
    ) => Promise<RuntimeGovernanceQuotaPolicy>
    readonly updateQuotaPolicy: (
        organizationId: string,
        id: string,
        patch: RuntimeGovernanceQuotaPolicyPatch,
        expectedRevision: number
    ) => Promise<RuntimeGovernanceQuotaPolicy | null>
    readonly deleteQuotaPolicy: (
        organizationId: string,
        id: string,
        expectedRevision: number
    ) => Promise<boolean>
    readonly findProjectOrganization: (
        projectId: string
    ) => Promise<string | null>
    readonly findServiceOrganization: (
        serviceId: string
    ) => Promise<string | null>
    readonly findEnvironmentOrganization: (
        environmentId: string
    ) => Promise<string | null>
    readonly findWorkloadOrganization: (
        workloadId: string
    ) => Promise<string | null>
    readonly listAuditCheckpoints: (
        organizationId: string,
        nodeId?: string
    ) => Promise<RuntimeGovernanceAuditCheckpoint[]>
    readonly upsertAuditCheckpoint: (
        input: RuntimeGovernanceCheckpointMirrorInput
    ) => Promise<RuntimeGovernanceAuditCheckpoint>
    readonly insertAuditExport: (
        input: RuntimeGovernanceExportInsertInput
    ) => Promise<RuntimeGovernanceExportRecord>
    readonly getRetentionPolicy: (
        organizationId: string,
        nodeId: string | null
    ) => Promise<RuntimeGovernanceAuditRetentionPolicy | null>
    readonly findEffectiveRetentionPolicy: (
        organizationId: string,
        nodeId?: string
    ) => Promise<RuntimeGovernanceAuditRetentionPolicy | null>
    readonly insertRetentionPolicy: (
        input: RuntimeGovernanceRetentionPolicyValues
    ) => Promise<RuntimeGovernanceAuditRetentionPolicy>
    readonly updateRetentionPolicy: (
        input: RuntimeGovernanceRetentionPolicyUpdate
    ) => Promise<RuntimeGovernanceAuditRetentionPolicy | null>
}

const toQuotaPolicy = (
    row: RuntimeQuotaPolicyRow
): RuntimeGovernanceQuotaPolicy => ({
    id: row.id,
    organizationId: row.organizationId,
    scopeKind: row.scopeKind,
    scopeRef: row.scopeRef,
    projectId: row.projectId,
    environmentId: row.environmentId,
    serviceId: row.serviceId,
    workloadId: row.workloadId,
    limits: runtimeGovernanceQuotaLimitsSchema.parse(row.limits),
    enabled: row.enabled,
    revision: row.revision,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const toCheckpoint = (
    row: RuntimeAuditCheckpointRow
): RuntimeGovernanceAuditCheckpoint => ({
    checkpointId: row.checkpointId,
    headSeq: row.headSeq,
    headHash: row.headHash,
    digest: row.digest,
    createdAt: row.createdAt.toISOString(),
    mirroredAt: row.mirroredAt.toISOString(),
    actor: row.actor,
})

const toRetentionPolicy = (
    row: RuntimeAuditRetentionPolicyRow
): RuntimeGovernanceAuditRetentionPolicy => ({
    id: row.id,
    organizationId: row.organizationId,
    nodeId: row.nodeId,
    maxAgeMs: row.maxAgeMs ?? null,
    maxEvents: row.maxEvents,
    maxBytes: row.maxBytes ?? null,
    enabled: row.enabled,
    revision: row.revision,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

export class RuntimeAppGovernanceRepository extends Context.Service<
    RuntimeAppGovernanceRepository,
    RuntimeAppGovernanceRepositoryShape
>()('runtime/RuntimeAppGovernanceRepository') {
    static readonly live = class RuntimeAppGovernanceRepositoryImpl implements RuntimeAppGovernanceRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        async listQuotaPolicies(
            organizationId: string,
            filter: RuntimeGovernanceQuotaPolicyListFilter
        ): Promise<RuntimeGovernanceQuotaPolicy[]> {
            const clauses: SQL[] = [
                eq(runtimeQuotaPolicies.organizationId, organizationId),
            ]
            if (filter.scopeKind !== undefined)
                clauses.push(
                    eq(runtimeQuotaPolicies.scopeKind, filter.scopeKind)
                )
            if (filter.projectId !== undefined)
                clauses.push(
                    eq(runtimeQuotaPolicies.projectId, filter.projectId)
                )
            if (filter.serviceId !== undefined)
                clauses.push(
                    eq(runtimeQuotaPolicies.serviceId, filter.serviceId)
                )
            if (filter.workloadId !== undefined)
                clauses.push(
                    eq(runtimeQuotaPolicies.workloadId, filter.workloadId)
                )
            if (filter.enabled !== undefined)
                clauses.push(eq(runtimeQuotaPolicies.enabled, filter.enabled))
            const rows = await this.db
                .select()
                .from(runtimeQuotaPolicies)
                .where(and(...clauses))
                .orderBy(
                    asc(runtimeQuotaPolicies.scopeKind),
                    asc(runtimeQuotaPolicies.scopeRef),
                    asc(runtimeQuotaPolicies.id)
                )
            return rows.map(toQuotaPolicy)
        }

        async getQuotaPolicy(
            organizationId: string,
            id: string
        ): Promise<RuntimeGovernanceQuotaPolicy | null> {
            const [row] = await this.db
                .select()
                .from(runtimeQuotaPolicies)
                .where(
                    and(
                        eq(runtimeQuotaPolicies.id, id),
                        eq(runtimeQuotaPolicies.organizationId, organizationId)
                    )
                )
                .limit(1)
            return row === undefined ? null : toQuotaPolicy(row)
        }

        async findActiveQuotaPolicyByScope(
            organizationId: string,
            scopeKind: RuntimeGovernanceQuotaScopeKind,
            scopeRef: string
        ): Promise<RuntimeGovernanceQuotaPolicy | null> {
            const [row] = await this.db
                .select()
                .from(runtimeQuotaPolicies)
                .where(
                    and(
                        eq(runtimeQuotaPolicies.organizationId, organizationId),
                        eq(runtimeQuotaPolicies.scopeKind, scopeKind),
                        eq(runtimeQuotaPolicies.scopeRef, scopeRef),
                        eq(runtimeQuotaPolicies.enabled, true)
                    )
                )
                .limit(1)
            return row === undefined ? null : toQuotaPolicy(row)
        }

        async quotaPolicyCandidates(
            input: RuntimeGovernanceQuotaPolicyCandidates
        ): Promise<RuntimeGovernanceQuotaPolicy[]> {
            const scoped = (
                scopeKind:
                    | 'organization'
                    | 'project'
                    | 'environment'
                    | 'service'
                    | 'workload',
                condition: SQL
            ): SQL =>
                and(
                    eq(runtimeQuotaPolicies.scopeKind, scopeKind),
                    condition
                ) ?? sql`false`
            const conditions: SQL[] = [
                scoped(
                    'organization',
                    eq(runtimeQuotaPolicies.scopeRef, input.organizationId)
                ),
            ]
            if (input.projectId !== null)
                conditions.push(
                    scoped(
                        'project',
                        eq(runtimeQuotaPolicies.projectId, input.projectId)
                    )
                )
            if (input.environmentId !== null)
                conditions.push(
                    scoped(
                        'environment',
                        eq(
                            runtimeQuotaPolicies.environmentId,
                            input.environmentId
                        )
                    )
                )
            if (input.serviceId !== null)
                conditions.push(
                    scoped(
                        'service',
                        eq(runtimeQuotaPolicies.serviceId, input.serviceId)
                    )
                )
            if (input.workloadId !== null)
                conditions.push(
                    scoped(
                        'workload',
                        eq(runtimeQuotaPolicies.workloadId, input.workloadId)
                    )
                )
            const rows = await this.db
                .select()
                .from(runtimeQuotaPolicies)
                .where(
                    and(
                        eq(
                            runtimeQuotaPolicies.organizationId,
                            input.organizationId
                        ),
                        eq(runtimeQuotaPolicies.enabled, true),
                        or(...conditions) ?? sql`false`
                    )
                )
            return rows.map(toQuotaPolicy)
        }

        async insertQuotaPolicy(
            input: RuntimeGovernanceNewQuotaPolicy
        ): Promise<RuntimeGovernanceQuotaPolicy> {
            const [row] = await this.db
                .insert(runtimeQuotaPolicies)
                .values({
                    organizationId: input.organizationId,
                    scopeKind: input.scopeKind,
                    scopeRef: input.scopeRef,
                    projectId: input.projectId,
                    environmentId: input.environmentId,
                    serviceId: input.serviceId,
                    workloadId: input.workloadId,
                    limits: input.limits,
                    enabled: input.enabled,
                    createdBy: input.createdBy,
                    updatedBy: input.updatedBy,
                })
                .returning()
            if (row === undefined)
                throw new Error('runtime quota policy insert returned no row')
            return toQuotaPolicy(row)
        }

        async updateQuotaPolicy(
            organizationId: string,
            id: string,
            patch: RuntimeGovernanceQuotaPolicyPatch,
            expectedRevision: number
        ): Promise<RuntimeGovernanceQuotaPolicy | null> {
            const [row] = await this.db
                .update(runtimeQuotaPolicies)
                .set({
                    ...(patch.limits === undefined
                        ? {}
                        : { limits: patch.limits }),
                    ...(patch.enabled === undefined
                        ? {}
                        : { enabled: patch.enabled }),
                    updatedBy: patch.updatedBy,
                    revision: sql`${runtimeQuotaPolicies.revision} + 1`,
                    updatedAt: new Date(),
                })
                .where(
                    and(
                        eq(runtimeQuotaPolicies.id, id),
                        eq(runtimeQuotaPolicies.organizationId, organizationId),
                        eq(runtimeQuotaPolicies.revision, expectedRevision)
                    )
                )
                .returning()
            return row === undefined ? null : toQuotaPolicy(row)
        }

        async deleteQuotaPolicy(
            organizationId: string,
            id: string,
            expectedRevision: number
        ): Promise<boolean> {
            const rows = await this.db
                .delete(runtimeQuotaPolicies)
                .where(
                    and(
                        eq(runtimeQuotaPolicies.id, id),
                        eq(runtimeQuotaPolicies.organizationId, organizationId),
                        eq(runtimeQuotaPolicies.revision, expectedRevision)
                    )
                )
                .returning({ id: runtimeQuotaPolicies.id })
            return rows.length > 0
        }

        async findProjectOrganization(
            projectId: string
        ): Promise<string | null> {
            const [row] = await this.db
                .select({ organizationId: projects.organizationId })
                .from(projects)
                .where(eq(projects.id, projectId))
                .limit(1)
            return row?.organizationId ?? null
        }

        async findServiceOrganization(
            serviceId: string
        ): Promise<string | null> {
            const [row] = await this.db
                .select({ organizationId: services.organizationId })
                .from(services)
                .where(sql`${services.id}::text = ${serviceId}`)
                .limit(1)
            return row?.organizationId ?? null
        }

        async findEnvironmentOrganization(
            environmentId: string
        ): Promise<string | null> {
            const [row] = await this.db
                .select({ organizationId: environments.organizationId })
                .from(environments)
                .where(sql`${environments.id}::text = ${environmentId}`)
                .limit(1)
            return row?.organizationId ?? null
        }

        async findWorkloadOrganization(
            workloadId: string
        ): Promise<string | null> {
            const serviceId = workloadId.split(':')[0] ?? ''
            if (serviceId === '') return null
            return this.findServiceOrganization(serviceId)
        }

        async listAuditCheckpoints(
            organizationId: string,
            nodeId?: string
        ): Promise<RuntimeGovernanceAuditCheckpoint[]> {
            const clauses = [
                eq(runtimeAuditCheckpoints.organizationId, organizationId),
                ...(nodeId === undefined
                    ? []
                    : [eq(runtimeAuditCheckpoints.nodeId, nodeId)]),
            ]
            const rows = await this.db
                .select()
                .from(runtimeAuditCheckpoints)
                .where(and(...clauses))
                .orderBy(
                    asc(runtimeAuditCheckpoints.createdAt),
                    asc(runtimeAuditCheckpoints.checkpointId)
                )
            return rows.map(toCheckpoint)
        }

        async upsertAuditCheckpoint(
            input: RuntimeGovernanceCheckpointMirrorInput
        ): Promise<RuntimeGovernanceAuditCheckpoint> {
            const [row] = await this.db
                .insert(runtimeAuditCheckpoints)
                .values({
                    organizationId: input.organizationId,
                    nodeId: input.nodeId,
                    checkpointId: input.checkpointId,
                    headSeq: input.headSeq,
                    headHash: input.headHash,
                    digest: input.digest,
                    actor: input.actor ?? null,
                    createdAt: input.createdAt,
                    mirroredAt: input.mirroredAt,
                })
                .onConflictDoUpdate({
                    target: [
                        runtimeAuditCheckpoints.organizationId,
                        runtimeAuditCheckpoints.nodeId,
                        runtimeAuditCheckpoints.checkpointId,
                    ],
                    set: {
                        headSeq: sql`excluded.head_seq`,
                        headHash: sql`excluded.head_hash`,
                        digest: sql`excluded.digest`,
                        createdAt: sql`excluded.created_at`,
                        mirroredAt: sql`excluded.mirrored_at`,
                        ...(input.actor === undefined
                            ? {}
                            : { actor: sql`excluded.actor` }),
                    },
                })
                .returning()
            if (row === undefined)
                throw new Error(
                    'runtime audit checkpoint mirror returned no row'
                )
            return toCheckpoint(row)
        }

        async insertAuditExport(
            input: RuntimeGovernanceExportInsertInput
        ): Promise<RuntimeGovernanceExportRecord> {
            const [row] = await this.db
                .insert(runtimeAuditExports)
                .values({
                    organizationId: input.organizationId,
                    nodeId: input.nodeId,
                    actor: input.actor,
                    fromSeq: input.fromSeq,
                    toSeq: input.toSeq,
                    eventCount: input.eventCount,
                    contentHash: input.contentHash,
                    metadata: input.metadata,
                    createdAt: input.createdAt,
                })
                .returning({
                    id: runtimeAuditExports.id,
                    createdAt: runtimeAuditExports.createdAt,
                })
            if (row === undefined)
                throw new Error('runtime audit export insert returned no row')
            return { id: row.id, createdAt: row.createdAt.toISOString() }
        }

        async getRetentionPolicy(
            organizationId: string,
            nodeId: string | null
        ): Promise<RuntimeGovernanceAuditRetentionPolicy | null> {
            const [row] = await this.db
                .select()
                .from(runtimeAuditRetentionPolicies)
                .where(
                    and(
                        eq(
                            runtimeAuditRetentionPolicies.organizationId,
                            organizationId
                        ),
                        nodeId === null
                            ? isNull(runtimeAuditRetentionPolicies.nodeId)
                            : eq(runtimeAuditRetentionPolicies.nodeId, nodeId)
                    )
                )
                .orderBy(desc(runtimeAuditRetentionPolicies.updatedAt))
                .limit(1)
            return row === undefined ? null : toRetentionPolicy(row)
        }

        async findEffectiveRetentionPolicy(
            organizationId: string,
            nodeId?: string
        ): Promise<RuntimeGovernanceAuditRetentionPolicy | null> {
            const scope =
                nodeId === undefined
                    ? isNull(runtimeAuditRetentionPolicies.nodeId)
                    : or(
                          eq(runtimeAuditRetentionPolicies.nodeId, nodeId),
                          isNull(runtimeAuditRetentionPolicies.nodeId)
                      )
            const [row] = await this.db
                .select()
                .from(runtimeAuditRetentionPolicies)
                .where(
                    and(
                        eq(
                            runtimeAuditRetentionPolicies.organizationId,
                            organizationId
                        ),
                        eq(runtimeAuditRetentionPolicies.enabled, true),
                        scope
                    )
                )
                .orderBy(
                    asc(sql`${runtimeAuditRetentionPolicies.nodeId} IS NULL`),
                    desc(runtimeAuditRetentionPolicies.updatedAt)
                )
                .limit(1)
            return row === undefined ? null : toRetentionPolicy(row)
        }

        async insertRetentionPolicy(
            input: RuntimeGovernanceRetentionPolicyValues
        ): Promise<RuntimeGovernanceAuditRetentionPolicy> {
            const [row] = await this.db
                .insert(runtimeAuditRetentionPolicies)
                .values({
                    organizationId: input.organizationId,
                    nodeId: input.nodeId,
                    maxAgeMs: input.maxAgeMs,
                    maxEvents: input.maxEvents,
                    maxBytes: input.maxBytes,
                    enabled: input.enabled,
                    createdBy: input.userId,
                    updatedBy: input.userId,
                })
                .returning()
            if (row === undefined)
                throw new Error(
                    'runtime audit retention policy insert returned no row'
                )
            return toRetentionPolicy(row)
        }

        async updateRetentionPolicy(
            input: RuntimeGovernanceRetentionPolicyUpdate
        ): Promise<RuntimeGovernanceAuditRetentionPolicy | null> {
            const [row] = await this.db
                .update(runtimeAuditRetentionPolicies)
                .set({
                    maxAgeMs: input.maxAgeMs,
                    maxEvents: input.maxEvents,
                    maxBytes: input.maxBytes,
                    enabled: input.enabled,
                    updatedBy: input.userId,
                    revision: sql`${runtimeAuditRetentionPolicies.revision} + 1`,
                    updatedAt: new Date(),
                })
                .where(
                    and(
                        eq(runtimeAuditRetentionPolicies.id, input.id),
                        eq(
                            runtimeAuditRetentionPolicies.organizationId,
                            input.organizationId
                        ),
                        eq(
                            runtimeAuditRetentionPolicies.revision,
                            input.expectedRevision
                        )
                    )
                )
                .returning()
            return row === undefined ? null : toRetentionPolicy(row)
        }
    }
}
