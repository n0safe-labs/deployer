import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
    PlatformAuditEvent,
    PlatformAuditLegalHoldsQuery,
    PlatformAuditListQuery,
    PlatformAuditVerifyQuery,
} from '@deployer/bff-contracts'
import type {
    AuditLegalHoldRow,
    RetentionEnforcementRunRow,
    RetentionPolicyRow,
} from '@deployer/schema/global/platform/retention'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditLegalHoldForbiddenError } from '../platform-audit.legal-hold-forbidden.error'
import { PlatformAuditLegalHoldReleasedError } from '../platform-audit.legal-hold-released.error'
import { PlatformAuditPruneUnconfirmedError } from '../platform-audit.prune-unconfirmed.error'
import { PlatformAuditRetentionUnavailableError } from '../platform-audit.retention-unavailable.error'
import {
    PlatformAuditRetentionRepository,
    type LegalHoldCreate,
    type LegalHoldVisibility,
    type PlatformAuditRetentionRepositoryShape,
    type RetentionPolicyUpsert,
    type RetentionRunRecord,
} from '../repositories/platform-audit-retention.repository'
import {
    PlatformAuditRepository,
    type PlatformAuditCheckpointRow,
    type PlatformAuditRepositoryShape,
    type PlatformAuditRow,
    type NewPlatformAuditRow,
    type PruneInput,
} from '../repositories/platform-audit.repository'

import { hashPlatformAuditCheckpoint } from './platform-audit.hash'
import { holdCoversEvent } from './platform-audit.holds'
import {
    PLATFORM_AUDIT_RETENTION_ENV,
    readPlatformAuditRetentionConfig,
} from './platform-audit.retention'
import {
    PlatformAuditService,
    type PlatformAuditEventInput,
} from './platform-audit.service'

/** A repository with the same append/list/window contract, held in memory for the chain tests. */
class MemoryPlatformAuditRepository implements PlatformAuditRepositoryShape {
    readonly rows: PlatformAuditRow[] = []
    readonly checkpointRows: PlatformAuditCheckpointRow[] = []
    readonly holds: AuditLegalHoldRow[] = []
    lastListQuery: PlatformAuditListQuery | null = null
    private nextCheckpointId = 1

    append(
        build: (prevHash: string | null) => NewPlatformAuditRow
    ): ReturnType<PlatformAuditRepositoryShape['append']> {
        return Effect.sync(() => {
            const previous = this.rows[this.rows.length - 1]
            const next = build(previous?.hash ?? null)
            const row = {
                id: (previous?.id ?? 0) + 1,
                occurredAt: next.occurredAt ?? new Date(),
                actorUserId: next.actorUserId ?? null,
                actorLabel: next.actorLabel,
                action: next.action,
                resourceType: next.resourceType,
                resourceId: next.resourceId ?? null,
                organizationId: next.organizationId ?? null,
                projectId: next.projectId ?? null,
                serviceId: next.serviceId ?? null,
                summary: next.summary,
                metadata: next.metadata ?? {},
                ip: next.ip ?? null,
                userAgent: next.userAgent ?? null,
                correlationId: next.correlationId ?? null,
                requestId: next.requestId ?? null,
                traceparent: next.traceparent ?? null,
                prevHash: next.prevHash ?? null,
                hash: typeof next.hash === 'string' ? next.hash : '',
            } satisfies PlatformAuditRow
            this.rows.push(row)
            return row
        })
    }

    list(
        query: PlatformAuditListQuery
    ): ReturnType<PlatformAuditRepositoryShape['list']> {
        this.lastListQuery = query
        return Effect.sync(() => {
            const text = query.text?.toLowerCase() ?? ''
            const matching = this.rows
                .filter(
                    (row) =>
                        query.beforeId === undefined || row.id < query.beforeId
                )
                .filter(
                    (row) =>
                        query.action === undefined ||
                        query.action === '' ||
                        row.action === query.action
                )
                .filter(
                    (row) =>
                        query.actorUserId === undefined ||
                        query.actorUserId === '' ||
                        row.actorUserId === query.actorUserId
                )
                .filter(
                    (row) =>
                        query.resourceType === undefined ||
                        query.resourceType === '' ||
                        row.resourceType === query.resourceType
                )
                .filter(
                    (row) =>
                        query.projectId === undefined ||
                        query.projectId === '' ||
                        row.projectId === query.projectId
                )
                .filter(
                    (row) =>
                        query.serviceId === undefined ||
                        query.serviceId === '' ||
                        row.serviceId === query.serviceId
                )
                .filter(
                    (row) =>
                        query.correlationId === undefined ||
                        query.correlationId === '' ||
                        row.correlationId === query.correlationId
                )
                .filter(
                    (row) =>
                        query.requestId === undefined ||
                        query.requestId === '' ||
                        row.requestId === query.requestId
                )
                .filter(
                    (row) =>
                        query.traceparent === undefined ||
                        query.traceparent === '' ||
                        row.traceparent === query.traceparent
                )
                .filter(
                    (row) =>
                        text === '' ||
                        `${row.action} ${row.actorLabel} ${row.summary} ${row.resourceId ?? ''}`
                            .toLowerCase()
                            .includes(text)
                )
                .sort((a, b) => b.id - a.id)
            const hasMore = matching.length > query.limit
            return {
                rows: matching.slice(0, query.limit),
                hasMore,
            }
        })
    }

    exportRows(input: {
        query: Omit<PlatformAuditListQuery, 'beforeId' | 'limit'>
        limit: number
    }): ReturnType<PlatformAuditRepositoryShape['exportRows']> {
        return Effect.sync(() => {
            const text = input.query.text?.toLowerCase() ?? ''
            const matching = this.rows
                .filter(
                    (row) =>
                        input.query.action === undefined ||
                        input.query.action === '' ||
                        row.action === input.query.action
                )
                .filter(
                    (row) =>
                        input.query.actorUserId === undefined ||
                        input.query.actorUserId === '' ||
                        row.actorUserId === input.query.actorUserId
                )
                .filter(
                    (row) =>
                        input.query.resourceType === undefined ||
                        input.query.resourceType === '' ||
                        row.resourceType === input.query.resourceType
                )
                .filter(
                    (row) =>
                        input.query.projectId === undefined ||
                        input.query.projectId === '' ||
                        row.projectId === input.query.projectId
                )
                .filter(
                    (row) =>
                        input.query.serviceId === undefined ||
                        input.query.serviceId === '' ||
                        row.serviceId === input.query.serviceId
                )
                .filter(
                    (row) =>
                        input.query.correlationId === undefined ||
                        input.query.correlationId === '' ||
                        row.correlationId === input.query.correlationId
                )
                .filter(
                    (row) =>
                        input.query.requestId === undefined ||
                        input.query.requestId === '' ||
                        row.requestId === input.query.requestId
                )
                .filter(
                    (row) =>
                        input.query.traceparent === undefined ||
                        input.query.traceparent === '' ||
                        row.traceparent === input.query.traceparent
                )
                .filter(
                    (row) =>
                        text === '' ||
                        `${row.action} ${row.actorLabel} ${row.summary} ${row.resourceId ?? ''}`
                            .toLowerCase()
                            .includes(text)
                )
                .sort((a, b) => a.id - b.id)
            return {
                rows: matching.slice(0, input.limit),
                truncated: matching.length > input.limit,
            }
        })
    }

    window(input: {
        fromId?: number
        toId?: number
        limit: number
    }): ReturnType<PlatformAuditRepositoryShape['window']> {
        return Effect.sync(() => {
            const ascending = [...this.rows].sort((a, b) => a.id - b.id)
            const bounded = ascending.filter(
                (row) =>
                    (input.fromId === undefined || row.id >= input.fromId) &&
                    (input.toId === undefined || row.id <= input.toId)
            )
            const rows =
                input.fromId === undefined
                    ? bounded.slice(-input.limit)
                    : bounded.slice(0, input.limit)
            const first = rows[0]
            const predecessor =
                first === undefined
                    ? null
                    : (ascending.filter((row) => row.id < first.id).at(-1)
                          ?.hash ?? null)
            return { rows, predecessorHash: predecessor }
        })
    }

