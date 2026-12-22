import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { Context } from 'effect'

import type {
    RuntimeDatabaseCredentialLeaseStatus,
    RuntimeDatabaseEngine,
    RuntimeDatabaseStatus,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { services } from '@deployer/schema/global/project/deployment'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { managedDatabases } from '@deployer/schema/global/runtime/managed-database'
import {
    runtimeAppDatabaseCredentialLeases,
    type RuntimeAppDatabaseCredentialLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-database-credential-leases'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type { RuntimeDatabaseCredentialLease } from '@deployer/runtime-app-contracts'

import { databaseHostForRow } from './runtime-app.g03.rules'

export type RuntimeDatabaseCredentialLeaseRecord =
    RuntimeAppDatabaseCredentialLeaseRow

export class RuntimeDatabaseCredentialLeaseIdempotencyConflictError extends Error {
    constructor() {
        super(
            'Idempotency key was already used with a different database credential lease request'
        )
        this.name = 'RuntimeDatabaseCredentialLeaseIdempotencyConflictError'
    }
}

function isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const record = error as {
        readonly code?: unknown
        readonly cause?: unknown
        readonly message?: unknown
    }
    if (record.code === '23505') return true
    if (record.cause !== undefined) return isUniqueViolation(record.cause)
    return (
        typeof record.message === 'string' &&
        /duplicate key|unique constraint/i.test(record.message)
    )
}

export type RuntimeDatabaseCredentialSource = {
    readonly engine: RuntimeDatabaseEngine
    readonly databaseName: string
    readonly username: string
    readonly password: string
    readonly host: string
    readonly port: number
    readonly status: RuntimeDatabaseStatus
}

export type RuntimeDatabaseCredentialRepositoryShape = {
    readonly activeLeaseCount: (
        claims: WorkloadAssertionClaims,
        managedDatabaseId: string,
        now: Date
    ) => Promise<number>
    readonly nextGeneration: (
        claims: WorkloadAssertionClaims,
        managedDatabaseId: string
    ) => Promise<number>
    readonly issueLease: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly managedDatabaseId: string
        readonly databaseName: string
        readonly engine: RuntimeDatabaseEngine
        readonly username: string
        readonly role: string | null
        readonly generation: number
        readonly secretRef: string
        readonly ttlSeconds: number
        readonly overlapSeconds: number
        readonly envelope: string
        readonly now: Date
        readonly idempotencyKey?: string | null
        readonly requestHash?: string | null
    }) => Promise<RuntimeDatabaseCredentialLeaseRecord>
    readonly findLease: (
        claims: WorkloadAssertionClaims,
        leaseId: string
    ) => Promise<RuntimeDatabaseCredentialLeaseRecord | null>
    readonly findLeaseByIdempotencyKey: (
        claims: WorkloadAssertionClaims,
        idempotencyKey: string
    ) => Promise<RuntimeDatabaseCredentialLeaseRecord | null>
    readonly redeemLeaseAtomic: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly leaseId: string
        readonly now: Date
    }) => Promise<RuntimeDatabaseCredentialLeaseRecord | null>
    readonly revokeLease: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly leaseId: string
        readonly reason: string | null
        readonly now: Date
    }) => Promise<RuntimeDatabaseCredentialLeaseRecord | null>
    readonly listLeases: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly limit: number
        readonly cursor?: {
            readonly issuedAt: Date
            readonly id: string
        }
        readonly status?: RuntimeDatabaseCredentialLeaseStatus
    }) => Promise<RuntimeDatabaseCredentialLeaseRecord[]>
    readonly latestLeaseForDelivery: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly managedDatabaseId: string
        readonly now: Date
    }) => Promise<RuntimeDatabaseCredentialLeaseRecord | null>
}

export type RuntimeDatabaseCredentialSourcePortShape = {
    readonly resolve: (input: {
        readonly organizationId: string
        readonly projectId: string
        readonly serviceId: string
        readonly managedDatabaseId: string
    }) => Promise<RuntimeDatabaseCredentialSource | null>
}

export class RuntimeDatabaseCredentialRepository extends Context.Service<
    RuntimeDatabaseCredentialRepository,
    RuntimeDatabaseCredentialRepositoryShape
>()('runtime/RuntimeDatabaseCredentialRepository') {}

export class RuntimeDatabaseCredentialSourcePort extends Context.Service<
    RuntimeDatabaseCredentialSourcePort,
    RuntimeDatabaseCredentialSourcePortShape
>()('runtime/RuntimeDatabaseCredentialSourcePort') {}

