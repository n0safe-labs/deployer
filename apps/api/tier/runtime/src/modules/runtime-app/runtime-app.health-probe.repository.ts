import { and, asc, eq, gt, isNull, lte, notInArray, or, sql } from 'drizzle-orm'
import { Context } from 'effect'

import { services } from '@deployer/schema/global/project/deployment'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { deploymentRuntimeBindings } from '@deployer/schema/global/runtime/deployment-runtime-binding'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import { runtimeAppEvents } from '@deployer/schema/global/runtime/runtime-app-events'
import {
    runtimeAppHealthProbeRuns,
    runtimeAppHealthProbeState,
    type RuntimeAppHealthProbeRunRow,
    type RuntimeAppHealthProbeStateRow,
} from '@deployer/schema/global/runtime/runtime-app-health-probe'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    type RuntimeAppHealthAuditEvent,
    type RuntimeAppHealthProbeEventInput,
    type RuntimeAppHealthProbeRunRecord,
    type RuntimeAppHealthProbeStateRecord,
    type RuntimeAppHealthProbeTarget,
} from './runtime-app.health-probe.rules'

export type RuntimeAppHealthProbeStatePatch = {
    readonly status: RuntimeAppHealthProbeStateRecord['status']
    readonly consecutiveFailures: number
    readonly consecutiveSuccesses: number
    readonly lastProbeRunId: string | null
    readonly lastCheckedAt: Date
    readonly lastTransitionAt: Date | null
}

export type RuntimeAppHealthProbeRepositoryShape = {
    readonly listTargets: (input: {
        readonly limit: number
        readonly cursor?: string | null
    }) => Promise<RuntimeAppHealthProbeTarget[]>
    readonly getState: (
        deploymentId: string
    ) => Promise<RuntimeAppHealthProbeStateRecord | null>
    readonly claimTargetLease: (input: {
        readonly target: RuntimeAppHealthProbeTarget
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
        readonly failureThreshold: number
        readonly recoveryThreshold: number
    }) => Promise<RuntimeAppHealthProbeStateRecord | null>
    readonly updateState: (input: {
        readonly deploymentId: string
        readonly owner: string
        readonly expectedRevision: number
        readonly now: Date
        readonly patch: RuntimeAppHealthProbeStatePatch
    }) => Promise<RuntimeAppHealthProbeStateRecord | null>
    readonly releaseTargetLease: (input: {
        readonly deploymentId: string
        readonly owner: string
        readonly now: Date
    }) => Promise<boolean>
    readonly getProbeRun: (
        deploymentId: string,
        slotKey: string
    ) => Promise<RuntimeAppHealthProbeRunRecord | null>
    readonly insertProbeRun: (run: RuntimeAppHealthProbeRunRecord) => Promise<{
        readonly inserted: boolean
        readonly run: RuntimeAppHealthProbeRunRecord
    }>
    readonly updateProbeRun: (input: {
        readonly runId: string
        readonly reportStatus: RuntimeAppHealthProbeRunRecord['reportStatus']
        readonly reportError: string | null
        readonly notificationStatus: RuntimeAppHealthProbeRunRecord['notificationStatus']
        readonly notificationError: string | null
    }) => Promise<RuntimeAppHealthProbeRunRecord | null>
    readonly insertAudit: (event: RuntimeAppHealthAuditEvent) => Promise<void>
    readonly insertEvent: (
        input: RuntimeAppHealthProbeEventInput
    ) => Promise<boolean>
}

function mapRunRow(
    row: RuntimeAppHealthProbeRunRow
): RuntimeAppHealthProbeRunRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        nodeId: row.nodeId,
        targetKind: row.targetKind,
        probeKind: row.probeKind,
        status: row.status,
        previousStatus: row.previousStatus,
        transition: row.transition,
        reason: row.reason,
        dependency: row.dependency,
        manualPath: row.manualPath,
        durationMs: row.durationMs,
        checkedAt: row.checkedAt,
        slotKey: row.slotKey,
        reportStatus: row.reportStatus,
        reportError: row.reportError,
        notificationStatus: row.notificationStatus,
        notificationError: row.notificationError,
        details: row.details,
        createdAt: row.createdAt,
    }
}