    stats(): ReturnType<PlatformAuditRepositoryShape['stats']> {
        return Effect.sync(() => {
            const oldest = this.rows[0]
            const newest = this.rows[this.rows.length - 1]
            const boundary = (row: PlatformAuditRow | undefined) =>
                row === undefined
                    ? null
                    : {
                          id: row.id,
                          occurredAt: row.occurredAt,
                          prevHash: row.prevHash,
                          hash: row.hash,
                      }
            return {
                eventCount: this.rows.length,
                oldest: boundary(oldest),
                newest: boundary(newest),
                checkpointCount: this.checkpointRows.length,
                latestCheckpoint:
                    this.checkpointRows[this.checkpointRows.length - 1] ?? null,
            }
        })
    }

    checkpoints(
        limit: number
    ): ReturnType<PlatformAuditRepositoryShape['checkpoints']> {
        return Effect.sync(() => {
            const capped = Math.max(1, Math.trunc(limit))
            return {
                rows: this.checkpointRows.slice(-capped),
                hasOlder: this.checkpointRows.length > capped,
            }
        })
    }

    latestActivityByActor(
        userIds: readonly string[]
    ): ReturnType<PlatformAuditRepositoryShape['latestActivityByActor']> {
        return Effect.sync(() => {
            const wanted = new Set(userIds)
            const latest = new Map<string, Date>()
            for (const row of this.rows) {
                if (row.actorUserId === null || !wanted.has(row.actorUserId)) {
                    continue
                }
                const current = latest.get(row.actorUserId)
                if (current === undefined || row.occurredAt > current) {
                    latest.set(row.actorUserId, row.occurredAt)
                }
            }
            return latest
        })
    }

    prune(
        input: PruneInput
    ): ReturnType<PlatformAuditRepositoryShape['prune']> {
        return Effect.sync(() => {
            const rowCap = Math.max(1, Math.trunc(input.rowCap))
            const cutoff = input.cutoff.getTime()
            const ordered = [...this.rows].sort((a, b) => a.id - b.id)
            // Mirror the SQL: only the id-ordered prefix that is older than the cutoff.
            const firstRetained = ordered.find(
                (row) => row.occurredAt.getTime() >= cutoff
            )
            const bound = firstRetained?.id ?? Number.POSITIVE_INFINITY
            const prefix = ordered.filter(
                (row) => row.occurredAt.getTime() < cutoff && row.id < bound
            )
            const isHeld = (row: PlatformAuditRow) =>
                this.holds.some((hold) =>
                    holdCoversEvent(hold, {
                        scope: 'platform_audit',
                        actorUserId: row.actorUserId,
                        resourceType: row.resourceType,
                        resourceId: row.resourceId,
                        projectId: row.projectId,
                        occurredAt: row.occurredAt,
                    })
                )
            const firstHeldIndex = prefix.findIndex(isHeld)
            const beforeHold =
                firstHeldIndex === -1 ? prefix : prefix.slice(0, firstHeldIndex)
            const batch = beforeHold.slice(0, rowCap)
            const eligible = prefix.length
            const truncated = eligible > rowCap
            const blockedByHold =
                firstHeldIndex !== -1 && batch.length >= beforeHold.length
                    ? eligible - beforeHold.length
                    : 0
            const previousCheckpointHash =
                this.checkpointRows[this.checkpointRows.length - 1]
                    ?.checkpointHash ?? null
            const last = batch[batch.length - 1]
            const draft =
                last === undefined
                    ? null
                    : input.buildCheckpoint({
                          cutoff: input.cutoff,
                          lastPrunedId: last.id,
                          lastPrunedHash: last.hash,
                          prunedCount: batch.length,
                          previousCheckpointHash,
                      })

            if (input.dryRun) {
                return {
                    eligible,
                    deleted: 0,
                    blockedByHold,
                    truncated,
                    skippedByLock: false,
                    checkpoint: null,
                    preview: draft,
                }
            }
            if (draft === null) {
                return {
                    eligible,
                    deleted: 0,
                    blockedByHold,
                    truncated,
                    skippedByLock: false,
                    checkpoint: null,
                    preview: null,
                }
            }

            const deletedIds = new Set(batch.map((row) => row.id))
            for (let index = this.rows.length - 1; index >= 0; index -= 1) {
                const row = this.rows[index]
                if (row !== undefined && deletedIds.has(row.id)) {
                    this.rows.splice(index, 1)
                }
            }
            const written: PlatformAuditCheckpointRow = {
                id: this.nextCheckpointId,
                createdAt: new Date('2026-12-07T12:00:00.000Z'),
                ...draft,
            }
            this.nextCheckpointId += 1
            this.checkpointRows.push(written)
            return {
                eligible,
                deleted: batch.length,
                blockedByHold,
                truncated,
                skippedByLock: false,
                checkpoint: written,
                preview: null,
            }
        })
    }
}

/** The policy/hold/run ledger the service reads; in memory so no database is opened. */
class MemoryPlatformAuditRetentionRepository implements PlatformAuditRetentionRepositoryShape {
    policyRow: RetentionPolicyRow | null = null
    readonly runRows: RetentionEnforcementRunRow[] = []
    lastListHoldsVisibility: LegalHoldVisibility | undefined
    private nextRunId = 1

    constructor(readonly holds: AuditLegalHoldRow[] = []) {}

    policy(): ReturnType<PlatformAuditRetentionRepositoryShape['policy']> {
        return Effect.sync(() =>
            this.policyRow?.scope === 'platform_audit' ? this.policyRow : null
        )
    }

    listPolicies(): ReturnType<
        PlatformAuditRetentionRepositoryShape['listPolicies']
    > {
        return Effect.sync(() =>
            this.policyRow === null ? [] : [this.policyRow]
        )
    }

    upsertPolicy(
        input: RetentionPolicyUpsert
    ): ReturnType<PlatformAuditRetentionRepositoryShape['upsertPolicy']> {
        return Effect.sync(() => {
            const now = new Date('2026-12-07T12:00:00.000Z')
            const row: RetentionPolicyRow = {
                id: this.policyRow?.id ?? randomUUID(),
                scope: input.scope,
                enabled: input.enabled,
                retentionDays: input.retentionDays,
                retentionHours: input.retentionHours ?? null,
                maxRows: input.maxRows,
                updatedBy: input.updatedBy,
                createdAt: this.policyRow?.createdAt ?? now,
                updatedAt: now,
            }
            this.policyRow = row
            return row
        })
    }

    listHolds(
        query: PlatformAuditLegalHoldsQuery,
        visibility?: LegalHoldVisibility
    ): ReturnType<PlatformAuditRetentionRepositoryShape['listHolds']> {
        this.lastListHoldsVisibility = visibility
        return Effect.sync(() => {
            const visible = (hold: AuditLegalHoldRow): boolean =>
                visibility === undefined ||
                visibility.platformAdmin ||
                hold.organizationId === null ||
                visibility.organizationIds.includes(hold.organizationId)
            return this.holds
                .filter(
                    (hold) =>
                        visible(hold) &&
                        (query.organizationId === undefined ||
                            hold.organizationId === query.organizationId) &&
                        (query.scope === undefined ||
                            hold.scope === query.scope) &&
                        (query.active === undefined ||
                            (hold.status === 'active') === query.active)
                )
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                .slice(0, 500)
        })
    }

    activeHolds(
        scope: 'platform_audit' | 'auth_audit'
    ): ReturnType<PlatformAuditRetentionRepositoryShape['activeHolds']> {
        return Effect.sync(() =>
            this.holds.filter(
                (hold) =>
                    hold.scope === scope &&
                    hold.status === 'active' &&
                    hold.releasedAt === null
            )
        )
    }

    createHold(
        input: LegalHoldCreate
    ): ReturnType<PlatformAuditRetentionRepositoryShape['createHold']> {
        return Effect.sync(() => {
            const row: AuditLegalHoldRow = {
                id: randomUUID(),
                organizationId: input.organizationId ?? null,
                scope: input.scope,
                actorUserId: input.actorUserId ?? null,
                resourceType: input.resourceType ?? null,
                resourceId: input.resourceId ?? null,
                projectId: input.projectId ?? null,
                windowFrom:
                    input.windowFrom === undefined
                        ? null
                        : new Date(input.windowFrom),
                windowTo:
                    input.windowTo === undefined
                        ? null
                        : new Date(input.windowTo),
                reason: input.reason,
                createdBy: input.createdBy,
                requestedBy: input.createdBy,
                approvedBy: null,
                approvedAt: null,
                rejectedBy: null,
                rejectedAt: null,
                rejectionReason: null,
                status: 'pending',
                releasedBy: null,
                releasedAt: null,
                createdAt: new Date('2026-12-07T12:00:00.000Z'),
            }
            this.holds.push(row)
            return row
        })
    }