function scopeWhere(claims: WorkloadAssertionClaims) {
    return [
        eq(
            runtimeAppDatabaseCredentialLeases.organizationId,
            claims.organizationId
        ),
        eq(runtimeAppDatabaseCredentialLeases.serviceId, claims.serviceId),
        eq(
            runtimeAppDatabaseCredentialLeases.deploymentId,
            claims.deploymentId
        ),
        eq(runtimeAppDatabaseCredentialLeases.workloadId, claims.sub),
    ]
}

function storedStatusFilter(status: RuntimeDatabaseCredentialLeaseStatus) {
    if (status === 'expired') {
        return inArray(runtimeAppDatabaseCredentialLeases.status, [
            'expired',
            'active',
            'overlap',
        ])
    }
    if (status === 'active' || status === 'overlap') {
        return inArray(runtimeAppDatabaseCredentialLeases.status, [
            'active',
            'overlap',
        ])
    }
    return eq(runtimeAppDatabaseCredentialLeases.status, status)
}

function toRecord(
    row: RuntimeAppDatabaseCredentialLeaseRow
): RuntimeDatabaseCredentialLeaseRecord {
    return row
}

export function toRuntimeDatabaseCredentialLease(
    row: RuntimeDatabaseCredentialLeaseRecord,
    status: RuntimeDatabaseCredentialLeaseStatus
): RuntimeDatabaseCredentialLease {
    return {
        id: row.id,
        databaseId: row.managedDatabaseId,
        engine: row.engine,
        databaseName: row.databaseName,
        username: row.username,
        role: row.role,
        secretRef: row.secretRef,
        generation: row.generation,
        status,
        issuedAt: row.issuedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        overlapExpiresAt: row.overlapExpiresAt?.toISOString() ?? null,
        redeemedAt: row.redeemedAt?.toISOString() ?? null,
        revokedAt: row.revokedAt?.toISOString() ?? null,
    }
}

export class RuntimeDatabaseCredentialRepositoryImpl implements RuntimeDatabaseCredentialRepositoryShape {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    async activeLeaseCount(
        claims: WorkloadAssertionClaims,
        managedDatabaseId: string,
        now: Date
    ): Promise<number> {
        const rows = await this.databaseService.db
            .select({ count: sql<number>`count(*)::int` })
            .from(runtimeAppDatabaseCredentialLeases)
            .where(
                and(
                    ...scopeWhere(claims),
                    eq(
                        runtimeAppDatabaseCredentialLeases.managedDatabaseId,
                        managedDatabaseId
                    ),
                    inArray(runtimeAppDatabaseCredentialLeases.status, [
                        'active',
                        'overlap',
                    ]),
                    gt(runtimeAppDatabaseCredentialLeases.expiresAt, now),
                    or(
                        eq(runtimeAppDatabaseCredentialLeases.status, 'active'),
                        isNull(
                            runtimeAppDatabaseCredentialLeases.overlapExpiresAt
                        ),
                        gt(
                            runtimeAppDatabaseCredentialLeases.overlapExpiresAt,
                            now
                        )
                    )
                )
            )
        const count = rows[0]?.count
        return typeof count === 'number' ? count : Number(count ?? 0)
    }

    async nextGeneration(
        claims: WorkloadAssertionClaims,
        managedDatabaseId: string
    ): Promise<number> {
        const rows = await this.databaseService.db
            .select({
                max: sql<number>`coalesce(max(${runtimeAppDatabaseCredentialLeases.generation}), 0)::int`,
            })
            .from(runtimeAppDatabaseCredentialLeases)
            .where(
                and(
                    ...scopeWhere(claims),
                    eq(
                        runtimeAppDatabaseCredentialLeases.managedDatabaseId,
                        managedDatabaseId
                    )
                )
            )
        const max = rows[0]?.max
        const value = typeof max === 'number' ? max : Number(max ?? 0)
        return value + 1
    }

