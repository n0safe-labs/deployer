import { Effect } from 'effect'

import type { AuditSiemSink as ContractSink } from '@deployer/bff-contracts/modules/audit-stream/audit-stream'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    AuditSiemEventSource,
    AuditSiemRepository,
    AuditSiemTransport,
    type AuditSiemCheckpointRecord,
    type AuditSiemClaim,
    type AuditSiemDeliveryRecord,
    type AuditSiemEvent,
    type AuditSiemEventSourceShape,
    type AuditSiemNewDelivery,
    type AuditSiemNewSink,
    type AuditSiemRepositoryShape,
    type AuditSiemSinkCredentialRecord,
    type AuditSiemSinkPatch,
    type AuditSiemSinkRecord,
    type AuditSiemTransportResult,
    type AuditSiemTransportShape,
    type AuditSiemVisibility,
} from '../audit-stream.port'

import type { AuditSiemServiceRequirements } from '../services/audit-stream.service'

export type FakeEvent = AuditSiemEvent & {
    readonly attributionOrganizationId: string | null
}

export type FakeAuditCall = {
    readonly actorUserId?: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly summary: string
    readonly metadata?: unknown
}

export function makeAuditSiemWorld(seed?: {
    readonly now?: Date
    readonly events?: readonly FakeEvent[]
}) {
    let clock = seed?.now ?? new Date('2026-12-16T12:00:00.000Z')
    const sinks = new Map<string, AuditSiemSinkRecord>()
    const credentials = new Map<string, string | null>()
    const checkpoints = new Map<string, AuditSiemCheckpointRecord>()
    const deliveries: AuditSiemDeliveryRecord[] = []
    const auditCalls: FakeAuditCall[] = []
    const transportCalls: unknown[] = []
    const readCalls: {
        source: AuditSiemEvent['source']
        afterId: number
        organizationId: string | null
    }[] = []
    const events: FakeEvent[] = [...(seed?.events ?? [])]
    let sinkSeq = 0
    let deliverySeq = 0

    let transportHandler: (
        request: unknown
    ) => AuditSiemTransportResult = () => ({
        ok: true,
        statusCode: 200,
        body: '{"text":"Success","code":0}',
    })

    const cloneSink = (row: AuditSiemSinkRecord): AuditSiemSinkRecord => ({
        ...row,
        config: { ...row.config },
        sources: [...row.sources],
        actionPrefixes: [...row.actionPrefixes],
        resourceTypePrefixes: [...row.resourceTypePrefixes],
        retryPolicy: { ...row.retryPolicy },
    })
    const cloneCheckpoint = (
        row: AuditSiemCheckpointRecord
    ): AuditSiemCheckpointRecord => ({ ...row })
    const keyOf = (sinkId: string, source: string): string =>
        `${sinkId}:${source}`

    const repository: AuditSiemRepositoryShape = {
        listSinks: (visibility: AuditSiemVisibility) =>
            Effect.succeed(
                [...sinks.values()]
                    .filter((row) => {
                        if (!visibility.superAdmin) {
                            if (
                                row.organizationId !== null &&
                                !visibility.organizationIds.includes(
                                    row.organizationId
                                )
                            ) {
                                return false
                            }
                        }
                        if (
                            visibility.kind !== undefined &&
                            row.kind !== visibility.kind
                        ) {
                            return false
                        }
                        if (
                            visibility.enabled !== undefined &&
                            row.enabled !== visibility.enabled
                        ) {
                            return false
                        }
                        return true
                    })
                    .sort((left, right) =>
                        `${left.organizationId ?? ''}:${left.name}`.localeCompare(
                            `${right.organizationId ?? ''}:${right.name}`
                        )
                    )
                    .map(cloneSink)
            ),
        findSinkById: (id) => {
            const row = sinks.get(id)
            return Effect.succeed(row === undefined ? null : cloneSink(row))
        },
        findSinkCredentialById: (id) => {
            const row = sinks.get(id)
            if (row === undefined) return Effect.succeed(null)
            const record: AuditSiemSinkCredentialRecord = {
                ...cloneSink(row),
                credential: credentials.get(id) ?? null,
            }
            return Effect.succeed(record)
        },
        findSinkByName: (organizationId, name, excludeId) => {
            const found = [...sinks.values()].find(
                (row) =>
                    row.organizationId === organizationId &&
                    row.name === name &&
                    row.id !== excludeId
            )
            return Effect.succeed(found === undefined ? null : cloneSink(found))
        },
        insertSink: (input: AuditSiemNewSink) => {
            sinkSeq += 1
            const id = `11111111-1111-4111-8111-${String(sinkSeq).padStart(12, '0')}`
            const row: AuditSiemSinkRecord = {
                id,
                organizationId: input.organizationId,
                name: input.name,
                kind: input.kind,
                endpoint: input.endpoint,
                config: { ...input.config },
                sources: [...input.sources],
                actionPrefixes: [...input.actionPrefixes],
                resourceTypePrefixes: [...input.resourceTypePrefixes],
                hasCredential: input.credential !== null,
                enabled: true,
                retryPolicy: { ...input.retryPolicy },
                batchSize: input.batchSize,
                lastTestAt: null,
                lastTestStatus: null,
                lastTestError: null,
                createdBy: input.createdBy,
                updatedBy: input.createdBy,
                rowVersion: 1,
                createdAt: input.now,
                updatedAt: input.now,
            }
            sinks.set(id, row)
            credentials.set(id, input.credential)
            return Effect.succeed(cloneSink(row))
        },
        updateSink: (input: {
            readonly id: string
            readonly expectedRowVersion: number
            readonly patch: AuditSiemSinkPatch
        }) => {
            const row = sinks.get(input.id)
            if (row?.rowVersion !== input.expectedRowVersion) {
                return Effect.succeed(null)
            }
            const patch = input.patch
            const next: AuditSiemSinkRecord = {
                ...cloneSink(row),
                ...(patch.name === undefined ? {} : { name: patch.name }),
                ...(patch.endpoint === undefined
                    ? {}
                    : { endpoint: patch.endpoint }),
                ...(patch.config === undefined
                    ? {}
                    : { config: { ...patch.config } }),
                ...(patch.sources === undefined
                    ? {}
                    : { sources: [...patch.sources] }),
                ...(patch.actionPrefixes === undefined
                    ? {}
                    : { actionPrefixes: [...patch.actionPrefixes] }),
                ...(patch.resourceTypePrefixes === undefined
                    ? {}
                    : {
                          resourceTypePrefixes: [...patch.resourceTypePrefixes],
                      }),
                ...(patch.retryPolicy === undefined
                    ? {}
                    : { retryPolicy: { ...patch.retryPolicy } }),
                ...(patch.batchSize === undefined
                    ? {}
                    : { batchSize: patch.batchSize }),
                ...(patch.resetTest === true
                    ? {
                          lastTestAt: null,
                          lastTestStatus: null,
                          lastTestError: null,
                      }
                    : {}),
                updatedBy: patch.updatedBy,
                updatedAt: clock,
                rowVersion: row.rowVersion + 1,
            }
            sinks.set(input.id, next)
            return Effect.succeed(cloneSink(next))
        },
        setSinkEnabled: (input) => {
            const row = sinks.get(input.id)
            if (row?.rowVersion !== input.expectedRowVersion) {
                return Effect.succeed(null)
            }
            const next: AuditSiemSinkRecord = {
                ...cloneSink(row),
                enabled: input.enabled,
                updatedBy: input.updatedBy,
                updatedAt: input.now,
                rowVersion: row.rowVersion + 1,
            }
            sinks.set(input.id, next)
            if (input.enabled) {
                for (const [key, checkpoint] of checkpoints) {
                    if (checkpoint.sinkId === input.id) {
                        checkpoints.set(key, {
                            ...checkpoint,
                            nextAttemptAt: input.now,
                            updatedAt: input.now,
                        })
                    }
                }
            }
            return Effect.succeed(cloneSink(next))
        },
        deleteSink: (input) => {
            const row = sinks.get(input.id)
            if (row?.rowVersion !== input.expectedRowVersion) {
                return Effect.succeed(false)
            }
            sinks.delete(input.id)
            credentials.delete(input.id)
            for (const key of [...checkpoints.keys()]) {
                if (key.startsWith(`${input.id}:`)) checkpoints.delete(key)
            }
            for (let index = deliveries.length - 1; index >= 0; index -= 1) {
                if (deliveries[index]?.sinkId === input.id) {
                    deliveries.splice(index, 1)
                }
            }
            return Effect.succeed(true)
        },
        setSinkTestResult: (input) => {
            const row = sinks.get(input.id)
            if (row?.rowVersion !== input.expectedRowVersion) {
                return Effect.succeed(null)
            }
            const next: AuditSiemSinkRecord = {
                ...cloneSink(row),
                lastTestAt: input.testedAt,
                lastTestStatus: input.status,
                lastTestError: input.error,
                updatedBy: input.updatedBy,
                updatedAt: input.testedAt,
                rowVersion: row.rowVersion + 1,
            }
            sinks.set(input.id, next)
            return Effect.succeed(cloneSink(next))
        },
        rotateSinkCredential: (input) => {
            const row = sinks.get(input.id)
            if (row?.rowVersion !== input.expectedRowVersion) {
                return Effect.succeed(null)
            }
            credentials.set(input.id, input.credential)
            const next: AuditSiemSinkRecord = {
                ...cloneSink(row),
                hasCredential: true,
                updatedBy: input.updatedBy,
                updatedAt: input.now,
                rowVersion: row.rowVersion + 1,
            }
            sinks.set(input.id, next)
            return Effect.succeed(cloneSink(next))
        },
        ensureCheckpoints: (sinkId, sources, now) => {
            for (const source of sources) {
                const key = keyOf(sinkId, source)
                if (checkpoints.has(key)) continue
                checkpoints.set(key, {
                    sinkId,
                    source,
                    lastDeliveredId: 0,
                    lastDeliveredAt: null,
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    nextAttemptAt: now,
                    consecutiveFailures: 0,
                    lastAttemptAt: null,
                    lastAttemptStatus: null,
                    lastHttpStatus: null,
                    lastError: null,
                    createdAt: now,
                    updatedAt: now,
                })
            }
            return Effect.void
        },
        listCheckpoints: (sinkId) =>
            Effect.succeed(
                [...checkpoints.values()]
                    .filter((row) => row.sinkId === sinkId)
                    .sort((left, right) =>
                        left.source.localeCompare(right.source)
                    )
                    .map(cloneCheckpoint)
            ),
        claimDueCheckpoint: (input): Effect.Effect<AuditSiemClaim | null> => {
            const due = [...checkpoints.values()]
                .filter((checkpoint) => {
                    const sink = sinks.get(checkpoint.sinkId)
                    if (!sink?.enabled) return false
                    if (!sink.sources.includes(checkpoint.source)) return false
                    if (
                        checkpoint.nextAttemptAt.getTime() > input.now.getTime()
                    )
                        return false
                    if (
                        checkpoint.leaseOwner !== null &&
                        checkpoint.leaseExpiresAt !== null &&
                        checkpoint.leaseExpiresAt.getTime() >
                            input.now.getTime()
                    ) {
                        return false
                    }
                    return true
                })
                .sort((left, right) => {
                    const byTime =
                        left.nextAttemptAt.getTime() -
                        right.nextAttemptAt.getTime()
                    if (byTime !== 0) return byTime
                    return keyOf(left.sinkId, left.source).localeCompare(
                        keyOf(right.sinkId, right.source)
                    )
                })[0]
            if (due === undefined) return Effect.succeed(null)
            const sink = sinks.get(due.sinkId)
            if (sink === undefined) return Effect.succeed(null)
            const nextCheckpoint: AuditSiemCheckpointRecord = {
                ...due,
                leaseOwner: input.leaseOwner,
                leaseExpiresAt: input.leaseExpiresAt,
                updatedAt: input.now,
            }
            checkpoints.set(keyOf(due.sinkId, due.source), nextCheckpoint)
            return Effect.succeed({
                sink: cloneSink(sink),
                checkpoint: cloneCheckpoint(nextCheckpoint),
            })
        },
        idleCheckpoint: (input) => {
            const key = keyOf(input.sinkId, input.source)
            const row = checkpoints.get(key)
            if (row?.leaseOwner !== input.leaseOwner) {
                return Effect.succeed(false)
            }
            checkpoints.set(key, {
                ...row,
                leaseOwner: null,
                leaseExpiresAt: null,
                nextAttemptAt: input.nextAttemptAt,
                updatedAt: input.now,
            })
            return Effect.succeed(true)
        },
        advanceCheckpointWithoutDelivery: (input) => {
            const key = keyOf(input.sinkId, input.source)
            const row = checkpoints.get(key)
            if (row === undefined) return Effect.succeed(false)
            if (
                row.leaseOwner !== input.leaseOwner ||
                row.lastDeliveredId !== input.expectedLastDeliveredId
            ) {
                return Effect.succeed(false)
            }
            checkpoints.set(key, {
                ...row,
                lastDeliveredId: input.lastDeliveredId,
                leaseOwner: null,
                leaseExpiresAt: null,
                nextAttemptAt: input.nextAttemptAt,
                updatedAt: input.now,
            })
            return Effect.succeed(true)
        },
        completeCheckpointSuccess: (input) => {
            const key = keyOf(input.sinkId, input.source)
            const row = checkpoints.get(key)
            if (row === undefined) return Effect.succeed(false)
            if (
                row.leaseOwner !== input.leaseOwner ||
                row.lastDeliveredId !== input.expectedLastDeliveredId
            ) {
                return Effect.succeed(false)
            }
            checkpoints.set(key, {
                ...row,
                lastDeliveredId: input.lastDeliveredId,
                lastDeliveredAt: input.deliveredAt,
                leaseOwner: null,
                leaseExpiresAt: null,
                nextAttemptAt: input.now,
                consecutiveFailures: 0,
                lastAttemptAt: input.now,
                lastAttemptStatus: 'delivered',
                lastHttpStatus: input.httpStatus,
                lastError: null,
                updatedAt: input.now,
            })
            appendDelivery(input.sinkId, input.delivery)
            return Effect.succeed(true)
        },
        recordCheckpointFailure: (input) => {
            const key = keyOf(input.sinkId, input.source)
            const row = checkpoints.get(key)
            if (row === undefined) return Effect.succeed(false)
            if (
                row.leaseOwner !== input.leaseOwner ||
                row.lastDeliveredId !== input.expectedLastDeliveredId
            ) {
                return Effect.succeed(false)
            }
            checkpoints.set(key, {
                ...row,
                leaseOwner: null,
                leaseExpiresAt: null,
                nextAttemptAt: input.nextAttemptAt,
                consecutiveFailures: input.consecutiveFailures,
                lastAttemptAt: input.lastAttemptAt,
                lastAttemptStatus: 'failed',
                lastHttpStatus: input.lastHttpStatus,
                lastError: input.lastError,
                updatedAt: input.now,
            })
            appendDelivery(input.sinkId, input.delivery)
            return Effect.succeed(true)
        },
        listDeliveries: (input) =>
            Effect.succeed(
                deliveries
                    .filter(
                        (row) =>
                            row.sinkId === input.sinkId &&
                            (input.source === undefined ||
                                row.source === input.source)
                    )
                    .sort((left, right) => {
                        const time =
                            right.startedAt.getTime() - left.startedAt.getTime()
                        return time !== 0
                            ? time
                            : right.id.localeCompare(left.id)
                    })
                    .slice(0, input.limit)
                    .map((row) => ({ ...row }))
            ),
    }

    function appendDelivery(
        sinkId: string,
        delivery: AuditSiemNewDelivery
    ): void {
        deliverySeq += 1
        const row: AuditSiemDeliveryRecord = {
            id: `22222222-2222-4222-8222-${String(deliverySeq).padStart(12, '0')}`,
            sinkId,
            source: delivery.source,
            batchKey: delivery.batchKey,
            firstEventId: delivery.firstEventId,
            lastEventId: delivery.lastEventId,
            eventCount: delivery.eventCount,
            attempt: delivery.attempt,
            status: delivery.status,
            httpStatus: delivery.httpStatus,
            error: delivery.error,
            startedAt: delivery.startedAt,
            finishedAt: delivery.finishedAt,
            deliveredAt: delivery.deliveredAt,
            createdAt: delivery.finishedAt,
        }
        deliveries.push(row)
    }

    const allowedForOrg = (
        event: FakeEvent,
        organizationId: string | null
    ): boolean =>
        organizationId === null ||
        event.attributionOrganizationId === organizationId

    const eventSource: AuditSiemEventSourceShape = {
        readBatch: (input) => {
            readCalls.push({
                source: input.source,
                afterId: input.afterId,
                organizationId: input.sink.organizationId,
            })
            const limit = Math.max(1, Math.min(Math.trunc(input.limit), 500))
            return Effect.succeed(
                events
                    .filter(
                        (event) =>
                            event.source === input.source &&
                            event.id > input.afterId &&
                            allowedForOrg(event, input.sink.organizationId)
                    )
                    .sort((left, right) => left.id - right.id)
                    .slice(0, limit)
                    .map((event) => {
                        const { attributionOrganizationId: _org, ...rest } =
                            event
                        return {
                            ...rest,
                            metadata: { ...rest.metadata },
                        }
                    })
            )
        },
        latestEventId: (input) => {
            const matching = events.filter(
                (event) =>
                    event.source === input.source &&
                    allowedForOrg(event, input.organizationId)
            )
            return Effect.succeed(
                matching.reduce((max, event) => Math.max(max, event.id), 0)
            )
        },
    }

    const transport: AuditSiemTransportShape = {
        send: (request) => {
            transportCalls.push(request)
            return Effect.succeed(transportHandler(request))
        },
    }

    const audit: {
        recordQuietly: (input: FakeAuditCall) => Effect.Effect<void>
    } = {
        recordQuietly: (input) => {
            auditCalls.push(input)
            return Effect.void
        },
    }

    function provide(
        effect: Effect.Effect<
            unknown,
            unknown,
            AuditSiemServiceRequirements | AuditSiemRepository
        >
    ) {
        return effect.pipe(
            Effect.provideService(AuditSiemRepository, repository as never),
            Effect.provideService(AuditSiemEventSource, eventSource as never),
            Effect.provideService(AuditSiemTransport, transport as never),
            Effect.provideService(PlatformAuditService, audit as never),
            Effect.provideService(PlatformAuditRepository, {} as never)
        )
    }

    return {
        repository,
        eventSource,
        transport,
        audit,
        sinks,
        credentials,
        checkpoints,
        deliveries,
        auditCalls,
        transportCalls,
        readCalls,
        events,
        provide,
        get now(): Date {
            return clock
        },
        setNow(value: Date): void {
            clock = value
        },
        setTransportResult(
            handler: (request: unknown) => AuditSiemTransportResult
        ): void {
            transportHandler = handler
        },
        seedEvent(event: FakeEvent): void {
            events.push(event)
        },
        deliveryRows(): readonly AuditSiemDeliveryRecord[] {
            return deliveries
        },
        checkpoint(sinkId: string, source: AuditSiemEvent['source']) {
            return checkpoints.get(keyOf(sinkId, source)) ?? null
        },
        putCheckpoint(row: AuditSiemCheckpointRecord): void {
            checkpoints.set(keyOf(row.sinkId, row.source), { ...row })
        },
        makeSinkView(sink: AuditSiemSinkRecord): ContractSink {
            return {
                id: sink.id,
                organizationId: sink.organizationId,
                scope:
                    sink.organizationId === null ? 'platform' : 'organization',
                name: sink.name,
                kind: sink.kind,
                endpoint: sink.endpoint,
                config: { tls: sink.config.tls === true },
                filter: {
                    sources: [...sink.sources],
                    actionPrefixes: [...sink.actionPrefixes],
                    resourceTypePrefixes: [...sink.resourceTypePrefixes],
                },
                retryPolicy: { ...sink.retryPolicy },
                batchSize: sink.batchSize,
                hasCredential: sink.hasCredential,
                enabled: sink.enabled,
                lastTestAt: sink.lastTestAt?.toISOString() ?? null,
                lastTestStatus: sink.lastTestStatus,
                lastTestError: sink.lastTestError,
                createdBy: sink.createdBy,
                updatedBy: sink.updatedBy,
                rowVersion: sink.rowVersion,
                createdAt: sink.createdAt.toISOString(),
                updatedAt: sink.updatedAt.toISOString(),
            }
        },
    }
}

export function makeEvent(
    overrides: Partial<FakeEvent> & {
        readonly id: number
        readonly source: AuditSiemEvent['source']
    }
): FakeEvent {
    return {
        eventId: `${overrides.source}:${String(overrides.id)}`,
        occurredAt: '2026-12-16T12:00:00.000Z',
        action: 'service.update',
        actorId: 'actor-1',
        actorLabel: 'Ada',
        resourceType: 'service',
        resourceId: 'svc-1',
        projectId: null,
        serviceId: null,
        summary: 'Changed a service',
        metadata: {},
        ip: null,
        userAgent: null,
        correlationId: null,
        requestId: null,
        traceparent: null,
        hash: null,
        attributionOrganizationId: null,
        ...overrides,
    }
}
