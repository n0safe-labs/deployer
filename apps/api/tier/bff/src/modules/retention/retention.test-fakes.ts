import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import type { RuntimeLogRow } from '@deployer/schema/global/runtime/logs'
import type {
    RuntimeLogRetentionPolicyRow,
    RuntimeLogRetentionRunRow,
    RuntimeLogRetentionStateRow,
} from '@deployer/schema/global/runtime/runtime-log-retention'

import {
    RuntimeLogArchiveFailure,
    type RuntimeLogArchivePortShape,
    type RuntimeLogArchiveRecord,
} from './retention.archive'
import {
    excludedByNarrowerPolicy,
    isStrictlyOlderThan,
    matchesRetentionScope,
} from './retention.rules'

import type {
    RuntimeLogRetentionRepositoryShape,
    RuntimeLogRetentionRunCreateRecord,
    RuntimeLogRetentionRunFinishRecord,
    RuntimeLogRetentionPolicyUpsertRecord,
} from './retention.repository'

function clonePolicy(
    row: RuntimeLogRetentionPolicyRow
): RuntimeLogRetentionPolicyRow {
    return { ...row }
}

function cloneRun(row: RuntimeLogRetentionRunRow): RuntimeLogRetentionRunRow {
    return {
        ...row,
        checkpoint:
            row.checkpoint === null
                ? null
                : {
                      cursorOccurredAt: row.checkpoint.cursorOccurredAt,
                      cursorId: row.checkpoint.cursorId,
                  },
        notChecked: [...row.notChecked],
    }
}

function cloneState(
    row: RuntimeLogRetentionStateRow
): RuntimeLogRetentionStateRow {
    return { ...row }
}

export function makeLog(
    patch: Partial<RuntimeLogRow> & {
        readonly id?: string
        readonly organizationId?: string | null
        readonly projectId?: string | null
        readonly serviceId?: string | null
        readonly occurredAt?: Date
        readonly message?: string
    } = {}
): RuntimeLogRow {
    const occurredAt = patch.occurredAt ?? new Date('2026-12-01T00:00:00.000Z')
    return {
        id: patch.id ?? randomUUID(),
        fingerprint: patch.fingerprint ?? `fp-${randomUUID()}`,
        containerId: patch.containerId ?? 'container-1',
        containerName: patch.containerName ?? 'api',
        nodeId: patch.nodeId ?? null,
        serviceId: patch.serviceId ?? null,
        projectId: patch.projectId ?? null,
        deploymentId: patch.deploymentId ?? null,
        environment: patch.environment ?? null,
        stream: patch.stream ?? 'stdout',
        level: patch.level ?? 'info',
        message: patch.message ?? 'hello',
        fields: patch.fields ?? null,
        traceparent: patch.traceparent ?? null,
        traceId: patch.traceId ?? null,
        spanId: patch.spanId ?? null,
        organizationId:
            patch.organizationId === undefined ? 'org-a' : patch.organizationId,
        source: patch.source ?? 'container',
        occurredAt,
        receivedAt: patch.receivedAt ?? occurredAt,
    }
}

export class FakeRuntimeLogRetentionRepository {
    readonly policies: RuntimeLogRetentionPolicyRow[] = []
    readonly runs: RuntimeLogRetentionRunRow[] = []
    readonly states = new Map<string, RuntimeLogRetentionStateRow>()
    readonly logs: RuntimeLogRow[] = []
    readonly events: string[] = []
    readonly deleteBatches: { cutoff: Date | null; ids: string[] }[] = []
    measureScopeDefect: Error | null = null
    createRunDefect: Error | null = null
    readonly finishRunFailures: Error[] = []
    onRenewLease:
        ((state: RuntimeLogRetentionStateRow | undefined) => void) | null = null
    onWriteCheckpoint:
        ((state: RuntimeLogRetentionStateRow | undefined) => void) | null = null
    renewLeaseCalls = 0
    writeCheckpointCalls = 0
    private policyCounter = 0
    private runCounter = 0

