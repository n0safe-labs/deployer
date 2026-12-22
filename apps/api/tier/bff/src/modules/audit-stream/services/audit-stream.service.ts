import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    AuditSiemCheckpoint,
    AuditSiemCreate,
    AuditSiemCredentialResult,
    AuditSiemDeleteResult,
    AuditSiemDeliveries,
    AuditSiemDeliveriesQuery,
    AuditSiemDelivery,
    AuditSiemList,
    AuditSiemListQuery,
    AuditSiemRotateCredential,
    AuditSiemSink,
    AuditSiemStatus,
    AuditSiemTest,
    AuditSiemTestBody,
    AuditSiemUpdate,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'
import {
    AUDIT_SIEM_BACKOFF_BASE_MAX_MS,
    AUDIT_SIEM_BACKOFF_BASE_MIN_MS,
    AUDIT_SIEM_BACKOFF_MAX_MAX_MS,
    AUDIT_SIEM_BACKOFF_MAX_MIN_MS,
    AUDIT_SIEM_BATCH_SIZE_MAX,
    AUDIT_SIEM_BATCH_SIZE_MIN,
    AUDIT_SIEM_MAX_ATTEMPTS_MAX,
    AUDIT_SIEM_MAX_ATTEMPTS_MIN,
    AUDIT_SIEM_TIMEOUT_MAX_MS,
    AUDIT_SIEM_TIMEOUT_MIN_MS,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    AuditSiemSinkAuthFailedError,
    AuditSiemSinkForbiddenError,
    AuditSiemSinkInvalidError,
    AuditSiemSinkNameTakenError,
    AuditSiemSinkNotFoundError,
    AuditSiemSinkStaleError,
    AuditSiemSinkTestFailedError,
    AuditSiemSinkUnreachableError,
} from '../audit-stream.errors'
import {
    AuditSiemEventSource,
    AuditSiemRepository,
    AuditSiemTransport,
    type AuditSiemClaim,
    type AuditSiemDeliveryRecord,
    type AuditSiemEvent,
    type AuditSiemExecutionPolicy,
    type AuditSiemNewDelivery,
    type AuditSiemOutboundRequest,
    type AuditSiemRepositoryShape,
    type AuditSiemSinkRecord,
    type AuditSiemSinkCredentialRecord,
} from '../audit-stream.port'
import {
    authorizeMutateSink,
    authorizeReadSink,
    buildAuditSiemBatchRequest,
    buildAuditSiemBatch,
    buildAuditSiemTestEndpointRequest,
    generateAuditSiemCredential,
    interpretAuditSiemTransportResult,
    matchesAuditSiemFilter,
    normalizeAuditSiemFilterInput,
    retryBackoffMs,
    sanitizeAuditSiemError,
    validateAuditSiemEndpoint,
    type AuditSiemActor,
    type AuditSiemRetryPolicy,
} from '../audit-stream.rules'

export const AUDIT_SIEM_WORKER_LEASE_MS = 30_000
export const AUDIT_SIEM_WORKER_MAX_CLAIMS = 20
export const AUDIT_SIEM_WORKER_IDLE_POLL_MS = 5_000

export type AuditSiemServiceOptions = AuditSiemExecutionPolicy & {
    readonly resolveEndpoint?: TargetGuardOptions['resolve']
}

export type AuditSiemDeliveryOutcome =
    | {
          readonly kind: 'idle'
          readonly sinkId: string
          readonly source: AuditSiemEvent['source']
      }
    | {
          readonly kind: 'filtered'
          readonly sinkId: string
          readonly source: AuditSiemEvent['source']
          readonly scannedUpTo: number
          readonly skipped: number
      }
    | {
          readonly kind: 'delivered'
          readonly sinkId: string
          readonly source: AuditSiemEvent['source']
          readonly batchKey: string
          readonly eventCount: number
          readonly lastDeliveredId: number
          readonly attempt: number
      }
    | {
          readonly kind: 'failed'
          readonly sinkId: string
          readonly source: AuditSiemEvent['source']
          readonly batchKey: string
          readonly eventCount: number
          readonly attempt: number
          readonly nextAttemptAt: string
          readonly error: string
          readonly httpStatus: number | null
      }
    | {
          readonly kind: 'stale'
          readonly sinkId: string
          readonly source: AuditSiemEvent['source']
      }

export type AuditSiemWorkerResult = {
    readonly outcomes: readonly AuditSiemDeliveryOutcome[]
}

export type AuditSiemServiceRequirements =
    | AuditSiemRepository
    | AuditSiemEventSource
    | AuditSiemTransport
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