    holdById(
        id: string
    ): ReturnType<PlatformAuditRetentionRepositoryShape['holdById']> {
        return Effect.sync(
            () => this.holds.find((hold) => hold.id === id) ?? null
        )
    }

    approveHold(input: {
        readonly id: string
        readonly approvedBy: string
        readonly approvedAt: Date
    }): ReturnType<PlatformAuditRetentionRepositoryShape['approveHold']> {
        return Effect.sync(() => {
            const row = this.holds.find(
                (hold) => hold.id === input.id && hold.status === 'pending'
            )
            if (row === undefined) return null
            row.status = 'active'
            row.approvedBy = input.approvedBy
            row.approvedAt = input.approvedAt
            return row
        })
    }

    rejectHold(input: {
        readonly id: string
        readonly rejectedBy: string
        readonly rejectedAt: Date
        readonly reason: string
    }): ReturnType<PlatformAuditRetentionRepositoryShape['rejectHold']> {
        return Effect.sync(() => {
            const row = this.holds.find(
                (hold) => hold.id === input.id && hold.status === 'pending'
            )
            if (row === undefined) return null
            row.status = 'rejected'
            row.rejectedBy = input.rejectedBy
            row.rejectedAt = input.rejectedAt
            row.rejectionReason = input.reason
            return row
        })
    }

    releaseHold(input: {
        readonly id: string
        readonly releasedBy: string
        readonly releasedAt: Date
    }): ReturnType<PlatformAuditRetentionRepositoryShape['releaseHold']> {
        return Effect.sync(() => {
            const row = this.holds.find(
                (hold) =>
                    hold.id === input.id &&
                    hold.status === 'active' &&
                    hold.releasedAt === null
            )
            if (row === undefined) return null
            row.status = 'released'
            row.releasedBy = input.releasedBy
            row.releasedAt = input.releasedAt
            return row
        })
    }

    pruneScope(_input: {
        readonly scope:
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
        readonly cutoff: Date
    }): ReturnType<PlatformAuditRetentionRepositoryShape['pruneScope']> {
        return Effect.succeed({ deleted: 0 })
    }

    countScopeBefore(_input: {
        readonly scope:
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
        readonly cutoff: Date
    }): ReturnType<PlatformAuditRetentionRepositoryShape['countScopeBefore']> {
        return Effect.succeed({ eligible: 0 })
    }

    latestRun(
        scope:
            | 'platform_audit'
            | 'auth_audit'
            | 'runtime_logs'
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
    ): ReturnType<PlatformAuditRetentionRepositoryShape['latestRun']> {
        return Effect.sync(
            () =>
                this.runRows.filter((run) => run.scope === scope).at(-1) ?? null
        )
    }

    latestFailedRun(
        scope:
            | 'platform_audit'
            | 'auth_audit'
            | 'runtime_logs'
            | 'metric_samples'
            | 'metric_rollups'
            | 'docker_activity'
            | 'request_events'
            | 'log_drain_deliveries'
    ): ReturnType<PlatformAuditRetentionRepositoryShape['latestFailedRun']> {
        return Effect.sync(
            () =>
                this.runRows
                    .filter(
                        (run) => run.scope === scope && run.status === 'failed'
                    )
                    .at(-1) ?? null
        )
    }

    recordRun(
        input: RetentionRunRecord
    ): ReturnType<PlatformAuditRetentionRepositoryShape['recordRun']> {
        return Effect.sync(() => {
            const row: RetentionEnforcementRunRow = {
                id: this.nextRunId,
                scope: input.scope,
                trigger: input.trigger,
                status: input.status,
                cutoff: input.cutoff,
                eligible: input.eligible,
                deleted: input.deleted,
                blockedByHold: input.blockedByHold,
                checkpointId: input.checkpointId,
                error: input.error,
                notChecked: [...(input.notChecked ?? [])],
                startedAt: input.startedAt,
                finishedAt: input.finishedAt,
            }
            this.nextRunId += 1
            this.runRows.push(row)
            return row
        })
    }
}

const event = (
    patch: Partial<PlatformAuditEventInput> = {}
): PlatformAuditEventInput => ({
    actorUserId: 'user-1',
    actorLabel: 'Ada Lovelace',
    action: 'service.create',
    resourceType: 'service',
    resourceId: 'svc-1',
    serviceId: 'svc-1',
    summary: 'Created a service',
    metadata: { method: 'POST', path: '/services', status: 200 },
    occurredAt: new Date('2026-12-03T10:00:00.000Z'),
    ...patch,
})

function harness(pruneRowCap?: number) {
    const repository = new MemoryPlatformAuditRepository()
    const retention = new MemoryPlatformAuditRetentionRepository(
        repository.holds
    )
    const service =
        pruneRowCap === undefined
            ? new PlatformAuditService.live()
            : new PlatformAuditService.live(pruneRowCap)
    const run = <A>(effect: Effect.Effect<A, unknown>) =>
        Effect.runPromise(effect)
    const provide = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | PlatformAuditRepository
            | PlatformAuditRetentionRepository
            | DatabasePort
        >
    ) =>
        run(
            effect.pipe(
                Effect.provideService(PlatformAuditRepository, repository),
                Effect.provideService(
                    PlatformAuditRetentionRepository,
                    retention
                ),
                Effect.provideService(DatabasePort, {
                    db: null as never,
                })
            )
        )
    return { repository, retention, service, provide }
}

const DAY_MS = 86_400_000
const oldInstant = (days = 100): Date => new Date(Date.now() - days * DAY_MS)
const ADMIN_ACTOR = {
    userId: 'admin-1',
    label: 'Ada Lovelace',
    role: 'admin',
} as const
const SECOND_ADMIN_ACTOR = {
    userId: 'admin-2',
    label: 'Grace Hopper',
    role: 'admin',
} as const

beforeEach(() => {
    vi.stubEnv(PLATFORM_AUDIT_RETENTION_ENV, undefined)
})

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('the platform audit hash chain', () => {
    it('links each event to the previous hash and verifies an intact window', async () => {
        const { repository, service, provide } = harness()

        const first = await provide(service.append(event()))
        const second = await provide(
            service.append(
                event({
                    action: 'service.update',
                    summary: 'Changed a service',
                })
            )
        )
        const third = await provide(
            service.append(
                event({
                    action: 'deploy.trigger',
                    resourceType: 'deployment',
                    resourceId: 'rel-1',
                    summary: 'Triggered a release',
                })
            )
        )

        expect(first.prevHash).toBeNull()
        expect(second.prevHash).toBe(first.hash)
        expect(third.prevHash).toBe(second.hash)
        expect(new Set([first.hash, second.hash, third.hash]).size).toBe(3)

        const verification = await provide(
            service.verify({ limit: 100 } satisfies PlatformAuditVerifyQuery)
        )
        expect(verification).toEqual({
            checked: 3,
            ok: true,
            broken: null,
        })
        expect(repository.rows).toHaveLength(3)
    })

    it('names the edited event when a stored field no longer matches its hash', async () => {
        const { repository, service, provide } = harness()
        await provide(
            service.append(
                event({ occurredAt: new Date('2026-12-03T10:00:00Z') })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'service.delete',
                    summary: 'Deleted a service',
                    occurredAt: new Date('2026-12-03T10:01:00Z'),
                })
            )
        )

        const stored = repository.rows[1]
        if (stored === undefined) throw new Error('expected a stored row')
        repository.rows[1] = { ...stored, summary: 'Rewritten by an attacker' }

        const verification = await provide(
            service.verify({ limit: 100 } satisfies PlatformAuditVerifyQuery)
        )

        expect(verification.ok).toBe(false)
        expect(verification.checked).toBe(2)
        expect(verification.broken).toEqual({
            id: stored.id,
            occurredAt: '2026-12-03T10:01:00.000Z',
            action: 'service.delete',
            reason: 'hash-mismatch',
        })
    })

    it('names the event after a deleted row: its prev_hash points into the gap', async () => {
        const { repository, service, provide } = harness()
        await provide(
            service.append(
                event({ occurredAt: new Date('2026-12-03T10:00:00Z') })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'service.update',
                    occurredAt: new Date('2026-12-03T10:01:00Z'),
                })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'service.delete',
                    occurredAt: new Date('2026-12-03T10:02:00Z'),
                })
            )
        )

        repository.rows.splice(1, 1)
        const verification = await provide(
            service.verify({ limit: 100 } satisfies PlatformAuditVerifyQuery)
        )

        expect(verification.ok).toBe(false)
        expect(verification.broken).toMatchObject({
            id: 3,
            action: 'service.delete',
            reason: 'prev-hash-mismatch',
        })
    })

    it('reports a missing chain start when the first scoped row claims a predecessor', async () => {
        const { repository, service, provide } = harness()
        await provide(service.append(event()))
        await provide(service.append(event({ action: 'service.update' })))

        repository.rows.splice(0, 1)
        const verification = await provide(
            service.verify({ limit: 100 } satisfies PlatformAuditVerifyQuery)
        )

        expect(verification.ok).toBe(false)
        expect(verification.broken).toMatchObject({
            id: 2,
            reason: 'missing-chain-start',
        })
    })
})