    async issueLease(
        input: Parameters<
            RuntimeDatabaseCredentialRepositoryShape['issueLease']
        >[0]
    ): Promise<RuntimeDatabaseCredentialLeaseRecord> {
        const { claims, now } = input
        const overlapDeadline = new Date(
            now.getTime() + input.overlapSeconds * 1000
        )
        const expiresAt = new Date(now.getTime() + input.ttlSeconds * 1000)
        try {
            const row = await this.databaseService.db.transaction(
                async (tx) => {
                    await tx
                        .update(runtimeAppDatabaseCredentialLeases)
                        .set({
                            status: 'overlap',
                            overlapExpiresAt: sql`least(${runtimeAppDatabaseCredentialLeases.expiresAt}, ${overlapDeadline})`,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                ...scopeWhere(claims),
                                eq(
                                    runtimeAppDatabaseCredentialLeases.managedDatabaseId,
                                    input.managedDatabaseId
                                ),
                                eq(
                                    runtimeAppDatabaseCredentialLeases.status,
                                    'active'
                                )
                            )
                        )
                    const inserted = await tx
                        .insert(runtimeAppDatabaseCredentialLeases)
                        .values({
                            organizationId: claims.organizationId,
                            projectId: claims.projectId,
                            environmentId: claims.environmentId,
                            environment: claims.environment,
                            serviceId: claims.serviceId,
                            deploymentId: claims.deploymentId,
                            workloadId: claims.sub,
                            managedDatabaseId: input.managedDatabaseId,
                            databaseName: input.databaseName,
                            engine: input.engine,
                            username: input.username,
                            role: input.role,
                            secretRef: input.secretRef,
                            generation: input.generation,
                            status: 'active',
                            issuedAt: now,
                            expiresAt,
                            overlapExpiresAt: null,
                            redeemedAt: null,
                            revokedAt: null,
                            credentialCiphertext: input.envelope,
                            idempotencyKey: input.idempotencyKey ?? null,
                            requestHash: input.requestHash ?? null,
                            metadata: {},
                            createdAt: now,
                            updatedAt: now,
                        })
                        .returning()
                    const created = inserted[0]
                    if (created === undefined) {
                        throw new Error(
                            'The database credential lease row was not created'
                        )
                    }
                    return created
                }
            )
            return toRecord(row)
        } catch (error) {
            if (
                input.idempotencyKey !== undefined &&
                input.idempotencyKey !== null &&
                isUniqueViolation(error)
            ) {
                const existing = await this.findLeaseByIdempotencyKey(
                    claims,
                    input.idempotencyKey
                )
                if (existing !== null) {
                    if (
                        (existing.requestHash ?? null) ===
                        (input.requestHash ?? null)
                    ) {
                        return toRecord(existing)
                    }
                    throw new RuntimeDatabaseCredentialLeaseIdempotencyConflictError()
                }
            }
            throw error
        }
    }