export type AuditSiemServiceShape = {
    readonly list: (
        query: AuditSiemListQuery,
        actor: AuditSiemActor
    ) => Effect.Effect<AuditSiemList, unknown, AuditSiemServiceRequirements>
    readonly get: (
        id: string,
        actor: AuditSiemActor
    ) => Effect.Effect<AuditSiemSink, unknown, AuditSiemServiceRequirements>
    readonly create: (
        input: AuditSiemCreate,
        actor: AuditSiemActor
    ) => Effect.Effect<
        AuditSiemCredentialResult,
        unknown,
        AuditSiemServiceRequirements
    >
    readonly update: (
        id: string,
        input: AuditSiemUpdate,
        actor: AuditSiemActor
    ) => Effect.Effect<AuditSiemSink, unknown, AuditSiemServiceRequirements>
    readonly enable: (
        id: string,
        rowVersion: number,
        actor: AuditSiemActor
    ) => Effect.Effect<AuditSiemSink, unknown, AuditSiemServiceRequirements>
    readonly disable: (
        id: string,
        rowVersion: number,
        actor: AuditSiemActor
    ) => Effect.Effect<AuditSiemSink, unknown, AuditSiemServiceRequirements>
    readonly remove: (
        id: string,
        rowVersion: number,
        actor: AuditSiemActor
    ) => Effect.Effect<
        AuditSiemDeleteResult,
        unknown,
        AuditSiemServiceRequirements
    >
    readonly test: (
        id: string,
        body: AuditSiemTestBody,
        actor: AuditSiemActor
    ) => Effect.Effect<AuditSiemTest, unknown, AuditSiemServiceRequirements>
    readonly rotateCredential: (
        id: string,
        input: AuditSiemRotateCredential,
        actor: AuditSiemActor
    ) => Effect.Effect<
        AuditSiemCredentialResult,
        unknown,
        AuditSiemServiceRequirements
    >
    readonly status: (
        id: string,
        actor: AuditSiemActor
    ) => Effect.Effect<AuditSiemStatus, unknown, AuditSiemServiceRequirements>
    readonly deliveries: (
        id: string,
        query: AuditSiemDeliveriesQuery,
        actor: AuditSiemActor
    ) => Effect.Effect<
        AuditSiemDeliveries,
        unknown,
        AuditSiemServiceRequirements
    >
    readonly processDue: () => Effect.Effect<
        AuditSiemWorkerResult,
        unknown,
        AuditSiemServiceRequirements
    >
}

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

