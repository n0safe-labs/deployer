import { Cause, Context, Effect } from 'effect'

import type {
    HeartbeatEvaluatorStatus,
    HeartbeatMonitor,
    HeartbeatMonitorCreated,
    HeartbeatMonitorDeleteResult,
    HeartbeatMonitorEvent,
    HeartbeatMonitorHistory,
    HeartbeatMonitorHistoryQuery,
    HeartbeatMonitorList,
    HeartbeatMonitorPing,
    HeartbeatMonitorRotated,
    HeartbeatMonitorTimeline,
    HeartbeatMonitorTimelineQuery,
    HeartbeatMonitorUpdate,
} from '@deployer/bff-contracts/modules/monitors'
import type { HeartbeatMonitorCreate } from '@deployer/bff-contracts/modules/monitors'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type {
    NotificationDispatcher,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'

import {
    HeartbeatNotificationPort,
    normalizeHeartbeatNotificationOutcome,
    type HeartbeatNotificationEvent,
    type HeartbeatNotificationOutcome,
    type HeartbeatNotificationPortRequirements,
    type HeartbeatNotificationPortShape,
} from '../heartbeat-notification.port'
import {
    HeartbeatMonitorInvalidError,
    HeartbeatMonitorNameTakenError,
    HeartbeatMonitorNotFoundError,
    HeartbeatMonitorStateConflictError,
} from '../monitoring.errors'
import {
    HeartbeatMonitorRepository,
    type HeartbeatMonitorEventRecord,
    type HeartbeatMonitorRecord,
    type HeartbeatPingRecord,
} from '../repositories/heartbeat-monitor.repository'
import {
    generateHeartbeatPingToken,
    hashHeartbeatPingToken,
    heartbeatPingUrl,
    heartbeatTokenHashMatches,
    isHeartbeatPingTokenShape,
    sanitizeHeartbeatPingSource,
    sanitizeHeartbeatPingUserAgent,
    validateHeartbeatMonitorValues,
} from '../rules/heartbeat.rules'

import type { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import type { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import type { HeartbeatNotificationLedgerRepository } from '../repositories/heartbeat-notification.repository'

export type HeartbeatMonitorRequirements =
    | HeartbeatMonitorRepository
    | HeartbeatNotificationPort
    | HeartbeatNotificationLedgerRepository
    | NotificationRepository
    | NotificationDispatcher
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

export type HeartbeatMonitorServiceOptions = {
    readonly now?: () => Date
}

export type HeartbeatPingHttpResult = {
    readonly httpStatus: number
    readonly body: Readonly<Record<string, unknown>>
}

export const HEARTBEAT_PING_REJECTED_STATUS = 404
export const HEARTBEAT_PING_REJECTED_BODY = {
    ok: false,
    code: 'heartbeat_ping_rejected',
    message: 'Ping token is invalid or no longer active.',
} as const
export const HEARTBEAT_PING_OK_BODY = { ok: true } as const
export const HEARTBEAT_PING_UNAVAILABLE_STATUS = 503
export const HEARTBEAT_PING_UNAVAILABLE_BODY = {
    ok: false,
    code: 'heartbeat_ping_unavailable',
    message: 'Heartbeat monitor storage is unavailable.',
} as const
export const HEARTBEAT_PING_RATE_LIMITED_STATUS = 429
export const HEARTBEAT_PING_RATE_LIMITED_BODY = {
    ok: false,
    code: 'heartbeat_ping_rate_limited',
    message: 'Too many pings for this monitor. Retry later.',
} as const

export type HeartbeatMonitorServiceShape = {
    readonly list: () => Effect.Effect<
        HeartbeatMonitorList,
        unknown,
        HeartbeatMonitorRequirements
    >
    readonly get: (
        id: string
    ) => Effect.Effect<HeartbeatMonitor, unknown, HeartbeatMonitorRequirements>
    readonly create: (
        userId: string,
        input: HeartbeatMonitorCreate
    ) => Effect.Effect<
        HeartbeatMonitorCreated,
        unknown,
        HeartbeatMonitorRequirements
    >
    readonly update: (
        userId: string,
        id: string,
        input: HeartbeatMonitorUpdate
    ) => Effect.Effect<HeartbeatMonitor, unknown, HeartbeatMonitorRequirements>
    readonly remove: (
        id: string
    ) => Effect.Effect<
        HeartbeatMonitorDeleteResult,
        unknown,
        HeartbeatMonitorRequirements
    >
    readonly pause: (
        userId: string,
        id: string
    ) => Effect.Effect<HeartbeatMonitor, unknown, HeartbeatMonitorRequirements>
    readonly resume: (
        userId: string,
        id: string
    ) => Effect.Effect<HeartbeatMonitor, unknown, HeartbeatMonitorRequirements>
    readonly revoke: (
        userId: string,
        id: string
    ) => Effect.Effect<HeartbeatMonitor, unknown, HeartbeatMonitorRequirements>
    readonly rotateToken: (
        userId: string,
        id: string
    ) => Effect.Effect<
        HeartbeatMonitorRotated,
        unknown,
        HeartbeatMonitorRequirements
    >
    readonly history: (
        id: string,
        query: HeartbeatMonitorHistoryQuery
    ) => Effect.Effect<
        HeartbeatMonitorHistory,
        unknown,
        HeartbeatMonitorRequirements
    >
    readonly timeline: (
        id: string,
        query: HeartbeatMonitorTimelineQuery
    ) => Effect.Effect<
        HeartbeatMonitorTimeline,
        unknown,
        HeartbeatMonitorRequirements
    >
    readonly status: () => Effect.Effect<
        HeartbeatEvaluatorStatus,
        unknown,
        HeartbeatMonitorRequirements
    >
    /**
     * Public ping. Never fails: invalid/unknown/deleted/paused/revoked all map
     * to the same generic 404 body; a storage failure maps to a typed 503.
     */
    readonly ping: (input: {
        readonly token: string
        readonly source?: string | null
        readonly userAgent?: string | null
        readonly receivedAt?: Date
    }) => Effect.Effect<
        HeartbeatPingHttpResult,
        never,
        HeartbeatMonitorRequirements
    >
}

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toMonitor = (row: HeartbeatMonitorRecord): HeartbeatMonitor => ({
    id: row.id,
    projectId: row.projectId,
    serviceId: row.serviceId,
    name: row.name,
    description: row.description ?? '',
    expectedIntervalSeconds: row.expectedIntervalSeconds,
    graceSeconds: row.graceSeconds,
    state: row.state,
    status: row.status,
    pausedAt: iso(row.pausedAt),
    revokedAt: iso(row.revokedAt),
    lastPingAt: iso(row.lastPingAt),
    lastStateChangedAt: iso(row.lastStateChangedAt),
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const toPing = (row: HeartbeatPingRecord): HeartbeatMonitorPing => ({
    id: row.id,
    monitorId: row.monitorId,
    receivedAt: row.receivedAt.toISOString(),
    source: row.source,
    userAgent: row.userAgent,
})

const toEvent = (row: HeartbeatMonitorEventRecord): HeartbeatMonitorEvent => ({
    id: row.id,
    monitorId: row.monitorId,
    kind: row.kind,
    previousState: row.previousState,
    nextState: row.nextState,
    occurredAt: row.occurredAt.toISOString(),
    detail: row.detail,
})

function causeText(cause: unknown): string {
    if (Cause.isCause(cause)) {
        const squashed = Cause.squash(cause)
        if (squashed !== cause) return causeText(squashed)
    }
    if (cause instanceof Error) return cause.message
    return String(cause)
}

function rejectedPing(): HeartbeatPingHttpResult {
    return {
        httpStatus: HEARTBEAT_PING_REJECTED_STATUS,
        body: HEARTBEAT_PING_REJECTED_BODY,
    }
}

function unavailablePing(): HeartbeatPingHttpResult {
    return {
        httpStatus: HEARTBEAT_PING_UNAVAILABLE_STATUS,
        body: HEARTBEAT_PING_UNAVAILABLE_BODY,
    }
}

function rateLimitedPing(): HeartbeatPingHttpResult {
    return {
        httpStatus: HEARTBEAT_PING_RATE_LIMITED_STATUS,
        body: HEARTBEAT_PING_RATE_LIMITED_BODY,
    }
}

function scopeOwnershipError(
    scope: {
        readonly projectExists: boolean
        readonly serviceExists: boolean
    },
    input: {
        readonly projectId: string | null
        readonly serviceId: string | null
    }
): HeartbeatMonitorInvalidError | null {
    if (input.projectId !== null && !scope.projectExists) {
        return new HeartbeatMonitorInvalidError({
            reason: 'Project not found in this organization.',
        })
    }
    if (input.serviceId !== null && !scope.serviceExists) {
        return new HeartbeatMonitorInvalidError({
            reason: 'Service not found in this organization.',
        })
    }
    return null
}

function notifySafely(
    port: HeartbeatNotificationPortShape,
    event: HeartbeatNotificationEvent
): Effect.Effect<
    HeartbeatNotificationOutcome,
    never,
    HeartbeatNotificationPortRequirements
> {
    return port.notify(event).pipe(
        Effect.catchCause((cause) =>
            Effect.succeed(
                normalizeHeartbeatNotificationOutcome({
                    status: 'refused',
                    reason: causeText(cause).slice(0, 500),
                })
            )
        )
    )
}

export class HeartbeatMonitorService extends Context.Service<
    HeartbeatMonitorService,
    HeartbeatMonitorServiceShape
>()('bff/HeartbeatMonitorService') {
    static readonly live = class HeartbeatMonitorServiceImpl implements HeartbeatMonitorServiceShape {
        constructor(
            private readonly options: HeartbeatMonitorServiceOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private notify(
            port: HeartbeatNotificationPortShape,
            event: HeartbeatNotificationEvent
        ): Effect.Effect<
            HeartbeatNotificationOutcome,
            never,
            HeartbeatNotificationPortRequirements
        > {
            return notifySafely(port, event)
        }

        list(): ReturnType<HeartbeatMonitorServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const rows = yield* repository.list()
                return {
                    items: rows.map(toMonitor),
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        get(id: string): ReturnType<HeartbeatMonitorServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                return toMonitor(row)
            })
        }

        create(
            userId: string,
            input: HeartbeatMonitorCreate
        ): ReturnType<HeartbeatMonitorServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const name = input.name.trim()
                const problem = validateHeartbeatMonitorValues({
                    name,
                    description: input.description,
                    expectedIntervalSeconds: input.expectedIntervalSeconds,
                    graceSeconds: input.graceSeconds,
                })
                if (problem !== null) {
                    return yield* new HeartbeatMonitorInvalidError({
                        reason: problem.reason,
                    })
                }
                if (input.projectId !== null || input.serviceId !== null) {
                    const scope = yield* repository.checkScopeOwnership({
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                    })
                    const scopeProblem = scopeOwnershipError(scope, {
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                    })
                    if (scopeProblem !== null) return yield* scopeProblem
                }
                const conflict = yield* repository.findByName(name)
                if (conflict !== null) {
                    return yield* new HeartbeatMonitorNameTakenError({ name })
                }
                const token = generateHeartbeatPingToken()
                const at = this.now()
                const row = yield* repository.insert(
                    {
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                        name,
                        description: input.description,
                        expectedIntervalSeconds: input.expectedIntervalSeconds,
                        graceSeconds: input.graceSeconds,
                        tokenHash: hashHeartbeatPingToken(token),
                        createdBy: userId,
                    },
                    {
                        kind: 'created',
                        previousState: null,
                        nextState: 'unknown',
                        occurredAt: at,
                        detail: {
                            name,
                            description: input.description,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            expectedIntervalSeconds:
                                input.expectedIntervalSeconds,
                            graceSeconds: input.graceSeconds,
                        },
                    }
                )
                if (row === null) {
                    return yield* new HeartbeatMonitorNameTakenError({ name })
                }
                return {
                    monitor: toMonitor(row),
                    ping: {
                        pingToken: token,
                        pingUrl: heartbeatPingUrl(token),
                        tokenShownOnce: true as const,
                    },
                }
            })
        }

        update(
            userId: string,
            id: string,
            input: HeartbeatMonitorUpdate
        ): ReturnType<HeartbeatMonitorServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                if (row.status === 'revoked') {
                    return yield* new HeartbeatMonitorStateConflictError({
                        monitorId: id,
                        status: row.status,
                        action: 'update',
                    })
                }
                const name =
                    input.name === undefined ? row.name : input.name.trim()
                const description = input.description ?? row.description ?? ''
                const expectedIntervalSeconds =
                    input.expectedIntervalSeconds ?? row.expectedIntervalSeconds
                const graceSeconds = input.graceSeconds ?? row.graceSeconds
                const problem = validateHeartbeatMonitorValues({
                    name,
                    description,
                    expectedIntervalSeconds,
                    graceSeconds,
                })
                if (problem !== null) {
                    return yield* new HeartbeatMonitorInvalidError({
                        reason: problem.reason,
                    })
                }
                const effectiveProjectId =
                    input.projectId === undefined
                        ? row.projectId
                        : input.projectId
                const effectiveServiceId =
                    input.serviceId === undefined
                        ? row.serviceId
                        : input.serviceId
                if (
                    effectiveProjectId !== null ||
                    effectiveServiceId !== null
                ) {
                    const scope = yield* repository.checkScopeOwnership({
                        projectId: effectiveProjectId,
                        serviceId: effectiveServiceId,
                    })
                    const scopeProblem = scopeOwnershipError(scope, {
                        projectId: effectiveProjectId,
                        serviceId: effectiveServiceId,
                    })
                    if (scopeProblem !== null) return yield* scopeProblem
                }
                if (name !== row.name) {
                    const existing = yield* repository.findByName(name)
                    if (existing !== null && existing.id !== id) {
                        return yield* new HeartbeatMonitorNameTakenError({
                            name,
                        })
                    }
                }
                const changedFields = (
                    [
                        'description',
                        'expectedIntervalSeconds',
                        'graceSeconds',
                        'name',
                        'projectId',
                        'serviceId',
                    ] as const
                ).filter((key) => input[key] !== undefined)
                const at = this.now()
                const updated = yield* repository.update(
                    id,
                    {
                        name,
                        description,
                        projectId:
                            input.projectId === undefined
                                ? undefined
                                : input.projectId,
                        serviceId:
                            input.serviceId === undefined
                                ? undefined
                                : input.serviceId,
                        expectedIntervalSeconds,
                        graceSeconds,
                        updatedBy: userId,
                    },
                    {
                        kind: 'updated',
                        previousState: row.state,
                        nextState: row.state,
                        occurredAt: at,
                        detail: { changedFields },
                    }
                )
                if (updated === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                return toMonitor(updated)
            })
        }

        remove(id: string): ReturnType<HeartbeatMonitorServiceShape['remove']> {
            return Effect.gen(function* () {
                const repository = yield* HeartbeatMonitorRepository
                const removed = yield* repository.remove(id)
                if (!removed) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                return { deleted: true as const }
            })
        }

        pause(
            userId: string,
            id: string
        ): ReturnType<HeartbeatMonitorServiceShape['pause']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                if (row.status === 'revoked') {
                    return yield* new HeartbeatMonitorStateConflictError({
                        monitorId: id,
                        status: row.status,
                        action: 'pause',
                    })
                }
                if (row.status === 'paused') return toMonitor(row)
                const at = this.now()
                const updated = yield* repository.setStatus(id, {
                    expectedStatus: 'active',
                    nextStatus: 'paused',
                    at,
                    pausedAt: at,
                    revokedAt: null,
                    actorId: userId,
                    event: {
                        kind: 'paused',
                        previousState: row.state,
                        nextState: row.state,
                        occurredAt: at,
                        detail: {},
                    },
                })
                if (updated === null) {
                    return yield* new HeartbeatMonitorInvalidError({
                        reason: 'The monitor status changed while pausing it; reload and try again.',
                    })
                }
                return toMonitor(updated)
            })
        }

        resume(
            userId: string,
            id: string
        ): ReturnType<HeartbeatMonitorServiceShape['resume']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                if (row.status === 'revoked') {
                    return yield* new HeartbeatMonitorStateConflictError({
                        monitorId: id,
                        status: row.status,
                        action: 'resume',
                    })
                }
                if (row.status === 'active') return toMonitor(row)
                const at = this.now()
                const updated = yield* repository.setStatus(id, {
                    expectedStatus: 'paused',
                    nextStatus: 'active',
                    at,
                    pausedAt: null,
                    revokedAt: null,
                    actorId: userId,
                    event: {
                        kind: 'resumed',
                        previousState: row.state,
                        nextState: row.state,
                        occurredAt: at,
                        detail: {},
                    },
                })
                if (updated === null) {
                    return yield* new HeartbeatMonitorInvalidError({
                        reason: 'The monitor status changed while resuming it; reload and try again.',
                    })
                }
                return toMonitor(updated)
            })
        }

        revoke(
            userId: string,
            id: string
        ): ReturnType<HeartbeatMonitorServiceShape['revoke']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                if (row.status === 'revoked') return toMonitor(row)
                const at = this.now()
                const updated = yield* repository.setStatus(id, {
                    expectedStatus: row.status,
                    nextStatus: 'revoked',
                    at,
                    pausedAt: row.pausedAt,
                    revokedAt: at,
                    actorId: userId,
                    event: {
                        kind: 'revoked',
                        previousState: row.state,
                        nextState: row.state,
                        occurredAt: at,
                        detail: {},
                    },
                })
                if (updated === null) {
                    return yield* new HeartbeatMonitorInvalidError({
                        reason: 'The monitor status changed while revoking it; reload and try again.',
                    })
                }
                return toMonitor(updated)
            })
        }

        rotateToken(
            userId: string,
            id: string
        ): ReturnType<HeartbeatMonitorServiceShape['rotateToken']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                if (row.status === 'revoked') {
                    return yield* new HeartbeatMonitorStateConflictError({
                        monitorId: id,
                        status: row.status,
                        action: 'rotate the token of',
                    })
                }
                const token = generateHeartbeatPingToken()
                const at = this.now()
                const updated = yield* repository.rotateToken(
                    id,
                    hashHeartbeatPingToken(token),
                    {
                        kind: 'updated',
                        previousState: row.state,
                        nextState: row.state,
                        occurredAt: at,
                        detail: { field: 'token' },
                    },
                    userId
                )
                if (updated === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                return {
                    monitor: toMonitor(updated),
                    ping: {
                        pingToken: token,
                        pingUrl: heartbeatPingUrl(token),
                        tokenShownOnce: true as const,
                    },
                }
            })
        }

        history(
            id: string,
            query: HeartbeatMonitorHistoryQuery
        ): ReturnType<HeartbeatMonitorServiceShape['history']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                const items = yield* repository.listPings(id, query.limit)
                return {
                    items: items.map(toPing),
                    limit: query.limit,
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        timeline(
            id: string,
            query: HeartbeatMonitorTimelineQuery
        ): ReturnType<HeartbeatMonitorServiceShape['timeline']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.findById(id)
                if (row === null) {
                    return yield* new HeartbeatMonitorNotFoundError({
                        monitorId: id,
                    })
                }
                const items = yield* repository.listEvents(id, query.limit)
                return {
                    items: items.map(toEvent),
                    limit: query.limit,
                    generatedAt: this.now().toISOString(),
                }
            })
        }

        status(): ReturnType<HeartbeatMonitorServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const row = yield* repository.readEvaluatorState()
                const now = this.now()
                const running =
                    row?.leaseExpiresAt !== null &&
                    row?.leaseExpiresAt !== undefined &&
                    row.leaseExpiresAt.getTime() > now.getTime()
                return {
                    running,
                    leaseOwner: row?.leaseOwner ?? null,
                    leaseExpiresAt: iso(row?.leaseExpiresAt ?? null),
                    lastStartedAt: iso(row?.lastStartedAt ?? null),
                    lastFinishedAt: iso(row?.lastFinishedAt ?? null),
                    lastSuccessAt: iso(row?.lastSuccessAt ?? null),
                    lastError: row?.lastError ?? null,
                    evaluatedMonitors: row?.evaluatedMonitors ?? 0,
                    transitions: row?.transitions ?? 0,
                    generatedAt: now.toISOString(),
                }
            })
        }

        ping(
            input: Parameters<HeartbeatMonitorServiceShape['ping']>[0]
        ): ReturnType<HeartbeatMonitorServiceShape['ping']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* HeartbeatMonitorRepository
                const notifications = yield* HeartbeatNotificationPort
                if (!isHeartbeatPingTokenShape(input.token)) {
                    return rejectedPing()
                }
                const tokenHash = hashHeartbeatPingToken(input.token)
                const receivedAt = input.receivedAt ?? this.now()
                const lookup = yield* Effect.result(
                    repository.findByTokenHash(tokenHash)
                )
                if (lookup._tag === 'Failure') {
                    yield* Effect.logWarning(
                        `heartbeat ping lookup failed: ${causeText(lookup.failure)}`
                    )
                    return unavailablePing()
                }
                const candidate = lookup.success
                if (candidate === null) return rejectedPing()
                if (
                    !heartbeatTokenHashMatches(candidate.tokenHash, tokenHash)
                ) {
                    return rejectedPing()
                }
                // Paused/revoked monitors refuse pings with the same generic
                // body as an unknown token, so the route leaks no existence.
                if (candidate.status !== 'active') return rejectedPing()
                const written = yield* Effect.result(
                    repository.recordPing({
                        tokenHash,
                        receivedAt,
                        source: sanitizeHeartbeatPingSource(input.source),
                        userAgent: sanitizeHeartbeatPingUserAgent(
                            input.userAgent
                        ),
                    })
                )
                if (written._tag === 'Failure') {
                    yield* Effect.logWarning(
                        `heartbeat ping write failed: ${causeText(written.failure)}`
                    )
                    return unavailablePing()
                }
                if (written.success.kind === 'rejected') return rejectedPing()
                if (written.success.kind === 'rate_limited') {
                    return rateLimitedPing()
                }
                const result = written.success
                if (
                    result.eventKind === 'recovered' &&
                    result.eventId !== null
                ) {
                    const outcome = yield* this.notify(notifications, {
                        eventId: result.eventId,
                        monitorId: result.monitor.id,
                        organizationId: result.monitor.organizationId,
                        name: result.monitor.name,
                        projectId: result.monitor.projectId,
                        serviceId: result.monitor.serviceId,
                        kind: 'recovered',
                        previousState: result.previousState,
                        nextState: result.nextState,
                        occurredAt: result.receivedAt,
                        expectedIntervalSeconds:
                            result.monitor.expectedIntervalSeconds,
                        graceSeconds: result.monitor.graceSeconds,
                        lastPingAt: result.monitor.lastPingAt,
                        source: 'heartbeat-ping',
                    })
                    yield* repository
                        .attachNotificationOutcome(
                            result.eventId,
                            outcome as unknown as Record<string, unknown>
                        )
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `heartbeat ping notification outcome write failed: ${causeText(cause)}`
                                )
                            )
                        )
                }
                return {
                    httpStatus: 200,
                    body: HEARTBEAT_PING_OK_BODY,
                }
            })
        }
    }
}