describe('the platform audit listing', () => {
    it('forwards every filter and pages with the id cursor', async () => {
        const { repository, service, provide } = harness()
        for (let index = 0; index < 4; index += 1) {
            await provide(
                service.append(
                    event({
                        action: index < 2 ? 'service.update' : 'deploy.trigger',
                        actorUserId: index === 0 ? 'user-2' : 'user-1',
                        resourceType: index < 2 ? 'service' : 'deployment',
                        serviceId: 'svc-1',
                        summary: `Event ${String(index)}`,
                        occurredAt: new Date(
                            `2026-12-03T10:0${String(index)}:00.000Z`
                        ),
                    })
                )
            )
        }

        const first = await provide(
            service.list({
                actorUserId: 'user-1',
                action: 'deploy.trigger',
                resourceType: 'deployment',
                serviceId: 'svc-1',
                text: 'Event',
                limit: 2,
            } satisfies PlatformAuditListQuery)
        )

        expect(repository.lastListQuery).toMatchObject({
            actorUserId: 'user-1',
            action: 'deploy.trigger',
            resourceType: 'deployment',
            serviceId: 'svc-1',
            text: 'Event',
            limit: 2,
        })
        // The fake applies the same filters; only the two deploy events belong to user-1.
        expect(first.items).toHaveLength(2)
        expect(first.hasMore).toBe(false)
        expect(first.nextCursor).toBeNull()
        expect(first.items.map((row) => row.id)).toEqual([4, 3])
    })

    it('continues older than nextCursor without repeating the boundary row', async () => {
        const { service, provide } = harness()
        for (let index = 0; index < 3; index += 1) {
            await provide(
                service.append(
                    event({
                        summary: `Event ${String(index)}`,
                        occurredAt: new Date(
                            `2026-12-03T10:0${String(index)}:00.000Z`
                        ),
                    })
                )
            )
        }

        const first = await provide(
            service.list({ limit: 2 } satisfies PlatformAuditListQuery)
        )
        expect(first.items.map((row) => row.id)).toEqual([3, 2])
        expect(first.nextCursor).toBe(2)
        expect(first.hasMore).toBe(true)

        const second = await provide(
            service.list({
                beforeId: first.nextCursor ?? undefined,
                limit: 2,
            } satisfies PlatformAuditListQuery)
        )
        expect(second.items.map((row) => row.id)).toEqual([1])
        expect(second.hasMore).toBe(false)
        expect(second.nextCursor).toBeNull()
    })
})

describe('the platform audit export', () => {
    it('renders NDJSON oldest-first with a chain manifest and the applied filters', async () => {
        const { service, provide } = harness()
        await provide(
            service.append(
                event({
                    summary: 'Created a service',
                    occurredAt: new Date('2026-12-03T10:00:00.000Z'),
                })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'service.update',
                    summary: 'Changed a service',
                    occurredAt: new Date('2026-12-03T10:01:00.000Z'),
                })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'deploy.trigger',
                    resourceType: 'deployment',
                    resourceId: 'rel-1',
                    serviceId: 'svc-1',
                    summary: 'Triggered a release',
                    occurredAt: new Date('2026-12-03T10:02:00.000Z'),
                })
            )
        )

        const exported = await provide(
            service.export({
                format: 'ndjson',
                action: 'service.update',
                limit: 100,
            })
        )

        expect(exported.filename).toMatch(/^platform-audit-.*\.ndjson$/)
        expect(exported.mediaType).toBe('application/x-ndjson; charset=utf-8')
        const lines = exported.text.trim().split('\n')
        expect(lines).toHaveLength(1)
        expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
            id: 2,
            action: 'service.update',
            summary: 'Changed a service',
        })
        expect(exported.manifest).toMatchObject({
            format: 'ndjson',
            count: 1,
            truncated: false,
            filters: { action: 'service.update' },
            first: { id: 2 },
            last: { id: 2 },
        })
        expect(exported.manifest.first?.hash).toHaveLength(64)
        expect(exported.manifest.last?.hash).toBe(exported.manifest.first?.hash)
    })

    it('escapes CSV cells, keeps the header and reports truncation', async () => {
        const { service, provide } = harness()
        await provide(
            service.append(
                event({
                    summary: 'Broke "quoted", comma\nand newline',
                })
            )
        )
        await provide(service.append(event({ action: 'service.update' })))

        const exported = await provide(
            service.export({ format: 'csv', limit: 1 })
        )

        expect(exported.filename).toMatch(/^platform-audit-.*\.csv$/)
        expect(exported.mediaType).toBe('text/csv; charset=utf-8')
        expect(exported.text.split('\r\n')[0]).toContain('hash')
        expect(exported.text).toContain(
            '"Broke ""quoted"", comma\nand newline"'
        )
        expect(exported.manifest).toMatchObject({
            format: 'csv',
            count: 1,
            truncated: true,
            first: { id: 1 },
            last: { id: 1 },
        })
    })

    it('returns an empty file with a null first/last when nothing matches', async () => {
        const { service, provide } = harness()
        const exported = await provide(
            service.export({ format: 'ndjson', action: 'missing', limit: 10 })
        )
        expect(exported.text).toBe('\n')
        expect(exported.manifest).toMatchObject({
            count: 0,
            truncated: false,
            first: null,
            last: null,
        })
    })
})

describe('platform audit correlation fields', () => {
    const TRACEPARENT =
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

    it('stores sanitized correlation fields without hashing them', async () => {
        const { repository, service, provide } = harness()
        const first = await provide(
            service.append(
                event({
                    correlationId: ' corr-1 ',
                    requestId: 'req-1',
                    traceparent: TRACEPARENT,
                })
            )
        )
        expect(first).toMatchObject({
            correlationId: 'corr-1',
            requestId: 'req-1',
            traceparent: TRACEPARENT,
        })
        const invalid = await provide(
            service.append(
                event({
                    action: 'service.update',
                    correlationId: 'corr-2',
                    requestId: 'req-2',
                    traceparent: 'not-a-traceparent',
                })
            )
        )
        expect(invalid.traceparent).toBeNull()
        expect(invalid.correlationId).toBe('corr-2')

        const stored = repository.rows[0]
        if (stored === undefined) throw new Error('expected a row')
        repository.rows[0] = { ...stored, correlationId: 'rewritten' }
        const verification = await provide(service.verify({ limit: 100 }))
        expect(verification).toMatchObject({ ok: true, broken: null })
    })

    it('filters list and export by correlation identifiers', async () => {
        const { service, provide } = harness()
        await provide(
            service.append(
                event({
                    summary: 'Correlated',
                    correlationId: 'corr-1',
                    requestId: 'req-1',
                    traceparent: TRACEPARENT,
                })
            )
        )
        await provide(
            service.append(
                event({ action: 'service.update', summary: 'Plain' })
            )
        )

        const byCorrelation = await provide(
            service.list({ correlationId: 'corr-1', limit: 50 })
        )
        expect(byCorrelation.items).toHaveLength(1)
        expect(byCorrelation.items[0]?.summary).toBe('Correlated')

        const byRequest = await provide(
            service.list({ requestId: 'req-1', limit: 50 })
        )
        expect(byRequest.items).toHaveLength(1)

        const byTrace = await provide(
            service.export({
                traceparent: TRACEPARENT,
                format: 'ndjson',
                limit: 10,
            })
        )
        expect(byTrace.manifest.count).toBe(1)
        expect(byTrace.text).toContain('"correlationId":"corr-1"')
    })
})