    shape(): RuntimeLogRetentionRepositoryShape {
        return {
            listPolicies: (organizationId) =>
                Effect.sync(() =>
                    this.policies
                        .filter((row) => row.organizationId === organizationId)
                        .sort((a, b) => a.scopeKey.localeCompare(b.scopeKey))
                        .map(clonePolicy)
                ),
            listEnabledPoliciesForScheduled: (limit) =>
                Effect.sync(() => {
                    const lastRunByPolicy = new Map<string, number>()
                    for (const run of this.runs) {
                        if (run.policyId === null) continue
                        const started = run.startedAt.getTime()
                        const previous = lastRunByPolicy.get(run.policyId)
                        if (previous === undefined || started > previous) {
                            lastRunByPolicy.set(run.policyId, started)
                        }
                    }
                    const stateUpdatedByScope = new Map<string, number>()
                    for (const state of this.states.values()) {
                        stateUpdatedByScope.set(
                            state.scopeKey,
                            state.updatedAt.getTime()
                        )
                    }
                    const activityOf = (row: RuntimeLogRetentionPolicyRow) => {
                        const runAt = lastRunByPolicy.get(row.id) ?? 0
                        const stateAt =
                            stateUpdatedByScope.get(row.scopeKey) ?? 0
                        return Math.max(runAt, stateAt)
                    }
                    return this.policies
                        .filter((row) => row.enabled)
                        .slice()
                        .sort((a, b) => {
                            const activity = activityOf(a) - activityOf(b)
                            if (activity !== 0) return activity
                            return (
                                a.organizationId.localeCompare(
                                    b.organizationId
                                ) || a.scopeKey.localeCompare(b.scopeKey)
                            )
                        })
                        .slice(0, limit)
                        .map(clonePolicy)
                }),
            getPolicy: (organizationId, id) =>
                Effect.sync(() => {
                    const row = this.policies.find(
                        (candidate) =>
                            candidate.organizationId === organizationId &&
                            candidate.id === id
                    )
                    return row === undefined ? null : clonePolicy(row)
                }),
            upsertPolicy: (input: RuntimeLogRetentionPolicyUpsertRecord) =>
                Effect.sync(() => {
                    const existing = this.policies.find(
                        (row) =>
                            row.organizationId === input.organizationId &&
                            row.scopeKey === input.scopeKey
                    )
                    if (existing !== undefined) {
                        existing.projectId = input.projectId
                        existing.serviceId = input.serviceId
                        existing.name = input.name
                        existing.enabled = input.enabled
                        existing.retentionDays = input.retentionDays
                        existing.maxBytes = input.maxBytes
                        existing.maxEntries = input.maxEntries
                        existing.archiveBeforeDelete = input.archiveBeforeDelete
                        existing.rowVersion += 1
                        existing.updatedBy = input.actorId
                        existing.updatedAt = input.now
                        return clonePolicy(existing)
                    }
                    this.policyCounter += 1
                    const row: RuntimeLogRetentionPolicyRow = {
                        id: randomUUID(),
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                        scopeKey: input.scopeKey,
                        name: input.name,
                        enabled: input.enabled,
                        retentionDays: input.retentionDays,
                        maxBytes: input.maxBytes,
                        maxEntries: input.maxEntries,
                        archiveBeforeDelete: input.archiveBeforeDelete,
                        rowVersion: 1,
                        createdBy: input.actorId,
                        updatedBy: input.actorId,
                        createdAt: input.now,
                        updatedAt: input.now,
                    }
                    this.policies.push(row)
                    return clonePolicy(row)
                }),
            deletePolicy: (organizationId, id) =>
                Effect.sync(() => {
                    const index = this.policies.findIndex(
                        (row) =>
                            row.organizationId === organizationId &&
                            row.id === id
                    )
                    if (index === -1) return null
                    const [removed] = this.policies.splice(index, 1)
                    return removed === undefined ? null : clonePolicy(removed)
                }),
            createRun: (input: RuntimeLogRetentionRunCreateRecord) =>
                Effect.sync(() => {
                    if (this.createRunDefect !== null) {
                        throw this.createRunDefect
                    }
                    this.runCounter += 1
                    const row: RuntimeLogRetentionRunRow = {
                        id: randomUUID(),
                        policyId: input.policyId,
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                        scopeKey: input.scopeKey,
                        trigger: input.trigger,
                        status: input.status,
                        dryRun: input.dryRun,
                        cutoff: input.cutoff,
                        eligible: input.eligible,
                        eligibleBytes: input.eligibleBytes,
                        deleted: input.deleted,
                        archived: input.archived,
                        batches: input.batches,
                        checkpoint: input.checkpoint,
                        error: input.error,
                        refusalCode: input.refusalCode,
                        dependency: input.dependency,
                        notChecked: [...input.notChecked],
                        actorId: input.actorId,
                        startedAt: input.startedAt,
                        finishedAt: input.finishedAt,
                    }
                    this.runs.push(row)
                    return cloneRun(row)
                }),
            finishRun: (
                id: string,
                organizationId: string,
                patch: RuntimeLogRetentionRunFinishRecord
            ) =>
                Effect.sync(() => {
                    const failure = this.finishRunFailures.shift()
                    if (failure !== undefined) throw failure
                    const row = this.runs.find(
                        (candidate) =>
                            candidate.id === id &&
                            candidate.organizationId === organizationId
                    )
                    if (row === undefined) return null
                    row.status = patch.status
                    row.cutoff = patch.cutoff
                    row.eligible = patch.eligible
                    row.eligibleBytes = patch.eligibleBytes
                    row.deleted = patch.deleted
                    row.archived = patch.archived
                    row.batches = patch.batches
                    row.checkpoint = patch.checkpoint
                    row.error = patch.error
                    row.refusalCode = patch.refusalCode
                    row.dependency = patch.dependency
                    if (patch.notChecked !== undefined) {
                        row.notChecked = [...patch.notChecked]
                    }
                    row.finishedAt = patch.finishedAt
                    return cloneRun(row)
                }),
            listRuns: (organizationId, query) =>
                Effect.sync(() =>
                    this.runs
                        .filter(
                            (row) =>
                                row.organizationId === organizationId &&
                                (query.policyId === undefined ||
                                    row.policyId === query.policyId)
                        )
                        .slice()
                        .sort(
                            (a, b) =>
                                b.startedAt.getTime() - a.startedAt.getTime() ||
                                b.id.localeCompare(a.id)
                        )
                        .slice(0, query.limit)
                        .map(cloneRun)
                ),
            claimLease: (input) =>
                Effect.sync(() => {
                    const existing = this.states.get(input.scopeKey)
                    const leaseOwner = existing?.leaseOwner
                    const leaseExpiresAt = existing?.leaseExpiresAt
                    const free =
                        leaseOwner === undefined ||
                        leaseOwner === null ||
                        leaseExpiresAt === undefined ||
                        leaseExpiresAt === null ||
                        leaseExpiresAt.getTime() <= input.now.getTime()
                    if (!free) return null
                    if (existing === undefined) {
                        const row: RuntimeLogRetentionStateRow = {
                            scopeKey: input.scopeKey,
                            organizationId: input.organizationId,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            leaseOwner: input.owner,
                            leaseExpiresAt: input.leaseExpiresAt,
                            cursorOccurredAt: null,
                            cursorId: null,
                            updatedAt: input.now,
                        }
                        this.states.set(input.scopeKey, row)
                        return cloneState(row)
                    }
                    existing.leaseOwner = input.owner
                    existing.leaseExpiresAt = input.leaseExpiresAt
                    existing.updatedAt = input.now
                    return cloneState(existing)
                }),
            getState: (scopeKey) =>
                Effect.sync(() => {
                    const row = this.states.get(scopeKey)
                    return row === undefined ? null : cloneState(row)
                }),
            releaseLease: (input) =>
                Effect.sync(() => {
                    const row = this.states.get(input.scopeKey)
                    if (row?.leaseOwner !== input.owner) {
                        return
                    }
                    row.leaseOwner = null
                    row.leaseExpiresAt = null
                    row.updatedAt = input.now
                }),
            renewLease: (input) =>
                Effect.sync(() => {
                    this.renewLeaseCalls += 1
                    const row = this.states.get(input.scopeKey)
                    this.onRenewLease?.(row)
                    if (
                        row?.leaseOwner !== input.owner ||
                        row.leaseExpiresAt === null ||
                        row.leaseExpiresAt.getTime() <= input.now.getTime()
                    ) {
                        return null
                    }
                    row.leaseExpiresAt = input.leaseExpiresAt
                    row.updatedAt = input.now
                    return cloneState(row)
                }),
            writeCheckpoint: (input) =>
                Effect.sync(() => {
                    this.writeCheckpointCalls += 1
                    const row = this.states.get(input.scopeKey)
                    this.onWriteCheckpoint?.(row)
                    if (
                        row?.leaseOwner !== input.owner ||
                        row.leaseExpiresAt === null ||
                        row.leaseExpiresAt.getTime() <= input.now.getTime()
                    ) {
                        return null
                    }
                    row.cursorOccurredAt = input.cursorOccurredAt
                    row.cursorId = input.cursorId
                    row.updatedAt = input.now
                    return cloneState(row)
                }),
            clearCheckpoint: (input) =>
                Effect.sync(() => {
                    const row = this.states.get(input.scopeKey)
                    if (
                        row?.leaseOwner !== input.owner ||
                        row.leaseExpiresAt === null ||
                        row.leaseExpiresAt.getTime() <= input.now.getTime()
                    ) {
                        return null
                    }
                    row.cursorOccurredAt = null
                    row.cursorId = null
                    row.updatedAt = input.now
                    return cloneState(row)
                }),
            selectBatch: (input) =>
                Effect.sync(() => {
                    const matches = this.logs
                        .filter(
                            (row) =>
                                matchesRetentionScope(row, input.policyScope) &&
                                !excludedByNarrowerPolicy(
                                    row,
                                    input.exclusions
                                ) &&
                                (input.cutoff === null ||
                                    isStrictlyOlderThan(
                                        row.occurredAt,
                                        input.cutoff
                                    )) &&
                                (input.cursor === null ||
                                    row.occurredAt.getTime() >
                                        input.cursor.occurredAt.getTime() ||
                                    (row.occurredAt.getTime() ===
                                        input.cursor.occurredAt.getTime() &&
                                        row.id > input.cursor.id))
                        )
                        .slice()
                        .sort(
                            (a, b) =>
                                a.occurredAt.getTime() -
                                    b.occurredAt.getTime() ||
                                a.id.localeCompare(b.id)
                        )
                    return {
                        rows: matches.slice(0, input.limit),
                        hasMore: matches.length > input.limit,
                    }
                }),
            deleteBatch: (input) =>
                Effect.sync(() => {
                    if (input.ids.length === 0) return { deleted: 0 }
                    this.events.push(`delete:${String(input.ids.length)}`)
                    this.deleteBatches.push({
                        cutoff: input.cutoff,
                        ids: [...input.ids],
                    })
                    const ids = new Set(input.ids)
                    let deleted = 0
                    for (
                        let index = this.logs.length - 1;
                        index >= 0;
                        index -= 1
                    ) {
                        const row = this.logs[index]
                        if (row === undefined) continue
                        if (!ids.has(row.id)) continue
                        if (
                            !matchesRetentionScope(row, input.policyScope) ||
                            excludedByNarrowerPolicy(row, input.exclusions) ||
                            (input.cutoff !== null &&
                                !isStrictlyOlderThan(
                                    row.occurredAt,
                                    input.cutoff
                                ))
                        ) {
                            continue
                        }
                        this.logs.splice(index, 1)
                        deleted += 1
                    }
                    return { deleted }
                }),
            measureScope: (input) =>
                Effect.sync(() => {
                    if (this.measureScopeDefect !== null) {
                        throw this.measureScopeDefect
                    }
                    const rows = this.logs.filter(
                        (row) =>
                            matchesRetentionScope(row, input.policyScope) &&
                            !excludedByNarrowerPolicy(row, input.exclusions)
                    )
                    return {
                        entries: rows.length,
                        bytes: rows.reduce(
                            (total, row) =>
                                total + Buffer.byteLength(row.message, 'utf8'),
                            0
                        ),
                    }
                }),
            estimateAgeEligible: (input) =>
                Effect.sync(() => {
                    const rows = this.logs.filter(
                        (row) =>
                            matchesRetentionScope(row, input.policyScope) &&
                            !excludedByNarrowerPolicy(row, input.exclusions) &&
                            isStrictlyOlderThan(row.occurredAt, input.cutoff)
                    )
                    return {
                        entries: rows.length,
                        bytes: rows.reduce(
                            (total, row) =>
                                total + Buffer.byteLength(row.message, 'utf8'),
                            0
                        ),
                    }
                }),
        }
    }
}