function toSinkView(record: AuditSiemSinkRecord): AuditSiemSink {
    return {
        id: record.id,
        organizationId: record.organizationId,
        scope: record.organizationId === null ? 'platform' : 'organization',
        name: record.name,
        kind: record.kind,
        endpoint: record.endpoint,
        config: { tls: record.config.tls === true },
        filter: {
            sources: [...record.sources],
            actionPrefixes: [...record.actionPrefixes],
            resourceTypePrefixes: [...record.resourceTypePrefixes],
        },
        retryPolicy: {
            maxAttempts: record.retryPolicy.maxAttempts,
            backoffBaseMs: record.retryPolicy.backoffBaseMs,
            backoffMaxMs: record.retryPolicy.backoffMaxMs,
            timeoutMs: record.retryPolicy.timeoutMs,
        },
        batchSize: record.batchSize,
        hasCredential: record.hasCredential,
        enabled: record.enabled,
        lastTestAt: iso(record.lastTestAt),
        lastTestStatus: record.lastTestStatus,
        lastTestError: record.lastTestError,
        createdBy: record.createdBy,
        updatedBy: record.updatedBy,
        rowVersion: record.rowVersion,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

function toDeliveryView(record: AuditSiemDeliveryRecord): AuditSiemDelivery {
    return {
        id: record.id,
        sinkId: record.sinkId,
        source: record.source,
        batchKey: record.batchKey,
        firstEventId: record.firstEventId,
        lastEventId: record.lastEventId,
        eventCount: record.eventCount,
        attempt: record.attempt,
        status: record.status,
        httpStatus: record.httpStatus,
        error: record.error,
        startedAt: record.startedAt.toISOString(),
        finishedAt: record.finishedAt.toISOString(),
        deliveredAt: iso(record.deliveredAt),
        createdAt: record.createdAt.toISOString(),
    }
}

function validateRetryPolicy(policy: AuditSiemRetryPolicy): string | null {
    const inRange = (value: number, min: number, max: number): boolean =>
        Number.isInteger(value) && value >= min && value <= max
    if (
        !inRange(
            policy.maxAttempts,
            AUDIT_SIEM_MAX_ATTEMPTS_MIN,
            AUDIT_SIEM_MAX_ATTEMPTS_MAX
        )
    ) {
        return 'maxAttempts is outside the supported range.'
    }
    if (
        !inRange(
            policy.backoffBaseMs,
            AUDIT_SIEM_BACKOFF_BASE_MIN_MS,
            AUDIT_SIEM_BACKOFF_BASE_MAX_MS
        )
    ) {
        return 'backoffBaseMs is outside the supported range.'
    }
    if (
        !inRange(
            policy.backoffMaxMs,
            AUDIT_SIEM_BACKOFF_MAX_MIN_MS,
            AUDIT_SIEM_BACKOFF_MAX_MAX_MS
        )
    ) {
        return 'backoffMaxMs is outside the supported range.'
    }
    if (
        !inRange(
            policy.timeoutMs,
            AUDIT_SIEM_TIMEOUT_MIN_MS,
            AUDIT_SIEM_TIMEOUT_MAX_MS
        )
    ) {
        return 'timeoutMs is outside the supported range.'
    }
    if (policy.backoffMaxMs < policy.backoffBaseMs) {
        return 'backoffMaxMs must be at least backoffBaseMs.'
    }
    return null
}

function validateBatchSize(value: number): string | null {
    return Number.isInteger(value) &&
        value >= AUDIT_SIEM_BATCH_SIZE_MIN &&
        value <= AUDIT_SIEM_BATCH_SIZE_MAX
        ? null
        : `batchSize must be between ${String(AUDIT_SIEM_BATCH_SIZE_MIN)} and ${String(AUDIT_SIEM_BATCH_SIZE_MAX)}.`
}

function validateCredential(value: string): string | null {
    if (value.length < 8 || value.length > 512) {
        return 'A credential must be between 8 and 512 characters.'
    }
    if (/[\r\n]/.test(value)) {
        return 'A credential may not contain a line break.'
    }
    return null
}

class AuditSiemServiceImpl implements AuditSiemServiceShape {
    constructor(private readonly options: AuditSiemServiceOptions = {}) {}

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }

    private endpointOptions(): TargetGuardOptions {
        return this.options.resolveEndpoint === undefined
            ? {}
            : { resolve: this.options.resolveEndpoint }
    }

    private recordAudit(input: {
        readonly actor: AuditSiemActor
        readonly action: string
        readonly sinkId: string
        readonly summary: string
        readonly method: 'POST' | 'PATCH' | 'DELETE'
        readonly path: string
        readonly changedKeys?: readonly string[]
    }): Effect.Effect<
        void,
        never,
        PlatformAuditService | PlatformAuditRepository | DatabasePort
    > {
        return Effect.gen(function* () {
            const audit = yield* PlatformAuditService
            yield* audit.recordQuietly({
                actorUserId: input.actor.userId,
                actorLabel: input.actor.label,
                action: input.action,
                resourceType: 'audit_siem_sink',
                resourceId: input.sinkId,
                summary: input.summary.slice(0, 2000),
                metadata: requestAuditMetadata(
                    input.method,
                    input.path,
                    200,
                    input.changedKeys
                ),
            })
        })
    }

    private async validEndpoint(
        kind: AuditSiemSinkRecord['kind'],
        endpoint: string
    ): Promise<string | null> {
        const result = await validateAuditSiemEndpoint(
            kind,
            endpoint,
            this.endpointOptions()
        )
        return result.ok ? null : result.reason
    }

    list(
        query: AuditSiemListQuery,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* AuditSiemRepository
            const rows = yield* repository.listSinks({
                superAdmin: actor.role === 'superAdmin',
                organizationIds: actor.organizationIds ?? [],
                ...(query.kind === undefined ? {} : { kind: query.kind }),
                ...(query.enabled === undefined
                    ? {}
                    : { enabled: query.enabled }),
            })
            return { items: rows.map(toSinkView) }
        })
    }

    get(
        id: string,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['get']> {
        return Effect.gen(function* () {
            const repository = yield* AuditSiemRepository
            const row = yield* repository.findSinkById(id)
            if (row === null || !authorizeReadSink(actor, row.organizationId)) {
                return yield* new AuditSiemSinkNotFoundError({ sinkId: id })
            }
            return toSinkView(row)
        })
    }

    create(
        input: AuditSiemCreate,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const organizationId = input.organizationId ?? null
            const permission = authorizeMutateSink(actor, organizationId)
            if (!permission.allowed) {
                return yield* new AuditSiemSinkForbiddenError({
                    reason: permission.reason,
                })
            }
            const name = input.name.trim()
            if (name === '' || name.length > 200) {
                return yield* new AuditSiemSinkInvalidError({
                    reason: 'Name must be between 1 and 200 characters.',
                    code: 'sink_name_invalid',
                })
            }
            const endpointError = yield* Effect.promise(() =>
                this.validEndpoint(input.kind, input.endpoint)
            )
            if (endpointError !== null) {
                return yield* new AuditSiemSinkInvalidError({
                    reason: endpointError,
                    code: 'sink_endpoint_invalid',
                })
            }
            const config = input.config
            if (input.kind !== 'syslog_tcp' && config.tls) {
                return yield* new AuditSiemSinkInvalidError({
                    reason: 'tls is only supported for syslog_tcp.',
                    code: 'sink_config_invalid',
                })
            }
            const rawFilter = input.filter
            const filter = normalizeAuditSiemFilterInput({
                sources: rawFilter.sources,
                actionPrefixes: rawFilter.actionPrefixes,
                resourceTypePrefixes: rawFilter.resourceTypePrefixes,
            })
            if (!filter.ok) {
                return yield* new AuditSiemSinkInvalidError({
                    reason: filter.reason ?? 'Invalid sink filter.',
                    code: 'sink_filter_invalid',
                })
            }
            const retryPolicy = input.retryPolicy
            const retryError = validateRetryPolicy(retryPolicy)
            if (retryError !== null) {
                return yield* new AuditSiemSinkInvalidError({
                    reason: retryError,
                    code: 'sink_retry_invalid',
                })
            }
            const batchSize = input.batchSize
            const batchError = validateBatchSize(batchSize)
            if (batchError !== null) {
                return yield* new AuditSiemSinkInvalidError({
                    reason: batchError,
                    code: 'sink_batch_size_invalid',
                })
            }
            if (input.kind === 'syslog_tcp' && input.credential !== undefined) {
                return yield* new AuditSiemSinkInvalidError({
                    reason: 'syslog_tcp does not use a credential.',
                    code: 'sink_credential_not_applicable',
                })
            }
            let credential: string | null = null
            if (input.kind !== 'syslog_tcp') {
                credential = input.credential ?? generateAuditSiemCredential()
                const credentialError = validateCredential(credential)
                if (credentialError !== null) {
                    return yield* new AuditSiemSinkInvalidError({
                        reason: credentialError,
                        code: 'sink_credential_invalid',
                    })
                }
            }
            const existing = yield* repository.findSinkByName(
                organizationId,
                name
            )
            if (existing !== null) {
                return yield* new AuditSiemSinkNameTakenError({ name })
            }
            const now = this.now()
            const row = yield* repository.insertSink({
                organizationId,
                name,
                kind: input.kind,
                endpoint: input.endpoint.trim(),
                config: { tls: config.tls },
                sources: filter.sources,
                actionPrefixes: filter.actionPrefixes,
                resourceTypePrefixes: filter.resourceTypePrefixes,
                credential,
                retryPolicy,
                batchSize,
                createdBy: actor.userId ?? actor.label,
                now,
            })
            yield* repository.ensureCheckpoints(row.id, filter.sources, now)
            yield* this.recordAudit({
                actor,
                action: 'audit-siem.sink.created',
                sinkId: row.id,
                summary: `Created ${row.kind} audit SIEM sink “${row.name}” (${row.organizationId === null ? 'platform' : 'organization'} scope)`,
                method: 'POST',
                path: '/audit-stream/sinks',
                changedKeys: [
                    'name',
                    'kind',
                    'endpoint',
                    'filter',
                    'retryPolicy',
                ],
            })
            return {
                sink: toSinkView(row),
                credential,
                credentialShownOnce: credential !== null,
            }
        })
    }

    update(
        id: string,
        input: AuditSiemUpdate,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['update']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const existing = yield* repository.findSinkById(id)
            if (
                existing === null ||
                !authorizeReadSink(actor, existing.organizationId)
            ) {
                return yield* new AuditSiemSinkNotFoundError({ sinkId: id })
            }
            const permission = authorizeMutateSink(
                actor,
                existing.organizationId
            )
            if (!permission.allowed) {
                return yield* new AuditSiemSinkForbiddenError({
                    reason: permission.reason,
                })
            }
            const changedKeys: string[] = []
            const patch: Parameters<
                AuditSiemRepositoryShape['updateSink']
            >[0]['patch'] = {
                updatedBy: actor.userId ?? actor.label,
            }
            let nextName = existing.name
            if (input.name !== undefined) {
                const name = input.name.trim()
                if (name === '' || name.length > 200) {
                    return yield* new AuditSiemSinkInvalidError({
                        reason: 'Name must be between 1 and 200 characters.',
                        code: 'sink_name_invalid',
                    })
                }
                if (name !== existing.name) {
                    const duplicate = yield* repository.findSinkByName(
                        existing.organizationId,
                        name,
                        existing.id
                    )
                    if (duplicate !== null) {
                        return yield* new AuditSiemSinkNameTakenError({ name })
                    }
                    ;(patch as { name?: string }).name = name
                    nextName = name
                    changedKeys.push('name')
                }
            }
            let resetTest = false
            if (input.endpoint !== undefined) {
                const nextEndpoint = input.endpoint
                const endpointError = yield* Effect.promise(() =>
                    this.validEndpoint(existing.kind, nextEndpoint)
                )
                if (endpointError !== null) {
                    return yield* new AuditSiemSinkInvalidError({
                        reason: endpointError,
                        code: 'sink_endpoint_invalid',
                    })
                }
                const endpoint = nextEndpoint.trim()
                if (endpoint !== existing.endpoint) {
                    ;(patch as { endpoint?: string }).endpoint = endpoint
                    changedKeys.push('endpoint')
                    resetTest = true
                }
            }
            if (input.config !== undefined) {
                if (existing.kind !== 'syslog_tcp' && input.config.tls) {
                    return yield* new AuditSiemSinkInvalidError({
                        reason: 'tls is only supported for syslog_tcp.',
                        code: 'sink_config_invalid',
                    })
                }
                const nextTls = input.config.tls
                if (nextTls !== (existing.config.tls === true)) {
                    ;(patch as { config?: { tls?: boolean } }).config = {
                        tls: nextTls,
                    }
                    changedKeys.push('config')
                    resetTest = true
                }
            }
            if (input.filter !== undefined) {
                const filter = normalizeAuditSiemFilterInput({
                    sources: input.filter.sources,
                    actionPrefixes: input.filter.actionPrefixes,
                    resourceTypePrefixes: input.filter.resourceTypePrefixes,
                })
                if (!filter.ok) {
                    return yield* new AuditSiemSinkInvalidError({
                        reason: filter.reason ?? 'Invalid sink filter.',
                        code: 'sink_filter_invalid',
                    })
                }
                ;(patch as { sources?: readonly string[] }).sources =
                    filter.sources
                ;(
                    patch as { actionPrefixes?: readonly string[] }
                ).actionPrefixes = filter.actionPrefixes
                ;(
                    patch as { resourceTypePrefixes?: readonly string[] }
                ).resourceTypePrefixes = filter.resourceTypePrefixes
                changedKeys.push('filter')
            }
            if (input.retryPolicy !== undefined) {
                const retryError = validateRetryPolicy(input.retryPolicy)
                if (retryError !== null) {
                    return yield* new AuditSiemSinkInvalidError({
                        reason: retryError,
                        code: 'sink_retry_invalid',
                    })
                }
                ;(patch as { retryPolicy?: AuditSiemRetryPolicy }).retryPolicy =
                    input.retryPolicy
                changedKeys.push('retryPolicy')
            }
            if (input.batchSize !== undefined) {
                const batchError = validateBatchSize(input.batchSize)
                if (batchError !== null) {
                    return yield* new AuditSiemSinkInvalidError({
                        reason: batchError,
                        code: 'sink_batch_size_invalid',
                    })
                }
                ;(patch as { batchSize?: number }).batchSize = input.batchSize
                changedKeys.push('batchSize')
            }
            if (resetTest) {
                ;(patch as { resetTest?: boolean }).resetTest = true
            }
            const row = yield* repository.updateSink({
                id,
                expectedRowVersion: input.rowVersion,
                patch,
            })
            if (row === null) {
                return yield* new AuditSiemSinkStaleError({
                    sinkId: id,
                    expectedRowVersion: input.rowVersion,
                })
            }
            const sources = row.sources
            yield* repository.ensureCheckpoints(row.id, sources, this.now())
            yield* this.recordAudit({
                actor,
                action: 'audit-siem.sink.updated',
                sinkId: row.id,
                summary: `Updated ${row.kind} audit SIEM sink “${nextName}”`,
                method: 'PATCH',
                path: `/audit-stream/sinks/${row.id}`,
                changedKeys:
                    changedKeys.length === 0 ? ['rowVersion'] : changedKeys,
            })
            return toSinkView(row)
        })
    }

    private setEnabled(
        id: string,
        rowVersion: number,
        actor: AuditSiemActor,
        enabled: boolean
    ): ReturnType<AuditSiemServiceShape['enable']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const existing = yield* repository.findSinkById(id)
            if (
                existing === null ||
                !authorizeReadSink(actor, existing.organizationId)
            ) {
                return yield* new AuditSiemSinkNotFoundError({ sinkId: id })
            }
            const permission = authorizeMutateSink(
                actor,
                existing.organizationId
            )
            if (!permission.allowed) {
                return yield* new AuditSiemSinkForbiddenError({
                    reason: permission.reason,
                })
            }
            const row = yield* repository.setSinkEnabled({
                id,
                enabled,
                expectedRowVersion: rowVersion,
                updatedBy: actor.userId ?? actor.label,
                now: this.now(),
            })
            if (row === null) {
                return yield* new AuditSiemSinkStaleError({
                    sinkId: id,
                    expectedRowVersion: rowVersion,
                })
            }
            yield* this.recordAudit({
                actor,
                action: enabled
                    ? 'audit-siem.sink.enabled'
                    : 'audit-siem.sink.disabled',
                sinkId: row.id,
                summary: `${enabled ? 'Enabled' : 'Disabled'} audit SIEM sink “${row.name}”; checkpoint preserved`,
                method: 'POST',
                path: `/audit-stream/sinks/${row.id}/${enabled ? 'enable' : 'disable'}`,
                changedKeys: ['enabled'],
            })
            return toSinkView(row)
        })
    }

    enable(
        id: string,
        rowVersion: number,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['enable']> {
        return this.setEnabled(id, rowVersion, actor, true)
    }

    disable(
        id: string,
        rowVersion: number,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['disable']> {
        return this.setEnabled(id, rowVersion, actor, false)
    }

    remove(
        id: string,
        rowVersion: number,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['remove']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const existing = yield* repository.findSinkById(id)
            if (
                existing === null ||
                !authorizeReadSink(actor, existing.organizationId)
            ) {
                return yield* new AuditSiemSinkNotFoundError({ sinkId: id })
            }
            const permission = authorizeMutateSink(
                actor,
                existing.organizationId
            )
            if (!permission.allowed) {
                return yield* new AuditSiemSinkForbiddenError({
                    reason: permission.reason,
                })
            }
            const deleted = yield* repository.deleteSink({
                id,
                expectedRowVersion: rowVersion,
            })
            if (!deleted) {
                return yield* new AuditSiemSinkStaleError({
                    sinkId: id,
                    expectedRowVersion: rowVersion,
                })
            }
            yield* this.recordAudit({
                actor,
                action: 'audit-siem.sink.deleted',
                sinkId: id,
                summary: `Deleted audit SIEM sink “${existing.name}” (${existing.kind}); checkpoints and delivery ledger cascaded`,
                method: 'DELETE',
                path: `/audit-stream/sinks/${id}`,
                changedKeys: ['deleted'],
            })
            return { deleted: true }
        })
    }

    test(
        id: string,
        body: AuditSiemTestBody,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['test']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const transport = yield* AuditSiemTransport
            const existing = yield* repository.findSinkById(id)
            if (
                existing === null ||
                !authorizeReadSink(actor, existing.organizationId)
            ) {
                return yield* new AuditSiemSinkNotFoundError({ sinkId: id })
            }
            const permission = authorizeMutateSink(
                actor,
                existing.organizationId
            )
            if (!permission.allowed) {
                return yield* new AuditSiemSinkForbiddenError({
                    reason: permission.reason,
                })
            }
            const credentialRecord = existing.hasCredential
                ? yield* repository.findSinkCredentialById(id)
                : null
            const credential = credentialRecord?.credential ?? null
            const now = this.now()
            const message =
                body.message === undefined || body.message.trim() === ''
                    ? 'deployer audit stream test'
                    : body.message.trim().slice(0, 1000)
            let request: AuditSiemOutboundRequest
            try {
                request = buildAuditSiemTestEndpointRequest(
                    {
                        id: existing.id,
                        kind: existing.kind,
                        endpoint: existing.endpoint,
                        config: existing.config,
                        name: existing.name,
                        retryPolicy: existing.retryPolicy,
                    },
                    message,
                    credential,
                    now
                )
            } catch (error) {
                const reason = sanitizeAuditSiemError(error, [credential])
                return yield* this.persistTestFailure(
                    existing,
                    actor,
                    now,
                    reason,
                    new AuditSiemSinkTestFailedError({
                        sinkId: id,
                        httpStatus: null,
                        reason,
                    })
                )
            }
            const result = yield* transport.send(request)
            const interpreted = interpretAuditSiemTransportResult(
                existing.kind,
                result
            )
            if (interpreted.ok) {
                const updated = yield* repository.setSinkTestResult({
                    id,
                    expectedRowVersion: existing.rowVersion,
                    status: 'ok',
                    testedAt: now,
                    error: null,
                    updatedBy: actor.userId ?? actor.label,
                })
                if (updated === null) {
                    return yield* new AuditSiemSinkStaleError({
                        sinkId: id,
                        expectedRowVersion: existing.rowVersion,
                    })
                }
                yield* this.recordAudit({
                    actor,
                    action: 'audit-siem.sink.tested',
                    sinkId: id,
                    summary: `Tested audit SIEM sink “${updated.name}”: ok${interpreted.statusCode === null ? '' : ` (HTTP ${String(interpreted.statusCode)})`}`,
                    method: 'POST',
                    path: `/audit-stream/sinks/${id}/test`,
                    changedKeys: ['lastTestStatus'],
                })
                return {
                    sink: toSinkView(updated),
                    result: {
                        status: 'ok' as const,
                        reason: null,
                        testedAt: now.toISOString(),
                    },
                }
            }
            const reason = sanitizeAuditSiemError(interpreted.reason, [
                credential,
            ])
            const error =
                interpreted.kind === 'unreachable'
                    ? new AuditSiemSinkUnreachableError({
                          sinkId: id,
                          reason,
                      })
                    : interpreted.kind === 'auth_failed'
                      ? new AuditSiemSinkAuthFailedError({
                            sinkId: id,
                            httpStatus: interpreted.statusCode ?? 401,
                            reason,
                        })
                      : new AuditSiemSinkTestFailedError({
                            sinkId: id,
                            httpStatus: interpreted.statusCode,
                            reason,
                        })
            return yield* this.persistTestFailure(
                existing,
                actor,
                now,
                reason,
                error
            )
        })
    }

    private persistTestFailure(
        existing: AuditSiemSinkRecord,
        actor: AuditSiemActor,
        now: Date,
        reason: string,
        error: Error
    ): Effect.Effect<never, unknown, AuditSiemServiceRequirements> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const bounded = sanitizeAuditSiemError(reason, [], 1024)
            const updated = yield* repository.setSinkTestResult({
                id: existing.id,
                expectedRowVersion: existing.rowVersion,
                status: 'failed',
                testedAt: now,
                error: bounded,
                updatedBy: actor.userId ?? actor.label,
            })
            yield* this.recordAudit({
                actor,
                action: 'audit-siem.sink.tested',
                sinkId: existing.id,
                summary: `Tested audit SIEM sink “${existing.name}”: failed (${bounded.slice(0, 200)})`,
                method: 'POST',
                path: `/audit-stream/sinks/${existing.id}/test`,
                changedKeys: ['lastTestStatus'],
            })
            if (updated === null) {
                return yield* new AuditSiemSinkStaleError({
                    sinkId: existing.id,
                    expectedRowVersion: existing.rowVersion,
                })
            }
            return yield* Effect.fail(error)
        })
    }

    rotateCredential(
        id: string,
        input: AuditSiemRotateCredential,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['rotateCredential']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const existing = yield* repository.findSinkById(id)
            if (
                existing === null ||
                !authorizeReadSink(actor, existing.organizationId)
            ) {
                return yield* new AuditSiemSinkNotFoundError({ sinkId: id })
            }
            const permission = authorizeMutateSink(
                actor,
                existing.organizationId
            )
            if (!permission.allowed) {
                return yield* new AuditSiemSinkForbiddenError({
                    reason: permission.reason,
                })
            }
            if (existing.kind === 'syslog_tcp') {
                return yield* new AuditSiemSinkInvalidError({
                    reason: 'syslog_tcp does not use a credential.',
                    code: 'sink_credential_not_applicable',
                })
            }
            const credential = input.credential ?? generateAuditSiemCredential()
            const credentialError = validateCredential(credential)
            if (credentialError !== null) {
                return yield* new AuditSiemSinkInvalidError({
                    reason: credentialError,
                    code: 'sink_credential_invalid',
                })
            }
            const now = this.now()
            const row = yield* repository.rotateSinkCredential({
                id,
                expectedRowVersion: existing.rowVersion,
                credential,
                updatedBy: actor.userId ?? actor.label,
                now,
            })
            if (row === null) {
                return yield* new AuditSiemSinkStaleError({
                    sinkId: id,
                    expectedRowVersion: existing.rowVersion,
                })
            }
            yield* this.recordAudit({
                actor,
                action: 'audit-siem.sink.credential.rotated',
                sinkId: id,
                summary: `Rotated credential for audit SIEM sink “${row.name}”`,
                method: 'POST',
                path: `/audit-stream/sinks/${id}/rotate-credential`,
                changedKeys: ['credential'],
            })
            return {
                sink: toSinkView(row),
                credential,
                credentialShownOnce: true,
            }
        })
    }

    status(
        id: string,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['status']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const eventSource = yield* AuditSiemEventSource
            const row = yield* repository.findSinkById(id)
            if (row === null || !authorizeReadSink(actor, row.organizationId)) {
                return yield* new AuditSiemSinkNotFoundError({ sinkId: id })
            }
            const checkpoints = yield* repository.listCheckpoints(id)
            const views: AuditSiemCheckpoint[] = []
            for (const checkpoint of checkpoints) {
                const latestResult = yield* Effect.result(
                    eventSource.latestEventId({
                        source: checkpoint.source,
                        organizationId: row.organizationId,
                    })
                )
                const latestEventId =
                    latestResult._tag === 'Success'
                        ? latestResult.success
                        : null
                views.push({
                    sinkId: checkpoint.sinkId,
                    source: checkpoint.source,
                    lastDeliveredId: checkpoint.lastDeliveredId,
                    lastDeliveredAt: iso(checkpoint.lastDeliveredAt),
                    leaseOwner: checkpoint.leaseOwner,
                    leaseExpiresAt: iso(checkpoint.leaseExpiresAt),
                    nextAttemptAt: checkpoint.nextAttemptAt.toISOString(),
                    consecutiveFailures: checkpoint.consecutiveFailures,
                    lastAttemptAt: iso(checkpoint.lastAttemptAt),
                    lastAttemptStatus: checkpoint.lastAttemptStatus,
                    lastHttpStatus: checkpoint.lastHttpStatus,
                    lastError: checkpoint.lastError,
                    updatedAt: checkpoint.updatedAt.toISOString(),
                    latestEventId,
                    lagEvents:
                        latestEventId === null
                            ? null
                            : Math.max(
                                  0,
                                  latestEventId - checkpoint.lastDeliveredId
                              ),
                })
            }
            return {
                sink: toSinkView(row),
                checkpoints: views,
                generatedAt: this.now().toISOString(),
            }
        })
    }

    deliveries(
        id: string,
        query: AuditSiemDeliveriesQuery,
        actor: AuditSiemActor
    ): ReturnType<AuditSiemServiceShape['deliveries']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const row = yield* repository.findSinkById(id)
            if (row === null || !authorizeReadSink(actor, row.organizationId)) {
                return yield* new AuditSiemSinkNotFoundError({ sinkId: id })
            }
            const rows = yield* repository.listDeliveries({
                sinkId: id,
                ...(query.source === undefined ? {} : { source: query.source }),
                limit: query.limit,
            })
            return {
                items: rows.map(toDeliveryView),
                generatedAt: this.now().toISOString(),
            }
        })
    }

    private processClaim(
        claim: AuditSiemClaim,
        now: Date,
        leaseOwner: string
    ): Effect.Effect<
        AuditSiemDeliveryOutcome,
        unknown,
        AuditSiemServiceRequirements
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const eventSource = yield* AuditSiemEventSource
            const transport = yield* AuditSiemTransport
            const { sink, checkpoint } = claim
            const idlePollMs =
                this.options.idlePollMs ?? AUDIT_SIEM_WORKER_IDLE_POLL_MS
            const rows = yield* eventSource.readBatch({
                sink,
                source: checkpoint.source,
                afterId: checkpoint.lastDeliveredId,
                limit: sink.batchSize,
            })
            if (rows.length === 0) {
                yield* repository.idleCheckpoint({
                    sinkId: sink.id,
                    source: checkpoint.source,
                    leaseOwner,
                    nextAttemptAt: new Date(now.getTime() + idlePollMs),
                    now,
                })
                return {
                    kind: 'idle',
                    sinkId: sink.id,
                    source: checkpoint.source,
                }
            }
            const lastScannedId =
                rows[rows.length - 1]?.id ?? checkpoint.lastDeliveredId
            const matched = rows.filter((event) =>
                matchesAuditSiemFilter(event, {
                    sources: sink.sources,
                    actionPrefixes: sink.actionPrefixes,
                    resourceTypePrefixes: sink.resourceTypePrefixes,
                })
            )
            if (matched.length === 0) {
                yield* repository.advanceCheckpointWithoutDelivery({
                    sinkId: sink.id,
                    source: checkpoint.source,
                    leaseOwner,
                    expectedLastDeliveredId: checkpoint.lastDeliveredId,
                    lastDeliveredId: lastScannedId,
                    nextAttemptAt: now,
                    now,
                })
                return {
                    kind: 'filtered',
                    sinkId: sink.id,
                    source: checkpoint.source,
                    scannedUpTo: lastScannedId,
                    skipped: rows.length,
                }
            }
            const batch = buildAuditSiemBatch(
                sink.id,
                checkpoint.source,
                matched
            )
            const attempt = checkpoint.consecutiveFailures + 1
            const startedAt = now
            const credentialRecord = sink.hasCredential
                ? yield* repository.findSinkCredentialById(sink.id)
                : null
            const credential = credentialRecord?.credential ?? null
            const fail = (reasonInput: string, httpStatus: number | null) =>
                Effect.gen(function* () {
                    const error = sanitizeAuditSiemError(
                        reasonInput,
                        [credential],
                        1024
                    )
                    const nextAttemptAt = new Date(
                        now.getTime() +
                            retryBackoffMs(sink.retryPolicy, attempt)
                    )
                    const delivery: AuditSiemNewDelivery = {
                        source: checkpoint.source,
                        batchKey: batch.batchKey,
                        firstEventId: batch.firstEventId,
                        lastEventId: batch.lastEventId,
                        eventCount: batch.count,
                        attempt,
                        status: 'failed',
                        httpStatus,
                        error,
                        startedAt,
                        finishedAt: now,
                        deliveredAt: null,
                    }
                    const recorded = yield* repository.recordCheckpointFailure({
                        sinkId: sink.id,
                        source: checkpoint.source,
                        leaseOwner,
                        expectedLastDeliveredId: checkpoint.lastDeliveredId,
                        consecutiveFailures: attempt,
                        nextAttemptAt,
                        lastAttemptAt: now,
                        lastHttpStatus: httpStatus,
                        lastError: error,
                        delivery,
                        now,
                    })
                    if (!recorded) {
                        return {
                            kind: 'stale' as const,
                            sinkId: sink.id,
                            source: checkpoint.source,
                        }
                    }
                    return {
                        kind: 'failed' as const,
                        sinkId: sink.id,
                        source: checkpoint.source,
                        batchKey: batch.batchKey,
                        eventCount: batch.count,
                        attempt,
                        nextAttemptAt: nextAttemptAt.toISOString(),
                        error,
                        httpStatus,
                    }
                })

            if (
                sink.kind === 'splunk_hec' &&
                (credential === null || credential === '')
            ) {
                return yield* fail(
                    'sink_credential_required: splunk_hec needs a sealed HEC token; rotate the credential and retry.',
                    null
                )
            }
            let request: AuditSiemOutboundRequest
            try {
                request = buildAuditSiemBatchRequest({
                    sink: {
                        id: sink.id,
                        kind: sink.kind,
                        endpoint: sink.endpoint,
                        config: sink.config,
                        name: sink.name,
                        retryPolicy: sink.retryPolicy,
                    },
                    batch,
                    credential,
                    now,
                })
            } catch (error) {
                return yield* fail(
                    sanitizeAuditSiemError(error, [credential]),
                    null
                )
            }
            const result = yield* transport.send(request)
            const interpreted = interpretAuditSiemTransportResult(
                sink.kind,
                result
            )
            if (!interpreted.ok) {
                return yield* fail(interpreted.reason, interpreted.statusCode)
            }
            const deliveredAt = now
            const delivery: AuditSiemNewDelivery = {
                source: checkpoint.source,
                batchKey: batch.batchKey,
                firstEventId: batch.firstEventId,
                lastEventId: batch.lastEventId,
                eventCount: batch.count,
                attempt,
                status: 'delivered',
                httpStatus: interpreted.statusCode,
                error: null,
                startedAt,
                finishedAt: now,
                deliveredAt,
            }
            const committed = yield* repository.completeCheckpointSuccess({
                sinkId: sink.id,
                source: checkpoint.source,
                leaseOwner,
                expectedLastDeliveredId: checkpoint.lastDeliveredId,
                lastDeliveredId: lastScannedId,
                attempt,
                httpStatus: interpreted.statusCode,
                deliveredAt,
                delivery,
                now,
            })
            if (!committed) {
                return {
                    kind: 'stale',
                    sinkId: sink.id,
                    source: checkpoint.source,
                }
            }
            return {
                kind: 'delivered',
                sinkId: sink.id,
                source: checkpoint.source,
                batchKey: batch.batchKey,
                eventCount: batch.count,
                lastDeliveredId: lastScannedId,
                attempt,
            }
        })
    }

    processDue(): ReturnType<AuditSiemServiceShape['processDue']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* AuditSiemRepository
            const now = this.now()
            const leaseMs = Math.max(
                1_000,
                Math.trunc(this.options.leaseMs ?? AUDIT_SIEM_WORKER_LEASE_MS)
            )
            const maxClaims = Math.max(
                1,
                Math.trunc(
                    this.options.maxClaims ?? AUDIT_SIEM_WORKER_MAX_CLAIMS
                )
            )
            const baseOwner =
                this.options.leaseOwner?.() ?? `pid-${String(process.pid)}`
            const outcomes: AuditSiemDeliveryOutcome[] = []
            for (let index = 0; index < maxClaims; index += 1) {
                const leaseOwner = `${baseOwner}:${String(index)}:${randomUUID()}`
                const claim = yield* repository.claimDueCheckpoint({
                    now,
                    leaseOwner,
                    leaseExpiresAt: new Date(now.getTime() + leaseMs),
                })
                if (claim === null) break
                const result = yield* Effect.result(
                    this.processClaim(claim, now, leaseOwner)
                )
                if (result._tag === 'Failure') {
                    yield* Effect.logWarning(
                        `Audit SIEM delivery claim ${claim.sink.id}/${claim.checkpoint.source} failed: ${String(result.failure)}`
                    )
                    continue
                }
                outcomes.push(result.success)
            }
            return { outcomes }
        })
    }
}

export class AuditSiemService extends Context.Service<
    AuditSiemService,
    AuditSiemServiceShape
>()('bff/AuditSiemService') {
    static readonly live = AuditSiemServiceImpl
}

export { AuditSiemServiceImpl, toSinkView }
export type { AuditSiemSinkCredentialRecord }