describe('the platform audit retention configuration', () => {
    const now = new Date('2026-12-07T12:00:00.000Z')

    it('is disabled when the variable is absent', () => {
        expect(readPlatformAuditRetentionConfig({}, now)).toEqual({
            enabled: false,
            usable: false,
            retentionDays: null,
            cutoff: null,
            configurationError: null,
        })
    })

    it('accepts both bounds and computes the exact cutoff', () => {
        expect(
            readPlatformAuditRetentionConfig(
                { [PLATFORM_AUDIT_RETENTION_ENV]: '7' },
                now
            )
        ).toEqual({
            enabled: true,
            usable: true,
            retentionDays: 7,
            cutoff: new Date('2026-11-30T12:00:00.000Z'),
            configurationError: null,
        })
        expect(
            readPlatformAuditRetentionConfig(
                { [PLATFORM_AUDIT_RETENTION_ENV]: '3650' },
                now
            )
        ).toMatchObject({ enabled: true, usable: true, retentionDays: 3650 })
    })

    it('reports an out-of-range value as enabled but unusable', () => {
        const tooSmall = readPlatformAuditRetentionConfig(
            { [PLATFORM_AUDIT_RETENTION_ENV]: '6' },
            now
        )
        expect(tooSmall).toMatchObject({
            enabled: true,
            usable: false,
            retentionDays: null,
            cutoff: null,
        })
        expect(tooSmall.configurationError).toContain('at least 7 days')

        const tooLarge = readPlatformAuditRetentionConfig(
            { [PLATFORM_AUDIT_RETENTION_ENV]: '3651' },
            now
        )
        expect(tooLarge).toMatchObject({
            enabled: true,
            usable: false,
            retentionDays: null,
        })
        expect(tooLarge.configurationError).toContain('at most 3650 days')
    })

    it('names a malformed or blank value instead of treating it as disabled', () => {
        for (const raw of ['abc', '7.5', '']) {
            const config = readPlatformAuditRetentionConfig(
                { [PLATFORM_AUDIT_RETENTION_ENV]: raw },
                now
            )
            expect(config.enabled).toBe(true)
            expect(config.usable).toBe(false)
            expect(config.retentionDays).toBeNull()
            expect(config.configurationError).toContain('whole number')
        }
    })

    it('trims the value before parsing it', () => {
        expect(
            readPlatformAuditRetentionConfig(
                { [PLATFORM_AUDIT_RETENTION_ENV]: ' 30 ' },
                now
            )
        ).toMatchObject({ usable: true, retentionDays: 30 })
    })
})

describe('the platform audit retention status', () => {
    it('reports a disabled policy with the stored window and no cutoff', async () => {
        const { service, provide } = harness()
        await provide(service.append(event({ occurredAt: oldInstant(100) })))
        await provide(service.append(event({ occurredAt: new Date() })))

        const status = await provide(service.retention())

        expect(status).toMatchObject({
            enabled: false,
            usable: false,
            retentionDays: null,
            minimumRetentionDays: 7,
            maximumRetentionDays: 3650,
            rowCap: 10_000,
            cutoff: null,
            configurationError: null,
            eventCount: 2,
            checkpointCount: 0,
            latestCheckpoint: null,
        })
        expect(status.oldest).toMatchObject({ id: 1 })
        expect(status.newest).toMatchObject({ id: 2 })
    })

    it('reports the cutoff and the newest checkpoint when retention is usable', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { service, provide } = harness()
        const old = await provide(
            service.append(event({ occurredAt: oldInstant(100) }))
        )
        const recent = await provide(
            service.append(event({ occurredAt: new Date() }))
        )
        const pruned = await provide(
            service.prune({ dryRun: false, confirm: true })
        )

        const status = await provide(service.retention())

        expect(status).toMatchObject({
            enabled: true,
            usable: true,
            retentionDays: 30,
            eventCount: 1,
            checkpointCount: 1,
            configurationError: null,
        })
        expect(status.oldest?.id).toBe(recent.id)
        expect(status.newest?.id).toBe(recent.id)
        expect(status.latestCheckpoint).toEqual(pruned.checkpoint)
        expect(status.cutoff).not.toBeNull()
        const expectedCutoff = Date.now() - 30 * DAY_MS
        expect(
            Math.abs(new Date(status.cutoff ?? '').getTime() - expectedCutoff)
        ).toBeLessThan(5_000)
        expect(old.id).toBe(1)
    })
})

describe('the platform audit prune', () => {
    it('defaults to a dry run: it previews the checkpoint and deletes nothing', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness()
        const old = await provide(
            service.append(event({ occurredAt: oldInstant(100) }))
        )
        const recent = await provide(
            service.append(event({ occurredAt: new Date() }))
        )

        const result = await provide(service.prune({}))

        expect(result).toMatchObject({
            dryRun: true,
            retentionDays: 30,
            deleted: 0,
            eligible: 1,
            truncated: false,
        })
        expect(result.checkpoint).toMatchObject({
            id: null,
            createdAt: null,
            lastPrunedId: old.id,
            lastPrunedHash: old.hash,
            prunedCount: 1,
            previousCheckpointHash: null,
        })
        expect(result.checkpoint?.checkpointHash).toBe(
            hashPlatformAuditCheckpoint({
                cutoff: new Date(result.cutoff),
                lastPrunedId: old.id,
                lastPrunedHash: old.hash,
                prunedCount: 1,
                previousCheckpointHash: null,
            })
        )
        expect(repository.rows.map((row) => row.id)).toEqual([
            old.id,
            recent.id,
        ])
        expect(repository.checkpointRows).toHaveLength(0)
    })

    it('refuses a real prune without confirm: true', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness()
        await provide(service.append(event({ occurredAt: oldInstant(100) })))
        await provide(service.append(event({ occurredAt: new Date() })))

        const failure = await provide(
            Effect.flip(service.prune({ dryRun: false }))
        )

        expect(failure).toBeInstanceOf(PlatformAuditPruneUnconfirmedError)
        expect(repository.rows).toHaveLength(2)
        expect(repository.checkpointRows).toHaveLength(0)
    })

    it('refuses any prune while retention is disabled', async () => {
        const { service, provide } = harness()
        await provide(service.append(event({ occurredAt: oldInstant(100) })))

        const failure = await provide(
            Effect.flip(service.prune({ dryRun: true }))
        )

        expect(failure).toBeInstanceOf(PlatformAuditRetentionUnavailableError)
        expect(failure.message).toContain('not configured')
    })

    it('deletes the prefix oldest-first, caps one call, and continues over calls', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness(2)
        const oldIds: number[] = []
        for (let index = 0; index < 5; index += 1) {
            const appended = await provide(
                service.append(
                    event({
                        occurredAt: oldInstant(100),
                        summary: `Old event ${String(index)}`,
                    })
                )
            )
            oldIds.push(appended.id)
        }
        const recent = await provide(
            service.append(
                event({ occurredAt: new Date(), summary: 'Recent event' })
            )
        )

        const first = await provide(
            service.prune({ dryRun: false, confirm: true })
        )
        expect(first).toMatchObject({
            dryRun: false,
            eligible: 5,
            deleted: 2,
            truncated: true,
        })
        expect(first.checkpoint).toMatchObject({
            lastPrunedId: oldIds[1],
            prunedCount: 2,
            previousCheckpointHash: null,
        })
        expect(first.checkpoint?.id).toBe(1)
        expect(first.checkpoint?.createdAt).not.toBeNull()

        const second = await provide(
            service.prune({ dryRun: false, confirm: true })
        )
        expect(second).toMatchObject({
            eligible: 3,
            deleted: 2,
            truncated: true,
        })
        expect(second.checkpoint).toMatchObject({
            lastPrunedId: oldIds[3],
            prunedCount: 2,
            previousCheckpointHash: first.checkpoint?.checkpointHash,
        })

        const third = await provide(
            service.prune({ dryRun: false, confirm: true })
        )
        expect(third).toMatchObject({
            eligible: 1,
            deleted: 1,
            truncated: false,
        })
        expect(third.checkpoint).toMatchObject({
            lastPrunedId: oldIds[4],
            prunedCount: 1,
            previousCheckpointHash: second.checkpoint?.checkpointHash,
        })

        for (const checkpoint of [
            first.checkpoint,
            second.checkpoint,
            third.checkpoint,
        ]) {
            if (checkpoint === null) throw new Error('expected a checkpoint')
            expect(checkpoint.checkpointHash).toBe(
                hashPlatformAuditCheckpoint({
                    cutoff: new Date(checkpoint.cutoff),
                    lastPrunedId: checkpoint.lastPrunedId,
                    lastPrunedHash: checkpoint.lastPrunedHash,
                    prunedCount: checkpoint.prunedCount,
                    previousCheckpointHash: checkpoint.previousCheckpointHash,
                })
            )
        }

        expect(repository.rows.map((row) => row.id)).toEqual([recent.id])
        expect(repository.checkpointRows).toHaveLength(3)

        const verification = await provide(service.verify({ limit: 100 }))
        expect(verification).toEqual({
            checked: 1,
            ok: true,
            broken: null,
        })

        const status = await provide(service.retention())
        expect(status.eventCount).toBe(1)
        expect(status.checkpointCount).toBe(3)
        expect(status.latestCheckpoint?.id).toBe(third.checkpoint?.id)
    })

    it('writes nothing when no event is older than the cutoff', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness()
        await provide(service.append(event({ occurredAt: new Date() })))

        const result = await provide(
            service.prune({ dryRun: false, confirm: true })
        )

        expect(result).toMatchObject({
            eligible: 0,
            deleted: 0,
            truncated: false,
            checkpoint: null,
        })
        expect(repository.checkpointRows).toHaveLength(0)
    })
})