    async findLeaseByIdempotencyKey(
        claims: WorkloadAssertionClaims,
        idempotencyKey: string
    ): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppDatabaseCredentialLeases)
            .where(
                and(
                    ...scopeWhere(claims),
                    eq(
                        runtimeAppDatabaseCredentialLeases.idempotencyKey,
                        idempotencyKey
                    )
                )
            )
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : toRecord(row)
    }

    async findLease(
        claims: WorkloadAssertionClaims,
        leaseId: string
    ): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppDatabaseCredentialLeases)
            .where(
                and(
                    ...scopeWhere(claims),
                    eq(runtimeAppDatabaseCredentialLeases.id, leaseId)
                )
            )
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : toRecord(row)
    }

    async redeemLeaseAtomic(input: {
        readonly claims: WorkloadAssertionClaims
        readonly leaseId: string
        readonly now: Date
    }): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        const { claims, now } = input
        const rows = await this.databaseService.db
            .update(runtimeAppDatabaseCredentialLeases)
            .set({
                status: 'used',
                redeemedAt: now,
                updatedAt: now,
            })
            .where(
                and(
                    ...scopeWhere(claims),
                    eq(runtimeAppDatabaseCredentialLeases.id, input.leaseId),
                    inArray(runtimeAppDatabaseCredentialLeases.status, [
                        'active',
                        'overlap',
                    ]),
                    gt(runtimeAppDatabaseCredentialLeases.expiresAt, now),
                    isNull(runtimeAppDatabaseCredentialLeases.redeemedAt),
                    isNull(runtimeAppDatabaseCredentialLeases.revokedAt),
                    or(
                        eq(runtimeAppDatabaseCredentialLeases.status, 'active'),
                        isNull(
                            runtimeAppDatabaseCredentialLeases.overlapExpiresAt
                        ),
                        gt(
                            runtimeAppDatabaseCredentialLeases.overlapExpiresAt,
                            now
                        )
                    )
                )
            )
            .returning()
        const row = rows[0]
        return row === undefined ? null : toRecord(row)
    }

    async revokeLease(input: {
        readonly claims: WorkloadAssertionClaims
        readonly leaseId: string
        readonly reason: string | null
        readonly now: Date
    }): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        const { claims, now } = input
        const patch: Partial<
            typeof runtimeAppDatabaseCredentialLeases.$inferInsert
        > = {
            status: 'revoked',
            revokedAt: now,
            updatedAt: now,
        }
        if (input.reason !== null) {
            patch.metadata =
                sql`${runtimeAppDatabaseCredentialLeases.metadata} || ${JSON.stringify({ revokeReason: input.reason })}::jsonb` as never
        }
        const rows = await this.databaseService.db
            .update(runtimeAppDatabaseCredentialLeases)
            .set(patch)
            .where(
                and(
                    ...scopeWhere(claims),
                    eq(runtimeAppDatabaseCredentialLeases.id, input.leaseId),
                    inArray(runtimeAppDatabaseCredentialLeases.status, [
                        'active',
                        'overlap',
                        'expired',
                    ])
                )
            )
            .returning()
        const row = rows[0]
        return row === undefined ? null : toRecord(row)
    }

    async listLeases(
        input: Parameters<
            RuntimeDatabaseCredentialRepositoryShape['listLeases']
        >[0]
    ): Promise<RuntimeDatabaseCredentialLeaseRecord[]> {
        const conditions = [...scopeWhere(input.claims)]
        if (input.cursor !== undefined) {
            const cursor = input.cursor
            conditions.push(
                or(
                    lt(
                        runtimeAppDatabaseCredentialLeases.issuedAt,
                        cursor.issuedAt
                    ),
                    and(
                        eq(
                            runtimeAppDatabaseCredentialLeases.issuedAt,
                            cursor.issuedAt
                        ),
                        lt(runtimeAppDatabaseCredentialLeases.id, cursor.id)
                    )
                )!
            )
        }
        if (input.status !== undefined) {
            conditions.push(storedStatusFilter(input.status))
        }
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppDatabaseCredentialLeases)
            .where(and(...conditions))
            .orderBy(
                desc(runtimeAppDatabaseCredentialLeases.issuedAt),
                desc(runtimeAppDatabaseCredentialLeases.id)
            )
            .limit(input.limit)
        return rows.map(toRecord)
    }

    async latestLeaseForDelivery(input: {
        readonly claims: WorkloadAssertionClaims
        readonly managedDatabaseId: string
        readonly now: Date
    }): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        const { claims, now } = input
        const rows = await this.databaseService.db
            .select()
            .from(runtimeAppDatabaseCredentialLeases)
            .where(
                and(
                    ...scopeWhere(claims),
                    eq(
                        runtimeAppDatabaseCredentialLeases.managedDatabaseId,
                        input.managedDatabaseId
                    ),
                    inArray(runtimeAppDatabaseCredentialLeases.status, [
                        'active',
                        'overlap',
                        'used',
                    ]),
                    gt(runtimeAppDatabaseCredentialLeases.expiresAt, now),
                    isNull(runtimeAppDatabaseCredentialLeases.revokedAt),
                    or(
                        inArray(runtimeAppDatabaseCredentialLeases.status, [
                            'active',
                            'used',
                        ]),
                        isNull(
                            runtimeAppDatabaseCredentialLeases.overlapExpiresAt
                        ),
                        gt(
                            runtimeAppDatabaseCredentialLeases.overlapExpiresAt,
                            now
                        )
                    )
                )
            )
            .orderBy(
                desc(runtimeAppDatabaseCredentialLeases.issuedAt),
                desc(runtimeAppDatabaseCredentialLeases.id)
            )
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : toRecord(row)
    }
}

export function liveRuntimeDatabaseCredentialSource(
    databaseService: GlobalDatabaseServiceShape
): RuntimeDatabaseCredentialSourcePortShape {
    return {
        resolve: async (input) => {
            const rows = await databaseService.db
                .select({
                    id: managedDatabases.id,
                    projectId: managedDatabases.projectId,
                    serviceId: managedDatabases.serviceId,
                    name: managedDatabases.name,
                    engine: managedDatabases.engine,
                    port: managedDatabases.port,
                    databaseName: managedDatabases.databaseName,
                    username: managedDatabases.username,
                    password: managedDatabases.password,
                    status: managedDatabases.status,
                    metadata: managedDatabases.metadata,
                })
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
                        eq(managedDatabases.id, input.managedDatabaseId),
                        eq(managedDatabases.projectId, input.projectId),
                        eq(managedDatabases.serviceId, input.serviceId),
                        eq(services.projectId, input.projectId),
                        eq(services.organizationId, input.organizationId)
                    )
                )
                .limit(1)
            const row = rows[0]
            if (row === undefined) return null
            return {
                engine: row.engine,
                databaseName: row.databaseName,
                username: row.username,
                password: row.password,
                host: databaseHostForRow({
                    projectId: row.projectId,
                    name: row.name,
                    metadata: row.metadata,
                }),
                port: row.port,
                status: row.status,
            } satisfies RuntimeDatabaseCredentialSource
        },
    }
}