function mapStateRow(
    row: RuntimeAppHealthProbeStateRow
): RuntimeAppHealthProbeStateRecord {
    return {
        deploymentId: row.deploymentId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        environment: row.environment,
        nodeId: row.nodeId,
        targetKind: row.targetKind,
        status: row.status,
        consecutiveFailures: row.consecutiveFailures,
        consecutiveSuccesses: row.consecutiveSuccesses,
        failureThreshold: row.failureThreshold,
        recoveryThreshold: row.recoveryThreshold,
        lastProbeRunId: row.lastProbeRunId,
        lastCheckedAt: row.lastCheckedAt,
        lastTransitionAt: row.lastTransitionAt,
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: row.leaseExpiresAt,
        revision: row.revision,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

/** Live Drizzle repository for runtime-app auto-probe targets, runs/states and events/audit. */
export class RuntimeAppHealthProbeRepository extends Context.Service<
    RuntimeAppHealthProbeRepository,
    RuntimeAppHealthProbeRepositoryShape
>()('runtime/RuntimeAppHealthProbeRepository') {
    static readonly live = class RuntimeAppHealthProbeRepositoryImpl implements RuntimeAppHealthProbeRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        async listTargets(input: {
            readonly limit: number
            readonly cursor?: string | null
        }): Promise<RuntimeAppHealthProbeTarget[]> {
            const filters = [
                notInArray(deployments.status, ['failed', 'cancelled']),
            ]
            if (input.cursor !== undefined && input.cursor !== null) {
                filters.push(gt(deployments.id, input.cursor))
            }
            const rows = await this.db
                .select({
                    deploymentId: deployments.id,
                    organizationId: deployments.organizationId,
                    serviceId: deployments.serviceId,
                    environmentId: deployments.environmentId,
                    environment: deployments.environment,
                    status: deployments.status,
                    domainUrl: deployments.domainUrl,
                    healthCheckUrl: deployments.healthCheckUrl,
                    projectId: services.projectId,
                    healthCheckPath: services.healthCheckPath,
                    port: services.port,
                    healthCheckScheme: services.healthCheckScheme,
                    healthCheckHost: services.healthCheckHost,
                    healthCheckPort: services.healthCheckPort,
                    healthCheckMethod: services.healthCheckMethod,
                    healthCheckExpectedStatus:
                        services.healthCheckExpectedStatus,
                    healthCheckExpectedText: services.healthCheckExpectedText,
                    healthCheckCommand: services.healthCheckCommand,
                    nodeId: sql<
                        string | null
                    >`(SELECT ${deploymentRuntimeBindings.nodeId} FROM ${deploymentRuntimeBindings} WHERE ${deploymentRuntimeBindings.deploymentId} = ${deployments.id} ORDER BY ${deploymentRuntimeBindings.updatedAt} DESC LIMIT 1)`,
                })
                .from(deployments)
                .innerJoin(services, eq(deployments.serviceId, services.id))
                .where(and(...filters))
                .orderBy(asc(deployments.id))
                .limit(input.limit)
            return rows.map((row) => ({
                deploymentId: row.deploymentId,
                organizationId: row.organizationId,
                projectId: row.projectId,
                serviceId: row.serviceId,
                environmentId: row.environmentId,
                environment: row.environment,
                nodeId: row.nodeId ?? null,
                targetKind: 'deployment' as const,
                deploymentStatus: row.status,
                healthCheckUrl: row.healthCheckUrl,
                domainUrl: row.domainUrl,
                healthCheckPath: row.healthCheckPath,
                port: row.port,
                healthCheckScheme: row.healthCheckScheme,
                healthCheckHost: row.healthCheckHost,
                healthCheckPort: row.healthCheckPort,
                healthCheckMethod: row.healthCheckMethod,
                healthCheckExpectedStatus: row.healthCheckExpectedStatus,
                healthCheckExpectedText: row.healthCheckExpectedText,
                healthCheckCommand: row.healthCheckCommand,
            }))
        }

        async getState(
            deploymentId: string
        ): Promise<RuntimeAppHealthProbeStateRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppHealthProbeState)
                .where(
                    eq(runtimeAppHealthProbeState.deploymentId, deploymentId)
                )
                .limit(1)
            return rows[0] === undefined ? null : mapStateRow(rows[0])
        }

        async claimTargetLease(input: {
            readonly target: RuntimeAppHealthProbeTarget
            readonly owner: string
            readonly now: Date
            readonly leaseMs: number
            readonly failureThreshold: number
            readonly recoveryThreshold: number
        }): Promise<RuntimeAppHealthProbeStateRecord | null> {
            const expiresAt = new Date(input.now.getTime() + input.leaseMs)
            const inserted = await this.db
                .insert(runtimeAppHealthProbeState)
                .values({
                    deploymentId: input.target.deploymentId,
                    organizationId: input.target.organizationId,
                    projectId: input.target.projectId,
                    serviceId: input.target.serviceId,
                    environment: input.target.environment,
                    nodeId: input.target.nodeId,
                    targetKind: input.target.targetKind,
                    status: 'unknown',
                    consecutiveFailures: 0,
                    consecutiveSuccesses: 0,
                    failureThreshold: input.failureThreshold,
                    recoveryThreshold: input.recoveryThreshold,
                    lastProbeRunId: null,
                    lastCheckedAt: null,
                    lastTransitionAt: null,
                    leaseOwner: input.owner,
                    leaseExpiresAt: expiresAt,
                    revision: 1,
                    createdAt: input.now,
                    updatedAt: input.now,
                })
                .onConflictDoNothing()
                .returning()
            if (inserted[0] !== undefined) return mapStateRow(inserted[0])
            const updated = await this.db
                .update(runtimeAppHealthProbeState)
                .set({
                    leaseOwner: input.owner,
                    leaseExpiresAt: expiresAt,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(
                            runtimeAppHealthProbeState.deploymentId,
                            input.target.deploymentId
                        ),
                        or(
                            isNull(runtimeAppHealthProbeState.leaseOwner),
                            isNull(runtimeAppHealthProbeState.leaseExpiresAt),
                            lte(
                                runtimeAppHealthProbeState.leaseExpiresAt,
                                input.now
                            )
                        )
                    )
                )
                .returning()
            return updated[0] === undefined ? null : mapStateRow(updated[0])
        }

        async updateState(input: {
            readonly deploymentId: string
            readonly owner: string
            readonly expectedRevision: number
            readonly now: Date
            readonly patch: RuntimeAppHealthProbeStatePatch
        }): Promise<RuntimeAppHealthProbeStateRecord | null> {
            const rows = await this.db
                .update(runtimeAppHealthProbeState)
                .set({
                    status: input.patch.status,
                    consecutiveFailures: input.patch.consecutiveFailures,
                    consecutiveSuccesses: input.patch.consecutiveSuccesses,
                    lastProbeRunId: input.patch.lastProbeRunId,
                    lastCheckedAt: input.patch.lastCheckedAt,
                    lastTransitionAt: input.patch.lastTransitionAt,
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    revision: sql`${runtimeAppHealthProbeState.revision} + 1`,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(
                            runtimeAppHealthProbeState.deploymentId,
                            input.deploymentId
                        ),
                        eq(runtimeAppHealthProbeState.leaseOwner, input.owner),
                        eq(
                            runtimeAppHealthProbeState.revision,
                            input.expectedRevision
                        )
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapStateRow(rows[0])
        }

        async releaseTargetLease(input: {
            readonly deploymentId: string
            readonly owner: string
            readonly now: Date
        }): Promise<boolean> {
            const rows = await this.db
                .update(runtimeAppHealthProbeState)
                .set({
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(
                            runtimeAppHealthProbeState.deploymentId,
                            input.deploymentId
                        ),
                        eq(runtimeAppHealthProbeState.leaseOwner, input.owner)
                    )
                )
                .returning({
                    deploymentId: runtimeAppHealthProbeState.deploymentId,
                })
            return rows.length > 0
        }

        async getProbeRun(
            deploymentId: string,
            slotKey: string
        ): Promise<RuntimeAppHealthProbeRunRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppHealthProbeRuns)
                .where(
                    and(
                        eq(
                            runtimeAppHealthProbeRuns.deploymentId,
                            deploymentId
                        ),
                        eq(runtimeAppHealthProbeRuns.slotKey, slotKey)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapRunRow(rows[0])
        }

        async insertProbeRun(run: RuntimeAppHealthProbeRunRecord): Promise<{
            readonly inserted: boolean
            readonly run: RuntimeAppHealthProbeRunRecord
        }> {
            const inserted = await this.db
                .insert(runtimeAppHealthProbeRuns)
                .values({
                    id: run.id,
                    organizationId: run.organizationId,
                    projectId: run.projectId,
                    serviceId: run.serviceId,
                    deploymentId: run.deploymentId,
                    environment: run.environment,
                    nodeId: run.nodeId,
                    targetKind: run.targetKind,
                    probeKind: run.probeKind,
                    status: run.status,
                    previousStatus: run.previousStatus,
                    transition: run.transition,
                    reason: run.reason,
                    dependency: run.dependency,
                    manualPath: run.manualPath,
                    durationMs: run.durationMs,
                    checkedAt: run.checkedAt,
                    slotKey: run.slotKey,
                    reportStatus: run.reportStatus,
                    reportError: run.reportError,
                    notificationStatus: run.notificationStatus,
                    notificationError: run.notificationError,
                    details: run.details,
                    createdAt: run.createdAt,
                })
                .onConflictDoNothing()
                .returning()
            if (inserted[0] !== undefined) {
                return { inserted: true, run: mapRunRow(inserted[0]) }
            }
            const existing = await this.getProbeRun(
                run.deploymentId,
                run.slotKey
            )
            if (existing === null) {
                throw new Error(
                    'Health probe run conflicted without an existing row'
                )
            }
            return { inserted: false, run: existing }
        }

        async updateProbeRun(input: {
            readonly runId: string
            readonly reportStatus: RuntimeAppHealthProbeRunRecord['reportStatus']
            readonly reportError: string | null
            readonly notificationStatus: RuntimeAppHealthProbeRunRecord['notificationStatus']
            readonly notificationError: string | null
        }): Promise<RuntimeAppHealthProbeRunRecord | null> {
            const rows = await this.db
                .update(runtimeAppHealthProbeRuns)
                .set({
                    reportStatus: input.reportStatus,
                    reportError: input.reportError,
                    notificationStatus: input.notificationStatus,
                    notificationError: input.notificationError,
                })
                .where(eq(runtimeAppHealthProbeRuns.id, input.runId))
                .returning()
            return rows[0] === undefined ? null : mapRunRow(rows[0])
        }

        async insertAudit(event: RuntimeAppHealthAuditEvent): Promise<void> {
            await this.db.insert(runtimeAppAuditEvents).values({
                organizationId: event.organizationId,
                projectId: event.projectId ?? null,
                environmentId: event.environmentId ?? null,
                environment: event.environment ?? null,
                serviceId: event.serviceId ?? null,
                deploymentId: event.deploymentId ?? null,
                workloadId: event.workloadId ?? null,
                action: event.action,
                resourceType: event.resourceType,
                resourceId: event.resourceId ?? null,
                outcome: event.outcome,
                reason: event.reason ?? null,
                requestId: 'runtime-app-health-probe',
                traceparent: null,
                leaseId: null,
                metadata: event.metadata ?? null,
                createdAt: event.createdAt ?? new Date(),
            })
        }

        async insertEvent(
            input: RuntimeAppHealthProbeEventInput
        ): Promise<boolean> {
            const inserted = await this.db
                .insert(runtimeAppEvents)
                .values({
                    eventId: input.eventId,
                    organizationId: input.target.organizationId,
                    projectId: input.target.projectId,
                    environmentId: input.target.environmentId,
                    environment: input.target.environment,
                    serviceId: input.target.serviceId,
                    deploymentId: input.target.deploymentId,
                    workloadId: null,
                    nodeId: input.target.nodeId,
                    type: input.type,
                    category: 'lifecycle',
                    source: 'system',
                    payload: input.payload,
                    publishedAt: input.publishedAt,
                    createdAt: input.publishedAt,
                })
                .onConflictDoNothing()
                .returning({ eventId: runtimeAppEvents.eventId })
            return inserted.length > 0
        }
    }
}

export type InMemoryRuntimeAppHealthProbeSeed = {
    readonly targets?: readonly RuntimeAppHealthProbeTarget[]
    readonly states?: readonly RuntimeAppHealthProbeStateRecord[]
    readonly runs?: readonly RuntimeAppHealthProbeRunRecord[]
}

export type InMemoryRuntimeAppHealthProbeState = {
    targets: RuntimeAppHealthProbeTarget[]
    states: Map<string, RuntimeAppHealthProbeStateRecord>
    runs: RuntimeAppHealthProbeRunRecord[]
    audits: RuntimeAppHealthAuditEvent[]
    events: {
        readonly eventId: string
        readonly type: string
        readonly payload: Record<string, unknown>
        readonly organizationId: string
        readonly deploymentId: string
        readonly publishedAt: Date
    }[]
    eventIds: Set<string>
    failSelectors: Set<string>
    failAll: (() => never) | null
}

/** In-memory guarded repository for deterministic health auto-probe tests. */
export class InMemoryRuntimeAppHealthProbeRepository implements RuntimeAppHealthProbeRepositoryShape {
    readonly state: InMemoryRuntimeAppHealthProbeState

    constructor(seed: InMemoryRuntimeAppHealthProbeSeed = {}) {
        this.state = {
            targets: [...(seed.targets ?? [])],
            states: new Map(
                (seed.states ?? []).map((row) => [row.deploymentId, row])
            ),
            runs: [...(seed.runs ?? [])],
            audits: [],
            events: [],
            eventIds: new Set(),
            failSelectors: new Set(),
            failAll: null,
        }
    }

    private check(method: string): void {
        if (this.state.failAll !== null) this.state.failAll()
        if (this.state.failSelectors.has(method)) {
            throw new Error(`in-memory health probe failure: ${method}`)
        }
    }

    async listTargets(input: {
        readonly limit: number
        readonly cursor?: string | null
    }): Promise<RuntimeAppHealthProbeTarget[]> {
        await Promise.resolve()
        this.check('listTargets')
        return this.state.targets
            .filter(
                (target) =>
                    input.cursor === undefined ||
                    input.cursor === null ||
                    target.deploymentId > input.cursor
            )
            .sort((a, b) => a.deploymentId.localeCompare(b.deploymentId))
            .slice(0, input.limit)
            .map((target) => ({ ...target }))
    }

    async getState(
        deploymentId: string
    ): Promise<RuntimeAppHealthProbeStateRecord | null> {
        await Promise.resolve()
        this.check('getState')
        const row = this.state.states.get(deploymentId)
        return row === undefined ? null : { ...row }
    }

    async claimTargetLease(input: {
        readonly target: RuntimeAppHealthProbeTarget
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
        readonly failureThreshold: number
        readonly recoveryThreshold: number
    }): Promise<RuntimeAppHealthProbeStateRecord | null> {
        await Promise.resolve()
        this.check('claimTargetLease')
        const existing = this.state.states.get(input.target.deploymentId)
        const expiresAt = new Date(input.now.getTime() + input.leaseMs)
        if (existing === undefined) {
            const created: RuntimeAppHealthProbeStateRecord = {
                deploymentId: input.target.deploymentId,
                organizationId: input.target.organizationId,
                projectId: input.target.projectId,
                serviceId: input.target.serviceId,
                environment: input.target.environment,
                nodeId: input.target.nodeId,
                targetKind: input.target.targetKind,
                status: 'unknown',
                consecutiveFailures: 0,
                consecutiveSuccesses: 0,
                failureThreshold: input.failureThreshold,
                recoveryThreshold: input.recoveryThreshold,
                lastProbeRunId: null,
                lastCheckedAt: null,
                lastTransitionAt: null,
                leaseOwner: input.owner,
                leaseExpiresAt: expiresAt,
                revision: 1,
                createdAt: input.now,
                updatedAt: input.now,
            }
            this.state.states.set(created.deploymentId, created)
            return { ...created }
        }
        if (
            existing.leaseOwner !== null &&
            existing.leaseExpiresAt !== null &&
            existing.leaseExpiresAt.getTime() > input.now.getTime()
        ) {
            return null
        }
        const next: RuntimeAppHealthProbeStateRecord = {
            ...existing,
            leaseOwner: input.owner,
            leaseExpiresAt: expiresAt,
            updatedAt: input.now,
        }
        this.state.states.set(next.deploymentId, next)
        return { ...next }
    }

    async updateState(input: {
        readonly deploymentId: string
        readonly owner: string
        readonly expectedRevision: number
        readonly now: Date
        readonly patch: RuntimeAppHealthProbeStatePatch
    }): Promise<RuntimeAppHealthProbeStateRecord | null> {
        await Promise.resolve()
        this.check('updateState')
        const existing = this.state.states.get(input.deploymentId)
        if (
            existing?.leaseOwner !== input.owner ||
            existing.revision !== input.expectedRevision
        ) {
            return null
        }
        const next: RuntimeAppHealthProbeStateRecord = {
            ...existing,
            status: input.patch.status,
            consecutiveFailures: input.patch.consecutiveFailures,
            consecutiveSuccesses: input.patch.consecutiveSuccesses,
            lastProbeRunId: input.patch.lastProbeRunId,
            lastCheckedAt: input.patch.lastCheckedAt,
            lastTransitionAt: input.patch.lastTransitionAt,
            leaseOwner: null,
            leaseExpiresAt: null,
            revision: existing.revision + 1,
            updatedAt: input.now,
        }
        this.state.states.set(next.deploymentId, next)
        return { ...next }
    }

    async releaseTargetLease(input: {
        readonly deploymentId: string
        readonly owner: string
        readonly now: Date
    }): Promise<boolean> {
        await Promise.resolve()
        this.check('releaseTargetLease')
        const existing = this.state.states.get(input.deploymentId)
        if (existing?.leaseOwner !== input.owner) {
            return false
        }
        this.state.states.set(input.deploymentId, {
            ...existing,
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: input.now,
        })
        return true
    }

    async getProbeRun(
        deploymentId: string,
        slotKey: string
    ): Promise<RuntimeAppHealthProbeRunRecord | null> {
        await Promise.resolve()
        this.check('getProbeRun')
        return (
            this.state.runs.find(
                (row) =>
                    row.deploymentId === deploymentId && row.slotKey === slotKey
            ) ?? null
        )
    }

    async insertProbeRun(run: RuntimeAppHealthProbeRunRecord): Promise<{
        readonly inserted: boolean
        readonly run: RuntimeAppHealthProbeRunRecord
    }> {
        await Promise.resolve()
        this.check('insertProbeRun')
        const existing = this.state.runs.find(
            (row) =>
                row.deploymentId === run.deploymentId &&
                row.slotKey === run.slotKey
        )
        if (existing !== undefined) return { inserted: false, run: existing }
        this.state.runs.push(run)
        return { inserted: true, run }
    }

    async updateProbeRun(input: {
        readonly runId: string
        readonly reportStatus: RuntimeAppHealthProbeRunRecord['reportStatus']
        readonly reportError: string | null
        readonly notificationStatus: RuntimeAppHealthProbeRunRecord['notificationStatus']
        readonly notificationError: string | null
    }): Promise<RuntimeAppHealthProbeRunRecord | null> {
        await Promise.resolve()
        this.check('updateProbeRun')
        const index = this.state.runs.findIndex((row) => row.id === input.runId)
        if (index < 0) return null
        const current = this.state.runs[index]
        if (current === undefined) return null
        const next: RuntimeAppHealthProbeRunRecord = {
            ...current,
            reportStatus: input.reportStatus,
            reportError: input.reportError,
            notificationStatus: input.notificationStatus,
            notificationError: input.notificationError,
        }
        this.state.runs[index] = next
        return next
    }

    async insertAudit(event: RuntimeAppHealthAuditEvent): Promise<void> {
        await Promise.resolve()
        this.check('insertAudit')
        this.state.audits.push(event)
    }

    async insertEvent(
        input: RuntimeAppHealthProbeEventInput
    ): Promise<boolean> {
        await Promise.resolve()
        this.check('insertEvent')
        if (this.state.eventIds.has(input.eventId)) return false
        this.state.eventIds.add(input.eventId)
        this.state.events.push({
            eventId: input.eventId,
            type: input.type,
            payload: input.payload,
            organizationId: input.target.organizationId,
            deploymentId: input.target.deploymentId,
            publishedAt: input.publishedAt,
        })
        return true
    }
}