describe('the platform audit verify checkpoint anchors', () => {
    async function prunedChain(pruneRowCap?: number) {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const chain = harness(pruneRowCap)
        const old: PlatformAuditEvent[] = []
        for (let index = 0; index < 3; index += 1) {
            const appended = await chain.provide(
                chain.service.append(
                    event({
                        occurredAt: oldInstant(100),
                        summary: `Old event ${String(index)}`,
                    })
                )
            )
            old.push(appended)
        }
        const recent = await chain.provide(
            chain.service.append(
                event({ occurredAt: new Date(), summary: 'Recent event' })
            )
        )
        const pruned = await chain.provide(
            chain.service.prune({ dryRun: false, confirm: true })
        )
        return { ...chain, old, recent, pruned }
    }

    it('accepts a retained first event anchored by the newest checkpoint', async () => {
        const { repository, service, provide, old, recent } =
            await prunedChain()

        const firstCheckpoint = repository.checkpointRows[0]
        expect(firstCheckpoint).toMatchObject({
            lastPrunedId: old[2]?.id,
            lastPrunedHash: old[2]?.hash,
            prunedCount: 3,
        })

        const verification = await provide(service.verify({ limit: 100 }))

        expect(verification).toEqual({
            checked: 1,
            ok: true,
            broken: null,
        })
        expect(repository.rows.map((row) => row.id)).toEqual([recent.id])
        expect(repository.rows[0]?.prevHash).toBe(
            firstCheckpoint?.lastPrunedHash
        )
    })

    it('reports checkpoint-hash-mismatch with the checkpoint id', async () => {
        const { repository, service, provide } = await prunedChain()
        const checkpoint = repository.checkpointRows[0]
        if (checkpoint === undefined) throw new Error('expected a checkpoint')
        repository.checkpointRows[0] = { ...checkpoint, prunedCount: 99 }

        const verification = await provide(service.verify({ limit: 100 }))

        expect(verification).toEqual({
            checked: 0,
            ok: false,
            broken: {
                id: checkpoint.id,
                occurredAt: checkpoint.createdAt.toISOString(),
                action: 'audit.prune',
                reason: 'checkpoint-hash-mismatch',
                checkpointId: checkpoint.id,
            },
        })
    })

    it('reports checkpoint-chain-mismatch when a valid checkpoint points at the wrong predecessor', async () => {
        const { repository, service, provide } = await prunedChain()
        const first = repository.checkpointRows[0]
        if (first === undefined) throw new Error('expected a checkpoint')
        const draft = {
            cutoff: new Date(first.cutoff),
            lastPrunedId: first.lastPrunedId + 1,
            lastPrunedHash: 'b'.repeat(64),
            prunedCount: 1,
            previousCheckpointHash: 'c'.repeat(64),
        }
        repository.checkpointRows.push({
            id: 2,
            createdAt: new Date('2026-12-07T12:05:00.000Z'),
            ...draft,
            checkpointHash: hashPlatformAuditCheckpoint(draft),
        })

        const verification = await provide(service.verify({ limit: 100 }))

        expect(verification.broken).toMatchObject({
            id: 2,
            reason: 'checkpoint-chain-mismatch',
            checkpointId: 2,
        })
        expect(verification.checked).toBe(0)
    })

    it('reports checkpoint-missing when the oldest loaded checkpoint claims a predecessor', async () => {
        const { repository, service, provide } = await prunedChain()
        const first = repository.checkpointRows[0]
        if (first === undefined) throw new Error('expected a checkpoint')
        const draft = {
            cutoff: new Date(first.cutoff),
            lastPrunedId: first.lastPrunedId,
            lastPrunedHash: first.lastPrunedHash,
            prunedCount: first.prunedCount,
            previousCheckpointHash: 'd'.repeat(64),
        }
        repository.checkpointRows[0] = {
            ...first,
            ...draft,
            checkpointHash: hashPlatformAuditCheckpoint(draft),
        }

        const verification = await provide(service.verify({ limit: 100 }))

        expect(verification.broken).toMatchObject({
            id: first.id,
            reason: 'checkpoint-missing',
            checkpointId: first.id,
        })
    })

    it('reports checkpoint-gap on the oldest retained event when no checkpoint anchors it', async () => {
        const { repository, service, provide, recent } = await prunedChain()
        const first = repository.checkpointRows[0]
        if (first === undefined) throw new Error('expected a checkpoint')
        const draft = {
            cutoff: new Date(first.cutoff),
            lastPrunedId: first.lastPrunedId,
            lastPrunedHash: '0'.repeat(64),
            prunedCount: first.prunedCount,
            previousCheckpointHash: first.previousCheckpointHash,
        }
        repository.checkpointRows[0] = {
            ...first,
            ...draft,
            checkpointHash: hashPlatformAuditCheckpoint(draft),
        }

        const verification = await provide(service.verify({ limit: 100 }))

        expect(verification).toMatchObject({
            checked: 0,
            ok: false,
            broken: {
                id: recent.id,
                reason: 'checkpoint-gap',
            },
        })
        expect(verification.broken?.checkpointId).toBeUndefined()
    })

    it('reports the edited retained event before blaming the checkpoint anchor', async () => {
        const { repository, service, provide, recent } = await prunedChain()
        const first = repository.rows[0]
        if (first === undefined) throw new Error('expected a retained row')
        repository.rows[0] = { ...first, prevHash: 'f'.repeat(64) }

        const verification = await provide(service.verify({ limit: 100 }))

        expect(verification).toEqual({
            checked: 1,
            ok: false,
            broken: {
                id: recent.id,
                occurredAt: recent.occurredAt,
                action: recent.action,
                reason: 'hash-mismatch',
            },
        })
    })

    it('bounds checkpoint loading by the verify limit and accepts an older prefix', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness(1)
        for (let index = 0; index < 3; index += 1) {
            await provide(
                service.append(
                    event({
                        occurredAt: oldInstant(100),
                        summary: `Old event ${String(index)}`,
                    })
                )
            )
        }
        const recent = await provide(
            service.append(
                event({ occurredAt: new Date(), summary: 'Recent event' })
            )
        )
        for (let index = 0; index < 3; index += 1) {
            await provide(service.prune({ dryRun: false, confirm: true }))
        }
        expect(repository.checkpointRows).toHaveLength(3)

        const verification = await provide(service.verify({ limit: 1 }))

        expect(verification).toEqual({
            checked: 1,
            ok: true,
            broken: null,
        })
        expect(repository.rows.map((row) => row.id)).toEqual([recent.id])
    })

    it('reports a chain mismatch when a truncated prefix claims to be genesis', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness(1)
        for (let index = 0; index < 3; index += 1) {
            await provide(
                service.append(event({ occurredAt: oldInstant(100) }))
            )
        }
        await provide(service.append(event({ occurredAt: new Date() })))
        for (let index = 0; index < 3; index += 1) {
            await provide(service.prune({ dryRun: false, confirm: true }))
        }
        const newest = repository.checkpointRows[2]
        if (newest === undefined) throw new Error('expected a checkpoint')
        const draft = {
            cutoff: new Date(newest.cutoff),
            lastPrunedId: newest.lastPrunedId,
            lastPrunedHash: newest.lastPrunedHash,
            prunedCount: newest.prunedCount,
            previousCheckpointHash: null,
        }
        repository.checkpointRows[2] = {
            ...newest,
            ...draft,
            checkpointHash: hashPlatformAuditCheckpoint(draft),
        }

        const verification = await provide(service.verify({ limit: 1 }))

        expect(verification.broken).toMatchObject({
            id: newest.id,
            reason: 'checkpoint-chain-mismatch',
            checkpointId: newest.id,
        })
    })
})