export class FakeRuntimeLogArchive {
    readonly events: string[]
    readonly appended: RuntimeLogArchiveRecord[][] = []
    available = true
    detail = 'RUNTIME_LOG_ARCHIVE_DIR is not set.'
    manualPath =
        'Set RUNTIME_LOG_ARCHIVE_DIR to a writable directory and rerun enforcement, or disable archiveBeforeDelete on the policy.'
    failOnWriteCall: number | null = null
    statusCalls = 0
    writeCalls = 0

    constructor(events: string[] = []) {
        this.events = events
    }

    shape(): RuntimeLogArchivePortShape {
        return {
            status: () =>
                Effect.sync(() => {
                    this.statusCalls += 1
                    return {
                        available: this.available,
                        dependency: 'runtime-log-archive-sink',
                        manualPath: this.manualPath,
                        detail: this.detail,
                    }
                }),
            append: (records) =>
                Effect.suspend(() => {
                    this.writeCalls += 1
                    this.events.push(`archive:${String(records.length)}`)
                    if (
                        this.failOnWriteCall !== null &&
                        this.writeCalls === this.failOnWriteCall
                    ) {
                        return Effect.fail(
                            new RuntimeLogArchiveFailure(
                                'write_failed',
                                'archive disk full'
                            )
                        )
                    }
                    this.appended.push([...records])
                    return Effect.succeed({ appended: records.length })
                }),
        }
    }
}