describe('the platform audit legal-hold prune', () => {
    it('stops at the first held row and reports what the hold blocked', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness()
        const first = await provide(
            service.append(event({ occurredAt: oldInstant(100) }))
        )
        const held = await provide(
            service.append(
                event({
                    occurredAt: oldInstant(90),
                    resourceId: 'svc-held',
                })
            )
        )
        const third = await provide(
            service.append(event({ occurredAt: oldInstant(80) }))
        )
        const recent = await provide(
            service.append(event({ occurredAt: new Date() }))
        )
        const requested = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    resourceType: 'service',
                    resourceId: 'svc-held',
                    reason: 'Litigation hold',
                },
                ADMIN_ACTOR
            )
        )
        await provide(
            service.approveHold(
                { id: requested.id, reason: 'Approved for matter' },
                SECOND_ADMIN_ACTOR
            )
        )

        const result = await provide(
            service.prune({ dryRun: false, confirm: true })
        )

        expect(result).toMatchObject({
            deleted: 1,
            eligible: 3,
            blockedByHold: 2,
            truncated: false,
        })
        expect(result.checkpoint).toMatchObject({
            lastPrunedId: first.id,
            prunedCount: 1,
        })
        // The held row and the rows after it remain, even though all three are
        // older than the cutoff: deleting around the hold would break the chain.
        expect(repository.rows.map((row) => row.id).slice(0, 3)).toEqual([
            held.id,
            third.id,
            recent.id,
        ])
        expect(repository.rows.some((row) => row.id === first.id)).toBe(false)
    })

    it('never deletes a held row, even with confirm: true on a later run', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness()
        await provide(
            service.append(
                event({
                    occurredAt: oldInstant(100),
                    resourceId: 'svc-held',
                })
            )
        )
        const later = await provide(
            service.append(event({ occurredAt: oldInstant(90) }))
        )
        const requested = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    resourceId: 'svc-held',
                    reason: 'Litigation hold',
                },
                ADMIN_ACTOR
            )
        )
        await provide(
            service.approveHold({ id: requested.id }, SECOND_ADMIN_ACTOR)
        )

        const first = await provide(
            service.prune({ dryRun: false, confirm: true })
        )
        const second = await provide(
            service.prune({ dryRun: false, confirm: true })
        )

        expect(first).toMatchObject({ deleted: 0, blockedByHold: 2 })
        expect(second).toMatchObject({ deleted: 0, blockedByHold: 2 })
        expect(repository.rows.map((row) => row.id).slice(0, 2)).toEqual([
            1,
            later.id,
        ])
        expect(
            repository.rows.some((row) => row.resourceId === 'svc-held')
        ).toBe(true)
    })

    it('reports an intact chain when a checkpoint ends just before a held row', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { service, provide } = harness()
        const first = await provide(
            service.append(event({ occurredAt: oldInstant(100) }))
        )
        await provide(
            service.append(
                event({
                    occurredAt: oldInstant(90),
                    resourceId: 'svc-held',
                })
            )
        )
        await provide(service.append(event({ occurredAt: new Date() })))
        const requested = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    resourceId: 'svc-held',
                    reason: 'Litigation hold',
                },
                ADMIN_ACTOR
            )
        )
        await provide(
            service.approveHold({ id: requested.id }, SECOND_ADMIN_ACTOR)
        )

        const pruned = await provide(
            service.prune({ dryRun: false, confirm: true })
        )
        expect(pruned.checkpoint?.lastPrunedId).toBe(first.id)

        const verification = await provide(service.verify({ limit: 1000 }))

        expect(verification).toMatchObject({ ok: true, broken: null })
    })
})

describe('the platform audit retention policy row', () => {
    const policyRow = (patch: Partial<RetentionPolicyRow> = {}) => {
        const now = new Date('2026-12-07T12:00:00.000Z')
        return {
            id: randomUUID(),
            scope: 'platform_audit' as const,
            enabled: true,
            retentionDays: 30,
            retentionHours: null,
            maxRows: null,
            updatedBy: null,
            createdAt: now,
            updatedAt: now,
            ...patch,
        }
    }

    it('wins over the environment when a row exists', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '90'
        const { retention, service, provide } = harness()
        retention.policyRow = policyRow()

        const status = await provide(service.retention())

        expect(status).toMatchObject({
            source: 'policy',
            enabled: true,
            usable: true,
            retentionDays: 30,
            maxRows: null,
            configurationError: null,
        })
    })

    it('surfaces an out-of-bounds stored value as a configuration error', async () => {
        const { retention, service, provide } = harness()
        retention.policyRow = policyRow({ retentionDays: 6 })

        const status = await provide(service.retention())

        expect(status).toMatchObject({
            source: 'policy',
            usable: false,
            retentionDays: null,
            cutoff: null,
        })
        expect(status.configurationError).toContain('at least 7 days')
    })

    it('writes a policy row and records the change', async () => {
        const { retention, service, provide } = harness()

        const written = await provide(
            service.updateRetention(
                {
                    scope: 'platform_audit',
                    enabled: true,
                    retentionDays: 45,
                },
                { userId: 'admin-1', label: 'Ada Lovelace' }
            )
        )

        expect(written).toMatchObject({
            scope: 'platform_audit',
            enabled: true,
            retentionDays: 45,
            maxRows: null,
            updatedBy: 'admin-1',
        })
        expect(retention.policyRow?.retentionDays).toBe(45)
        const status = await provide(service.retention())
        expect(status).toMatchObject({
            source: 'policy',
            retentionDays: 45,
        })
    })

    it('persists retentionHours for metric_samples and rejects it elsewhere', async () => {
        const { retention, service, provide } = harness()
        const actor = { userId: 'admin-1', label: 'Ada Lovelace' }

        const written = await provide(
            service.updateRetention(
                {
                    scope: 'metric_samples',
                    enabled: true,
                    retentionDays: 2,
                    retentionHours: 12,
                },
                actor
            )
        )
        expect(written).toMatchObject({
            scope: 'metric_samples',
            retentionDays: 2,
            retentionHours: 12,
            maxRows: null,
        })
        expect(retention.policyRow?.retentionHours).toBe(12)

        await expect(
            provide(
                service.updateRetention(
                    {
                        scope: 'metric_rollups',
                        enabled: true,
                        retentionDays: 30,
                        retentionHours: 12,
                    },
                    actor
                )
            )
        ).rejects.toThrow('retentionHours is only configurable')
    })

    it('requests, approves and releases a hold, recording every decision', async () => {
        const { repository, service, provide } = harness()

        const created = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    actorUserId: 'user-1',
                    reason: 'Litigation hold',
                },
                ADMIN_ACTOR
            )
        )
        expect(created).toMatchObject({
            scope: 'platform_audit',
            actorUserId: 'user-1',
            status: 'pending',
            active: false,
            requestedBy: 'admin-1',
            approvedBy: null,
        })

        const approved = await provide(
            service.approveHold(
                { id: created.id, reason: 'Approved for matter' },
                SECOND_ADMIN_ACTOR
            )
        )
        expect(approved).toMatchObject({
            status: 'active',
            active: true,
            approvedBy: 'admin-2',
        })
        expect(approved.approvedAt).not.toBeNull()

        const released = await provide(
            service.releaseHold(
                { id: created.id, reason: 'Matter closed' },
                ADMIN_ACTOR
            )
        )
        expect(released).toMatchObject({
            status: 'released',
            active: false,
            releasedBy: 'admin-1',
        })

        const actions = repository.rows.map((row) => row.action)
        expect(actions).toContain('legal-hold.requested')
        expect(actions).toContain('legal-hold.approved')
        expect(actions).toContain('legal-hold.released')
    })

    it('refuses self-approval and self-rejection', async () => {
        const { service, provide } = harness()
        const created = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    resourceId: 'svc-1',
                    reason: 'Litigation hold',
                },
                ADMIN_ACTOR
            )
        )
        await expect(
            provide(service.approveHold({ id: created.id }, ADMIN_ACTOR))
        ).rejects.toBeInstanceOf(PlatformAuditLegalHoldForbiddenError)
        await expect(
            provide(
                service.rejectHold(
                    { id: created.id, reason: 'Not valid' },
                    ADMIN_ACTOR
                )
            )
        ).rejects.toBeInstanceOf(PlatformAuditLegalHoldForbiddenError)
    })

    it('rejects a pending hold with a mandatory reason and records it', async () => {
        const { repository, service, provide } = harness()
        const created = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    resourceId: 'svc-1',
                    reason: 'Litigation hold',
                },
                ADMIN_ACTOR
            )
        )
        const rejected = await provide(
            service.rejectHold(
                { id: created.id, reason: 'No legal basis' },
                SECOND_ADMIN_ACTOR
            )
        )
        expect(rejected).toMatchObject({
            status: 'rejected',
            active: false,
            rejectedBy: 'admin-2',
            rejectionReason: 'No legal basis',
        })
        expect(repository.rows.map((row) => row.action)).toContain(
            'legal-hold.rejected'
        )
        await expect(
            provide(service.approveHold({ id: created.id }, SECOND_ADMIN_ACTOR))
        ).rejects.toThrow('Only a pending legal hold can be approved')
    })

    it('refuses to release a pending hold', async () => {
        const { service, provide } = harness()
        const created = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    resourceId: 'svc-1',
                    reason: 'Litigation hold',
                },
                ADMIN_ACTOR
            )
        )
        await expect(
            provide(
                service.releaseHold(
                    { id: created.id, reason: 'Matter closed' },
                    ADMIN_ACTOR
                )
            )
        ).rejects.toThrow('Only an active legal hold can be released')
    })

    it('scopes organization holds to members and hides other organizations', async () => {
        const { retention, service, provide } = harness()
        const orgAdmin = {
            ...ADMIN_ACTOR,
            organizationIds: ['org-a'],
        }
        const otherOrgAdmin = {
            ...SECOND_ADMIN_ACTOR,
            organizationIds: ['org-b'],
        }
        const otherOrgRequest = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    organizationId: 'org-b',
                    resourceId: 'svc-b',
                    reason: 'Org B matter',
                },
                otherOrgAdmin
            )
        )
        await expect(
            provide(
                service.createHold(
                    {
                        scope: 'platform_audit',
                        organizationId: 'org-b',
                        resourceId: 'svc-b2',
                        reason: 'Cross-org request',
                    },
                    orgAdmin
                )
            )
        ).rejects.toBeInstanceOf(PlatformAuditLegalHoldForbiddenError)

        const own = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    organizationId: 'org-a',
                    resourceId: 'svc-a',
                    reason: 'Org A matter',
                },
                orgAdmin
            )
        )
        const listed = await provide(service.holds({}, orgAdmin))
        expect(listed.items.map((item) => item.id)).toContain(own.id)
        expect(listed.items.map((item) => item.id)).not.toContain(
            otherOrgRequest.id
        )
        expect(retention.lastListHoldsVisibility).toEqual({
            platformAdmin: false,
            organizationIds: ['org-a'],
        })
        await expect(
            provide(service.approveHold({ id: otherOrgRequest.id }, orgAdmin))
        ).rejects.toBeInstanceOf(PlatformAuditLegalHoldForbiddenError)
        await expect(
            provide(
                service.releaseHold(
                    { id: otherOrgRequest.id, reason: 'Cross-org release' },
                    orgAdmin
                )
            )
        ).rejects.toBeInstanceOf(PlatformAuditLegalHoldForbiddenError)
    })

    it('applies hold visibility before the list limit and allows superAdmin across orgs', async () => {
        const { retention, service, provide } = harness()
        const base = new Date('2026-12-07T12:00:00.000Z')
        const seed = (organizationId: string, index: number) => ({
            id: randomUUID(),
            organizationId,
            scope: 'platform_audit' as const,
            actorUserId: null,
            resourceType: null,
            resourceId: `svc-${String(index)}`,
            projectId: null,
            windowFrom: null,
            windowTo: null,
            reason: 'Seeded hold',
            createdBy: 'admin-1',
            requestedBy: 'admin-1',
            approvedBy: 'admin-2',
            approvedAt: base,
            rejectedBy: null,
            rejectedAt: null,
            rejectionReason: null,
            status: 'active' as const,
            releasedBy: null,
            releasedAt: null,
            createdAt: new Date(base.getTime() + index),
        })
        for (let index = 0; index < 500; index += 1) {
            retention.holds.push(seed('org-b', index + 2))
        }
        const own = seed('org-a', 1)
        retention.holds.push(own)

        const orgAdmin = { ...ADMIN_ACTOR, organizationIds: ['org-a'] }
        const listed = await provide(service.holds({}, orgAdmin))
        expect(listed.items.map((item) => item.id)).toEqual([own.id])
        expect(retention.lastListHoldsVisibility).toEqual({
            platformAdmin: false,
            organizationIds: ['org-a'],
        })

        const superAdmin = {
            userId: 'root-1',
            label: 'Root',
            role: 'superAdmin',
            organizationIds: [],
        }
        const all = await provide(service.holds({}, superAdmin))
        expect(all.items).toHaveLength(500)
        expect(retention.lastListHoldsVisibility).toEqual({
            platformAdmin: true,
            organizationIds: [],
        })
    })

    it('does not let a pending hold block pruning', async () => {
        process.env[PLATFORM_AUDIT_RETENTION_ENV] = '30'
        const { repository, service, provide } = harness()
        await provide(
            service.append(
                event({
                    occurredAt: oldInstant(100),
                    resourceId: 'svc-held',
                })
            )
        )
        await provide(service.append(event({ occurredAt: new Date() })))
        await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    resourceId: 'svc-held',
                    reason: 'Pending only',
                },
                ADMIN_ACTOR
            )
        )
        const result = await provide(
            service.prune({ dryRun: false, confirm: true })
        )
        expect(result).toMatchObject({ deleted: 1, blockedByHold: 0 })
        expect(repository.rows.some((row) => row.id === 1)).toBe(false)
        expect(repository.rows).toHaveLength(2)
    })

    it('refuses a second release of the same hold', async () => {
        const { service, provide } = harness()
        const created = await provide(
            service.createHold(
                {
                    scope: 'platform_audit',
                    resourceId: 'svc-1',
                    reason: 'Litigation hold',
                },
                ADMIN_ACTOR
            )
        )
        await provide(
            service.approveHold({ id: created.id }, SECOND_ADMIN_ACTOR)
        )
        await provide(
            service.releaseHold(
                { id: created.id, reason: 'Matter closed' },
                ADMIN_ACTOR
            )
        )

        await expect(
            provide(
                service.releaseHold(
                    { id: created.id, reason: 'Again' },
                    ADMIN_ACTOR
                )
            )
        ).rejects.toBeInstanceOf(PlatformAuditLegalHoldReleasedError)
    })
})
