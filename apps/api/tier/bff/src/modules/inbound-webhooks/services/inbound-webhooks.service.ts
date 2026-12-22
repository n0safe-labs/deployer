import { Context, Effect } from 'effect'

import type {
    InboundWebhookEndpoint,
    InboundWebhookEndpointCreate,
    InboundWebhookEndpointList,
    InboundWebhookEndpointUpdate,
    InboundWebhookEvent,
    InboundWebhookEventList,
    InboundWebhookEventListQuery,
    InboundWebhookRotateSecret,
    InboundWebhookRotateSecretResult,
    InboundWebhookSecretReveal,
    InboundWebhookTestResult,
    InboundWebhookToggle,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    InboundWebhookEventNotFoundError,
    InboundWebhookInvalidError,
    InboundWebhookNotFoundError,
    InboundWebhookRunbookInvalidError,
    InboundWebhookRunbookUnavailableError,
    InboundWebhookStaleError,
} from '../inbound-webhooks.errors'
import {
    InboundWebhookRepository,
    type InboundWebhookEndpointAuthRecord,
    type InboundWebhookEndpointViewRecord,
    type InboundWebhookEventRecord,
} from '../inbound-webhooks.port'
import {
    extractInboundWebhookBearerToken,
    extractInboundWebhookEventType,
    generateInboundWebhookSecret,
    headerValueOf,
    idempotencyKeyFromHeaders,
    inboundWebhookErrorResponse,
    inboundWebhookResponseForEvent,
    isInboundWebhookUuid,
    isValidInboundWebhookTimestamp,
    matchesInboundWebhookEventTypes,
    normalizeInboundIdempotencyKey,
    normalizeInboundRunbookTriggerConfig,
    normalizeInboundWebhookEventTypes,
    normalizeInboundWebhookMaxPayloadBytes,
    normalizeInboundWebhookRateLimit,
    normalizeInboundWebhookSecret,
    normalizeInboundSourceIp,
    parseInboundWebhookJsonObject,
    redactInboundWebhookError,
    redactInboundWebhookPayload,
    resolveInboundTriggerDedupeKey,
    resolveInboundTriggerReason,
    verifyInboundWebhookBearerToken,
    verifyInboundWebhookHmacRequest,
    type InboundWebhookHttpResponse,
} from '../inbound-webhooks.rules'

import {
    InboundWebhookRunbookClient,
    type InboundWebhookRunbookInspection,
} from './inbound-webhook-runbook.client'

export type InboundWebhookAuditActor = {
    readonly userId: string | null
    readonly label: string
}

export type InboundWebhookServiceOptions = {
    readonly now?: () => Date
    readonly secretGenerator?: () => string
    readonly leaseMs?: number
    readonly maxTriggerAttempts?: number
    readonly batchSize?: number
}

export type InboundWebhookInboundRequest = {
    readonly endpointId: string
    readonly rawBody: Buffer | undefined
    readonly headers: Readonly<Record<string, string | string[] | undefined>>
    readonly sourceIp?: string | null | undefined
}

export type InboundWebhookRequirements =
    | InboundWebhookRepository
    | InboundWebhookRunbookClient
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

export type InboundWebhookServiceShape = {
    readonly list: () => Effect.Effect<
        InboundWebhookEndpointList,
        unknown,
        InboundWebhookRequirements
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        InboundWebhookEndpoint,
        unknown,
        InboundWebhookRequirements
    >
    readonly create: (
        actor: InboundWebhookAuditActor,
        input: InboundWebhookEndpointCreate
    ) => Effect.Effect<
        InboundWebhookSecretReveal,
        unknown,
        InboundWebhookRequirements
    >
    readonly update: (
        actor: InboundWebhookAuditActor,
        id: string,
        input: InboundWebhookEndpointUpdate
    ) => Effect.Effect<
        InboundWebhookEndpoint,
        unknown,
        InboundWebhookRequirements
    >
    readonly enable: (
        actor: InboundWebhookAuditActor,
        id: string,
        input?: InboundWebhookToggle
    ) => Effect.Effect<
        InboundWebhookEndpoint,
        unknown,
        InboundWebhookRequirements
    >
    readonly disable: (
        actor: InboundWebhookAuditActor,
        id: string,
        input?: InboundWebhookToggle
    ) => Effect.Effect<
        InboundWebhookEndpoint,
        unknown,
        InboundWebhookRequirements
    >
    readonly rotateSecret: (
        actor: InboundWebhookAuditActor,
        id: string,
        input: InboundWebhookRotateSecret
    ) => Effect.Effect<
        InboundWebhookRotateSecretResult,
        unknown,
        InboundWebhookRequirements
    >
    readonly remove: (
        actor: InboundWebhookAuditActor,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        InboundWebhookRequirements
    >
    readonly test: (
        actor: InboundWebhookAuditActor,
        id: string
    ) => Effect.Effect<
        InboundWebhookTestResult,
        unknown,
        InboundWebhookRequirements
    >
    readonly listEvents: (
        query: InboundWebhookEventListQuery
    ) => Effect.Effect<
        InboundWebhookEventList,
        unknown,
        InboundWebhookRequirements
    >
    readonly getEvent: (
        id: string
    ) => Effect.Effect<InboundWebhookEvent, unknown, InboundWebhookRequirements>
    readonly handleInbound: (
        request: InboundWebhookInboundRequest
    ) => Effect.Effect<
        InboundWebhookHttpResponse,
        unknown,
        InboundWebhookRequirements
    >
    readonly processPending: () => Effect.Effect<
        { readonly processed: number },
        unknown,
        InboundWebhookRequirements
    >
}

const MAX_SUMMARY = 240
const RATE_LIMIT_WINDOW_MS = 60_000

const boundedSummary = (value: string): string =>
    value.length > MAX_SUMMARY ? `${value.slice(0, MAX_SUMMARY)}…` : value

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

function toEndpointView(
    record: InboundWebhookEndpointViewRecord
): InboundWebhookEndpoint {
    return {
        id: record.id,
        organizationId: record.organizationId,
        projectId: record.projectId,
        name: record.name,
        enabled: record.enabled,
        authMode: record.authMode,
        eventTypes: [...record.eventTypes],
        maxPayloadBytes: record.maxPayloadBytes,
        rateLimitPerMinute: record.rateLimitPerMinute,
        runbookId: record.runbookId,
        runbookTriggerConfig: { ...record.runbookTriggerConfig },
        secretConfigured: true,
        secretRotatedAt: iso(record.secretRotatedAt),
        previousSecretExpiresAt: iso(record.previousSecretExpiresAt),
        rowVersion: record.rowVersion,
        createdBy: record.createdBy,
        updatedBy: record.updatedBy,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

function toEventView(record: InboundWebhookEventRecord): InboundWebhookEvent {
    return {
        id: record.id,
        endpointId: record.endpointId,
        organizationId: record.organizationId,
        eventType: record.eventType,
        idempotencyKey: record.idempotencyKey,
        payload: { ...record.payload },
        payloadBytes: record.payloadBytes,
        status: record.status,
        matchedRunbookId: record.matchedRunbookId,
        runbookRunId: record.runbookRunId,
        error: record.error,
        sourceIp: record.sourceIp,
        attempts: record.attempts,
        receivedAt: record.receivedAt.toISOString(),
        processedAt: iso(record.processedAt),
    }
}

const manualPathFor = (reason: string): string => {
    if (reason === 'missing') {
        return "create a runbook with triggerKind 'webhook' in Runbooks and bind it"
    }
    if (reason === 'disabled') {
        return 'enable the runbook in Runbooks or remove the binding'
    }
    if (reason === 'wrong') {
        return 'bind a runbook that belongs to this organization in Runbooks'
    }
    if (reason === 'invalid') {
        return "change the runbook trigger kind to 'webhook' in Runbooks or bind a webhook runbook"
    }
    return "open Runbooks and verify the runbook's trigger kind and organization"
}

class InboundWebhooksServiceImpl implements InboundWebhookServiceShape {
    private readonly now: () => Date
    private readonly secretGenerator: () => string
    private readonly leaseMs: number
    private readonly maxTriggerAttempts: number
    private readonly batchSize: number

    constructor(options: InboundWebhookServiceOptions = {}) {
        this.now = options.now ?? (() => new Date())
        this.secretGenerator =
            options.secretGenerator ?? generateInboundWebhookSecret
        this.leaseMs = options.leaseMs ?? 60_000
        this.maxTriggerAttempts = options.maxTriggerAttempts ?? 3
        this.batchSize = options.batchSize ?? 25
    }

    private audit(input: {
        readonly actorUserId: string | null
        readonly actorLabel: string
        readonly action: string
        readonly resourceType: string
        readonly resourceId?: string
        readonly summary: string
        readonly method: string
        readonly path: string
        readonly status: number
        readonly changedKeys?: readonly string[]
    }): Effect.Effect<
        void,
        never,
        PlatformAuditService | PlatformAuditRepository | DatabasePort
    > {
        return Effect.gen(function* () {
            const audit = yield* PlatformAuditService
            yield* audit.recordQuietly({
                actorUserId: input.actorUserId,
                actorLabel: input.actorLabel,
                action: input.action,
                resourceType: input.resourceType,
                ...(input.resourceId === undefined
                    ? {}
                    : { resourceId: input.resourceId }),
                summary: boundedSummary(input.summary),
                metadata:
                    input.changedKeys === undefined
                        ? requestAuditMetadata(
                              input.method,
                              input.path,
                              input.status
                          )
                        : requestAuditMetadata(
                              input.method,
                              input.path,
                              input.status,
                              input.changedKeys
                          ),
            })
        })
    }

    private invalid(reason: string): InboundWebhookInvalidError {
        return new InboundWebhookInvalidError({ reason })
    }

    private validateRunbookBinding(
        organizationId: string,
        runbookId: string
    ): Effect.Effect<
        {
            readonly id: string
            readonly name: string
            readonly enabled: true
            readonly triggerKind: 'webhook'
        },
        | InboundWebhookRunbookInvalidError
        | InboundWebhookRunbookUnavailableError,
        InboundWebhookRunbookClient
    > {
        return Effect.gen(function* () {
            const client = yield* InboundWebhookRunbookClient
            const inspection: InboundWebhookRunbookInspection =
                yield* client.inspectRunbook({ runbookId })
            if (!inspection.ok) {
                if (inspection.code === 'runbook_unavailable') {
                    return yield* new InboundWebhookRunbookUnavailableError({
                        dependency: 'runtime runbooks service',
                        reason: inspection.reason,
                        manualPath:
                            'verify the runtime service is reachable and the node platform secret is configured, then retry the test',
                    })
                }
                return yield* new InboundWebhookRunbookInvalidError({
                    code: 'runbook_missing',
                    runbookId,
                    reason: inspection.reason,
                    manualPath: manualPathFor('missing'),
                })
            }
            const runbook = inspection.runbook
            if (runbook.organizationId !== organizationId) {
                return yield* new InboundWebhookRunbookInvalidError({
                    code: 'runbook_wrong_organization',
                    runbookId,
                    reason: `runbook '${runbookId}' belongs to another organization`,
                    manualPath: manualPathFor('wrong'),
                })
            }
            if (!runbook.enabled) {
                return yield* new InboundWebhookRunbookInvalidError({
                    code: 'runbook_disabled',
                    runbookId,
                    reason: `runbook '${runbook.name}' is disabled`,
                    manualPath: manualPathFor('disabled'),
                })
            }
            if (runbook.triggerKind !== 'webhook') {
                return yield* new InboundWebhookRunbookInvalidError({
                    code: 'runbook_invalid_trigger',
                    runbookId,
                    reason: `runbook '${runbook.name}' has triggerKind '${runbook.triggerKind}', not 'webhook'`,
                    manualPath: manualPathFor('invalid'),
                })
            }
            return {
                id: runbook.id,
                name: runbook.name,
                enabled: true as const,
                triggerKind: 'webhook' as const,
            }
        })
    }

    private auditEventOutcome(
        event: InboundWebhookEventRecord,
        httpStatus: number
    ): Effect.Effect<
        void,
        never,
        PlatformAuditService | PlatformAuditRepository | DatabasePort
    > {
        const run =
            event.runbookRunId === null ? '' : ` run ${event.runbookRunId}`
        return this.audit({
            actorUserId: null,
            actorLabel: 'system:inbound-webhook',
            action: `inbound_webhook.event.${event.status}`,
            resourceType: 'inbound_webhook_event',
            resourceId: event.id,
            summary: `Inbound webhook event ${event.id} on endpoint ${event.endpointId}: ${event.status}${run}`,
            method: 'POST',
            path: `/inbound-webhooks/${event.endpointId}`,
            status: httpStatus,
        })
    }

    list(): ReturnType<InboundWebhookServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* InboundWebhookRepository
            const rows = yield* repository.listEndpoints(
                currentOrganizationId()
            )
            return { items: rows.map(toEndpointView) }
        })
    }

    get(id: string): ReturnType<InboundWebhookServiceShape['get']> {
        return Effect.gen(function* () {
            const repository = yield* InboundWebhookRepository
            const row = yield* repository.findEndpointById(
                id,
                currentOrganizationId()
            )
            if (row === null) {
                return yield* new InboundWebhookNotFoundError({
                    endpointId: id,
                })
            }
            return toEndpointView(row)
        })
    }

    create(
        actor: InboundWebhookAuditActor,
        input: InboundWebhookEndpointCreate
    ): ReturnType<InboundWebhookServiceShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const organizationId = currentOrganizationId()
            const name = input.name.trim()
            if (name.length === 0 || name.length > 120) {
                return yield* this.invalid(
                    'A name is required and must be at most 120 characters.'
                )
            }
            const eventTypes = normalizeInboundWebhookEventTypes(
                input.eventTypes
            )
            if (!eventTypes.ok) {
                return yield* this.invalid(eventTypes.reason)
            }
            const maxPayload = normalizeInboundWebhookMaxPayloadBytes(
                input.maxPayloadBytes
            )
            if (!maxPayload.ok) {
                return yield* this.invalid(maxPayload.reason)
            }
            const rateLimit = normalizeInboundWebhookRateLimit(
                input.rateLimitPerMinute
            )
            if (!rateLimit.ok) {
                return yield* this.invalid(rateLimit.reason)
            }
            const triggerConfig = normalizeInboundRunbookTriggerConfig(
                input.runbookTriggerConfig
            )
            if (!triggerConfig.ok) {
                return yield* this.invalid(triggerConfig.reason)
            }
            const secret = normalizeInboundWebhookSecret(
                input.secret,
                this.secretGenerator
            )
            if (!secret.ok) {
                return yield* this.invalid(secret.reason)
            }
            const runbookId = input.runbookId ?? null
            if (runbookId !== null) {
                yield* this.validateRunbookBinding(organizationId, runbookId)
            }
            const record = yield* repository.insertEndpoint({
                organizationId,
                projectId: input.projectId ?? null,
                name,
                enabled: input.enabled,
                authMode: input.authMode,
                secret: secret.secret,
                eventTypes: eventTypes.eventTypes,
                maxPayloadBytes: maxPayload.value,
                rateLimitPerMinute: rateLimit.value,
                runbookId,
                runbookTriggerConfig: triggerConfig.config,
                createdBy: actor.userId,
            })
            yield* this.audit({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'inbound_webhook.endpoint.created',
                resourceType: 'inbound_webhook',
                resourceId: record.id,
                summary: `Created inbound webhook '${record.name}' (${record.authMode})`,
                method: 'POST',
                path: '/inbound-webhooks',
                status: 200,
                changedKeys: [
                    'name',
                    'authMode',
                    'eventTypes',
                    'maxPayloadBytes',
                    'rateLimitPerMinute',
                    'runbookId',
                    'runbookTriggerConfig',
                ],
            })
            return { endpoint: toEndpointView(record), secret: secret.secret }
        })
    }

    update(
        actor: InboundWebhookAuditActor,
        id: string,
        input: InboundWebhookEndpointUpdate
    ): ReturnType<InboundWebhookServiceShape['update']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const organizationId = currentOrganizationId()
            const current = yield* repository.findEndpointById(
                id,
                organizationId
            )
            if (current === null) {
                return yield* new InboundWebhookNotFoundError({
                    endpointId: id,
                })
            }
            if (input.expectedRowVersion !== current.rowVersion) {
                return yield* new InboundWebhookStaleError({
                    endpointId: id,
                    expectedRowVersion: input.expectedRowVersion,
                })
            }
            let name: string | undefined
            if (input.name !== undefined) {
                name = input.name.trim()
                if (name.length === 0 || name.length > 120) {
                    return yield* this.invalid(
                        'A name is required and must be at most 120 characters.'
                    )
                }
            }
            let eventTypes: string[] | undefined
            if (input.eventTypes !== undefined) {
                const normalized = normalizeInboundWebhookEventTypes(
                    input.eventTypes
                )
                if (!normalized.ok) {
                    return yield* this.invalid(normalized.reason)
                }
                eventTypes = normalized.eventTypes
            }
            let maxPayloadBytes: number | undefined
            if (input.maxPayloadBytes !== undefined) {
                const normalized = normalizeInboundWebhookMaxPayloadBytes(
                    input.maxPayloadBytes
                )
                if (!normalized.ok) {
                    return yield* this.invalid(normalized.reason)
                }
                maxPayloadBytes = normalized.value
            }
            let rateLimitPerMinute: number | undefined
            if (input.rateLimitPerMinute !== undefined) {
                const normalized = normalizeInboundWebhookRateLimit(
                    input.rateLimitPerMinute
                )
                if (!normalized.ok) {
                    return yield* this.invalid(normalized.reason)
                }
                rateLimitPerMinute = normalized.value
            }
            let triggerConfig:
                | { readonly dedupeKey?: string; readonly reason?: string }
                | undefined
            if (input.runbookTriggerConfig !== undefined) {
                const normalized = normalizeInboundRunbookTriggerConfig(
                    input.runbookTriggerConfig
                )
                if (!normalized.ok) {
                    return yield* this.invalid(normalized.reason)
                }
                triggerConfig = normalized.config
            }
            if (input.runbookId !== undefined && input.runbookId !== null) {
                yield* this.validateRunbookBinding(
                    organizationId,
                    input.runbookId
                )
            }
            const updated = yield* repository.updateEndpoint(
                id,
                organizationId,
                input.expectedRowVersion,
                {
                    ...(name === undefined ? {} : { name }),
                    ...(input.projectId === undefined
                        ? {}
                        : { projectId: input.projectId }),
                    ...(input.enabled === undefined
                        ? {}
                        : { enabled: input.enabled }),
                    ...(input.authMode === undefined
                        ? {}
                        : { authMode: input.authMode }),
                    ...(eventTypes === undefined ? {} : { eventTypes }),
                    ...(maxPayloadBytes === undefined
                        ? {}
                        : { maxPayloadBytes }),
                    ...(rateLimitPerMinute === undefined
                        ? {}
                        : { rateLimitPerMinute }),
                    ...(input.runbookId === undefined
                        ? {}
                        : { runbookId: input.runbookId }),
                    ...(triggerConfig === undefined
                        ? {}
                        : { runbookTriggerConfig: triggerConfig }),
                    updatedBy: actor.userId,
                }
            )
            if (updated === null) {
                return yield* new InboundWebhookStaleError({
                    endpointId: id,
                    expectedRowVersion: input.expectedRowVersion,
                })
            }
            const changedKeys = Object.keys(input).filter(
                (key) => key !== 'expectedRowVersion'
            )
            yield* this.audit({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'inbound_webhook.endpoint.updated',
                resourceType: 'inbound_webhook',
                resourceId: id,
                summary: `Updated inbound webhook '${updated.name}'`,
                method: 'PATCH',
                path: `/inbound-webhooks/${id}`,
                status: 200,
                changedKeys,
            })
            return toEndpointView(updated)
        })
    }

    private setEnabled(
        actor: InboundWebhookAuditActor,
        id: string,
        enabled: boolean,
        input?: InboundWebhookToggle
    ): ReturnType<InboundWebhookServiceShape['enable']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const organizationId = currentOrganizationId()
            const current = yield* repository.findEndpointById(
                id,
                organizationId
            )
            if (current === null) {
                return yield* new InboundWebhookNotFoundError({
                    endpointId: id,
                })
            }
            const expected = input?.expectedRowVersion ?? current.rowVersion
            if (expected !== current.rowVersion) {
                return yield* new InboundWebhookStaleError({
                    endpointId: id,
                    expectedRowVersion: expected,
                })
            }
            if (current.enabled === enabled) {
                return toEndpointView(current)
            }
            const updated = yield* repository.updateEndpoint(
                id,
                organizationId,
                current.rowVersion,
                { enabled, updatedBy: actor.userId }
            )
            if (updated === null) {
                return yield* new InboundWebhookStaleError({
                    endpointId: id,
                    expectedRowVersion: current.rowVersion,
                })
            }
            yield* this.audit({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: enabled
                    ? 'inbound_webhook.endpoint.enabled'
                    : 'inbound_webhook.endpoint.disabled',
                resourceType: 'inbound_webhook',
                resourceId: id,
                summary: `${enabled ? 'Enabled' : 'Disabled'} inbound webhook '${updated.name}'`,
                method: 'POST',
                path: `/inbound-webhooks/${id}/${enabled ? 'enable' : 'disable'}`,
                status: 200,
                changedKeys: ['enabled'],
            })
            return toEndpointView(updated)
        })
    }

    enable(
        actor: InboundWebhookAuditActor,
        id: string,
        input?: InboundWebhookToggle
    ): ReturnType<InboundWebhookServiceShape['enable']> {
        return this.setEnabled(actor, id, true, input)
    }

    disable(
        actor: InboundWebhookAuditActor,
        id: string,
        input?: InboundWebhookToggle
    ): ReturnType<InboundWebhookServiceShape['disable']> {
        return this.setEnabled(actor, id, false, input)
    }

    rotateSecret(
        actor: InboundWebhookAuditActor,
        id: string,
        input: InboundWebhookRotateSecret
    ): ReturnType<InboundWebhookServiceShape['rotateSecret']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const organizationId = currentOrganizationId()
            const current = yield* repository.findEndpointWithSecrets(
                id,
                organizationId
            )
            if (current === null) {
                return yield* new InboundWebhookNotFoundError({
                    endpointId: id,
                })
            }
            const expected = input.expectedRowVersion ?? current.rowVersion
            if (expected !== current.rowVersion) {
                return yield* new InboundWebhookStaleError({
                    endpointId: id,
                    expectedRowVersion: expected,
                })
            }
            const secret = normalizeInboundWebhookSecret(
                input.secret,
                this.secretGenerator
            )
            if (!secret.ok) {
                return yield* this.invalid(secret.reason)
            }
            const graceSeconds = input.graceSeconds
            if (
                !Number.isInteger(graceSeconds) ||
                graceSeconds < 0 ||
                graceSeconds > 86_400
            ) {
                return yield* this.invalid(
                    'graceSeconds must be an integer between 0 and 86400.'
                )
            }
            const at = this.now()
            const previousSecretExpiresAt =
                graceSeconds === 0
                    ? null
                    : new Date(at.getTime() + graceSeconds * 1_000)
            const updated = yield* repository.rotateEndpointSecret(
                id,
                organizationId,
                current.rowVersion,
                {
                    secret: secret.secret,
                    previousSecret:
                        previousSecretExpiresAt === null
                            ? null
                            : current.secret,
                    previousSecretExpiresAt,
                    secretRotatedAt: at,
                    updatedBy: actor.userId,
                }
            )
            if (updated === null) {
                return yield* new InboundWebhookStaleError({
                    endpointId: id,
                    expectedRowVersion: current.rowVersion,
                })
            }
            yield* this.audit({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'inbound_webhook.endpoint.secret_rotated',
                resourceType: 'inbound_webhook',
                resourceId: id,
                summary: `Rotated inbound webhook secret for '${updated.name}' (grace ${String(graceSeconds)}s)`,
                method: 'POST',
                path: `/inbound-webhooks/${id}/rotate-secret`,
                status: 200,
                changedKeys: ['secret'],
            })
            return {
                endpoint: toEndpointView(updated),
                secret: secret.secret,
                previousSecretExpiresAt: iso(previousSecretExpiresAt),
            }
        })
    }

    remove(
        actor: InboundWebhookAuditActor,
        id: string
    ): ReturnType<InboundWebhookServiceShape['remove']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const organizationId = currentOrganizationId()
            const current = yield* repository.findEndpointById(
                id,
                organizationId
            )
            if (current === null) {
                return yield* new InboundWebhookNotFoundError({
                    endpointId: id,
                })
            }
            const removed = yield* repository.removeEndpoint(id, organizationId)
            if (!removed) {
                return yield* new InboundWebhookNotFoundError({
                    endpointId: id,
                })
            }
            yield* this.audit({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'inbound_webhook.endpoint.deleted',
                resourceType: 'inbound_webhook',
                resourceId: id,
                summary: `Deleted inbound webhook '${current.name}'`,
                method: 'DELETE',
                path: `/inbound-webhooks/${id}`,
                status: 200,
            })
            return { deleted: true as const }
        })
    }

    test(
        actor: InboundWebhookAuditActor,
        id: string
    ): ReturnType<InboundWebhookServiceShape['test']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const organizationId = currentOrganizationId()
            const endpoint = yield* repository.findEndpointById(
                id,
                organizationId
            )
            if (endpoint === null) {
                return yield* new InboundWebhookNotFoundError({
                    endpointId: id,
                })
            }
            const checkedAt = this.now().toISOString()
            if (endpoint.runbookId === null) {
                yield* this.audit({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'inbound_webhook.endpoint.tested',
                    resourceType: 'inbound_webhook',
                    resourceId: id,
                    summary: `Tested inbound webhook '${endpoint.name}': no runbook bound`,
                    method: 'POST',
                    path: `/inbound-webhooks/${id}/test`,
                    status: 200,
                })
                return {
                    ok: true as const,
                    endpointId: endpoint.id,
                    runbook: null,
                    reason: null,
                    checkedAt,
                }
            }
            const binding = yield* this.validateRunbookBinding(
                organizationId,
                endpoint.runbookId
            ).pipe(Effect.result)
            if (binding._tag === 'Failure') {
                const error = binding.failure
                yield* this.audit({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'inbound_webhook.endpoint.tested',
                    resourceType: 'inbound_webhook',
                    resourceId: id,
                    summary: `Inbound webhook binding test refused for '${endpoint.name}'`,
                    method: 'POST',
                    path: `/inbound-webhooks/${id}/test`,
                    status: 400,
                })
                return yield* error
            }
            yield* this.audit({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'inbound_webhook.endpoint.tested',
                resourceType: 'inbound_webhook',
                resourceId: id,
                summary: `Tested inbound webhook '${endpoint.name}': runbook '${binding.success.name}' is valid`,
                method: 'POST',
                path: `/inbound-webhooks/${id}/test`,
                status: 200,
            })
            return {
                ok: true as const,
                endpointId: endpoint.id,
                runbook: {
                    id: binding.success.id,
                    name: binding.success.name,
                    enabled: true,
                    triggerKind: 'webhook' as const,
                },
                reason: null,
                checkedAt,
            }
        })
    }

    listEvents(
        query: InboundWebhookEventListQuery
    ): ReturnType<InboundWebhookServiceShape['listEvents']> {
        return Effect.gen(function* () {
            const repository = yield* InboundWebhookRepository
            const rows = yield* repository.listEvents(currentOrganizationId(), {
                ...(query.endpointId === undefined
                    ? {}
                    : { endpointId: query.endpointId }),
                ...(query.status === undefined ? {} : { status: query.status }),
                limit: query.limit,
            })
            return { items: rows.map(toEventView) }
        })
    }

    getEvent(id: string): ReturnType<InboundWebhookServiceShape['getEvent']> {
        return Effect.gen(function* () {
            const repository = yield* InboundWebhookRepository
            const row = yield* repository.findEventById(
                id,
                currentOrganizationId()
            )
            if (row === null) {
                return yield* new InboundWebhookEventNotFoundError({
                    eventId: id,
                })
            }
            return toEventView(row)
        })
    }

    private processClaimedEvent(
        event: InboundWebhookEventRecord
    ): Effect.Effect<
        InboundWebhookEventRecord,
        unknown,
        InboundWebhookRequirements
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const endpoint = yield* repository.findEndpointInternal(
                event.endpointId
            )
            const at = this.now()
            if (endpoint === null) {
                const settled =
                    (yield* repository.settleEvent(event.id, {
                        status: 'trigger_failed',
                        matchedRunbookId: null,
                        runbookRunId: null,
                        error: 'endpoint_missing: the endpoint was deleted before the event was processed',
                        processedAt: at,
                        nextAttemptAt: null,
                        lockedUntil: null,
                    })) ?? event
                yield* this.auditEventOutcome(settled, 502)
                return settled
            }
            if (!endpoint.enabled) {
                const settled =
                    (yield* repository.settleEvent(event.id, {
                        status: 'trigger_failed',
                        matchedRunbookId: endpoint.runbookId,
                        runbookRunId: null,
                        error: 'endpoint_disabled: the endpoint was disabled before the event was processed',
                        processedAt: at,
                        nextAttemptAt: null,
                        lockedUntil: null,
                    })) ?? event
                yield* this.auditEventOutcome(settled, 502)
                return settled
            }
            if (
                !matchesInboundWebhookEventTypes(
                    endpoint.eventTypes,
                    event.eventType
                )
            ) {
                const settled =
                    (yield* repository.settleEvent(event.id, {
                        status: 'unmatched',
                        matchedRunbookId: null,
                        runbookRunId: null,
                        error: null,
                        processedAt: at,
                        nextAttemptAt: null,
                        lockedUntil: null,
                    })) ?? event
                yield* this.auditEventOutcome(settled, 202)
                return settled
            }
            if (endpoint.runbookId === null) {
                const settled =
                    (yield* repository.settleEvent(event.id, {
                        status: 'verified',
                        matchedRunbookId: null,
                        runbookRunId: null,
                        error: null,
                        processedAt: at,
                        nextAttemptAt: null,
                        lockedUntil: null,
                    })) ?? event
                yield* this.auditEventOutcome(settled, 200)
                return settled
            }
            const client = yield* InboundWebhookRunbookClient
            const config = endpoint.runbookTriggerConfig
            const outcome = yield* client.triggerSystem({
                runbookId: endpoint.runbookId,
                organizationId: event.organizationId,
                dedupeKey: resolveInboundTriggerDedupeKey(config, event),
                reason: resolveInboundTriggerReason(
                    config,
                    endpoint.name,
                    event.eventType
                ),
                deliveryId: event.idempotencyKey ?? event.id,
            })
            if (outcome.ok) {
                const settled =
                    (yield* repository.settleEvent(event.id, {
                        status: 'triggered',
                        matchedRunbookId: endpoint.runbookId,
                        runbookRunId: outcome.run.id,
                        error: null,
                        processedAt: at,
                        nextAttemptAt: null,
                        lockedUntil: null,
                    })) ?? event
                yield* this.auditEventOutcome(settled, 200)
                return settled
            }
            const error = redactInboundWebhookError(
                `${outcome.code}: ${outcome.reason}`
            )
            const settled =
                (yield* repository.settleEvent(event.id, {
                    status: 'trigger_failed',
                    matchedRunbookId: endpoint.runbookId,
                    runbookRunId: null,
                    error,
                    processedAt: at,
                    nextAttemptAt: null,
                    lockedUntil: null,
                })) ?? event
            yield* this.auditEventOutcome(settled, 502)
            return settled
        })
    }

    private processEventById(
        eventId: string
    ): Effect.Effect<
        InboundWebhookEventRecord | null,
        unknown,
        InboundWebhookRequirements
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const at = this.now()
            const claimed = yield* repository.claimReceivedEvent(
                eventId,
                at,
                new Date(at.getTime() + this.leaseMs)
            )
            if (claimed === null) {
                return yield* repository.findEventByIdAny(eventId)
            }
            return yield* this.processClaimedEvent(claimed)
        })
    }

    processPending(): ReturnType<InboundWebhookServiceShape['processPending']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const at = this.now()
            const due = yield* repository.listReceivedEventsDue(
                at,
                this.batchSize
            )
            let processed = 0
            for (const event of due) {
                if (event.attempts >= this.maxTriggerAttempts) {
                    const settled =
                        (yield* repository.settleEvent(event.id, {
                            status: 'trigger_failed',
                            matchedRunbookId: event.matchedRunbookId,
                            runbookRunId: null,
                            error: 'trigger_attempts_exhausted: processing attempts exceeded before settlement',
                            processedAt: at,
                            nextAttemptAt: null,
                            lockedUntil: null,
                        })) ?? event
                    yield* this.auditEventOutcome(settled, 502)
                    processed += 1
                    continue
                }
                const claimed = yield* repository.claimReceivedEvent(
                    event.id,
                    at,
                    new Date(at.getTime() + this.leaseMs)
                )
                if (claimed === null) continue
                yield* this.processClaimedEvent(claimed)
                processed += 1
            }
            return { processed }
        })
    }

    handleInbound(
        request: InboundWebhookInboundRequest
    ): ReturnType<InboundWebhookServiceShape['handleInbound']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* InboundWebhookRepository
            const at = this.now()
            const nowMs = at.getTime()
            if (!isInboundWebhookUuid(request.endpointId)) {
                return inboundWebhookErrorResponse(
                    404,
                    'inbound_webhook_not_found',
                    'No such inbound webhook endpoint.'
                )
            }
            const endpoint = yield* repository.findEndpointForInbound(
                request.endpointId
            )
            if (!endpoint?.enabled) {
                return inboundWebhookErrorResponse(
                    404,
                    'inbound_webhook_not_found',
                    'No such inbound webhook endpoint.'
                )
            }
            const rawBody = request.rawBody
            if (rawBody === undefined || !Buffer.isBuffer(rawBody)) {
                return inboundWebhookErrorResponse(
                    400,
                    'inbound_webhook_raw_body_unavailable',
                    'The exact request bytes were not retained; retain rawBody for /inbound-webhooks/* before parsing.'
                )
            }
            if (rawBody.length > endpoint.maxPayloadBytes) {
                return inboundWebhookErrorResponse(
                    413,
                    'inbound_webhook_payload_too_large',
                    `Payload exceeds the configured limit of ${String(endpoint.maxPayloadBytes)} bytes.`,
                    { maxPayloadBytes: endpoint.maxPayloadBytes }
                )
            }
            const authenticated = this.authenticate(
                endpoint,
                request,
                rawBody,
                nowMs
            )
            if (!authenticated) {
                return inboundWebhookErrorResponse(
                    401,
                    'inbound_webhook_unauthorized',
                    'The inbound webhook credential is missing or invalid.'
                )
            }
            const sourceIp = normalizeInboundSourceIp(request.sourceIp)
            const headerKey = idempotencyKeyFromHeaders(request.headers)
            if (!headerKey.ok) {
                return inboundWebhookErrorResponse(
                    400,
                    'inbound_webhook_invalid_idempotency_key',
                    'The idempotency key must be at most 200 characters.'
                )
            }
            if (headerKey.key !== null) {
                const existing = yield* repository.findEventByIdempotencyKey(
                    endpoint.id,
                    headerKey.key
                )
                if (existing !== null) {
                    return inboundWebhookResponseForEvent(existing, true)
                }
            }
            const parsed = parseInboundWebhookJsonObject(rawBody)
            if (!parsed.ok) {
                const inserted = yield* repository.insertEvent({
                    endpointId: endpoint.id,
                    organizationId: endpoint.organizationId,
                    eventType: 'invalid_payload',
                    idempotencyKey: headerKey.key,
                    payload: {},
                    payloadBytes: rawBody.length,
                    status: 'rejected',
                    error: redactInboundWebhookError(
                        `invalid_json: ${parsed.reason}`
                    ),
                    sourceIp,
                    receivedAt: at,
                    processedAt: at,
                })
                if (!inserted.inserted) {
                    return inboundWebhookResponseForEvent(inserted.event, true)
                }
                yield* this.auditEventOutcome(inserted.event, 400)
                return inboundWebhookResponseForEvent(inserted.event, false)
            }
            const payload = parsed.value
            const eventType = extractInboundWebhookEventType(
                payload,
                headerValueOf(request.headers, 'x-deployer-event')
            )
            const bodyKey =
                headerKey.key !== null
                    ? ({ ok: true, key: headerKey.key } as const)
                    : normalizeInboundIdempotencyKey(payload.idempotencyKey)
            if (eventType === null || !bodyKey.ok) {
                const error = !bodyKey.ok
                    ? 'invalid_idempotency_key: the idempotency key must be at most 200 characters'
                    : 'invalid_event_type: provide a bounded eventType string (or x-deployer-event header)'
                const inserted = yield* repository.insertEvent({
                    endpointId: endpoint.id,
                    organizationId: endpoint.organizationId,
                    eventType: eventType ?? 'invalid_payload',
                    idempotencyKey: bodyKey.ok ? bodyKey.key : null,
                    payload: redactInboundWebhookPayload(payload) as Record<
                        string,
                        unknown
                    >,
                    payloadBytes: rawBody.length,
                    status: 'rejected',
                    error,
                    sourceIp,
                    receivedAt: at,
                    processedAt: at,
                })
                if (!inserted.inserted) {
                    return inboundWebhookResponseForEvent(inserted.event, true)
                }
                yield* this.auditEventOutcome(inserted.event, 400)
                return inboundWebhookResponseForEvent(inserted.event, false)
            }
            const idempotencyKey = bodyKey.key
            if (headerKey.key === null && idempotencyKey !== null) {
                const existing = yield* repository.findEventByIdempotencyKey(
                    endpoint.id,
                    idempotencyKey
                )
                if (existing !== null) {
                    return inboundWebhookResponseForEvent(existing, true)
                }
            }
            const redactedPayload = redactInboundWebhookPayload(
                payload
            ) as Record<string, unknown>
            const since = new Date(nowMs - RATE_LIMIT_WINDOW_MS)
            const recent = yield* repository.countEventsSince(
                endpoint.id,
                since
            )
            if (recent >= endpoint.rateLimitPerMinute) {
                const inserted = yield* repository.insertEvent({
                    endpointId: endpoint.id,
                    organizationId: endpoint.organizationId,
                    eventType,
                    idempotencyKey: null,
                    payload: redactedPayload,
                    payloadBytes: rawBody.length,
                    status: 'rate_limited',
                    error: `rate_limited: more than ${String(endpoint.rateLimitPerMinute)} events in the last minute`,
                    sourceIp,
                    receivedAt: at,
                    processedAt: at,
                })
                yield* this.auditEventOutcome(inserted.event, 429)
                return inboundWebhookResponseForEvent(inserted.event, false)
            }
            const inserted = yield* repository.insertEvent({
                endpointId: endpoint.id,
                organizationId: endpoint.organizationId,
                eventType,
                idempotencyKey,
                payload: redactedPayload,
                payloadBytes: rawBody.length,
                status: 'received',
                sourceIp,
                receivedAt: at,
            })
            if (!inserted.inserted) {
                return inboundWebhookResponseForEvent(inserted.event, true)
            }
            const settled =
                (yield* this.processEventById(inserted.event.id)) ??
                inserted.event
            return inboundWebhookResponseForEvent(settled, false)
        })
    }

    private authenticate(
        endpoint: InboundWebhookEndpointAuthRecord,
        request: InboundWebhookInboundRequest,
        rawBody: Buffer,
        nowMs: number
    ): boolean {
        if (endpoint.authMode === 'hmac_sha256') {
            const signature = headerValueOf(
                request.headers,
                'x-deployer-signature'
            )
            const timestamp = headerValueOf(
                request.headers,
                'x-deployer-timestamp'
            )
            if (!isValidInboundWebhookTimestamp(timestamp, nowMs)) {
                return false
            }
            return verifyInboundWebhookHmacRequest({
                secret: endpoint.secret,
                previousSecret: endpoint.previousSecret,
                previousSecretExpiresAt: endpoint.previousSecretExpiresAt,
                signature,
                timestamp,
                rawBody,
                nowMs,
            })
        }
        const token = extractInboundWebhookBearerToken({
            authorization: headerValueOf(request.headers, 'authorization'),
            xWebhookSecret: headerValueOf(request.headers, 'x-webhook-secret'),
        })
        return verifyInboundWebhookBearerToken({
            secret: endpoint.secret,
            previousSecret: endpoint.previousSecret,
            previousSecretExpiresAt: endpoint.previousSecretExpiresAt,
            token,
            nowMs,
        })
    }
}

export class InboundWebhooksService extends Context.Service<
    InboundWebhooksService,
    InboundWebhookServiceShape
>()('bff/InboundWebhooksService') {
    static readonly live = InboundWebhooksServiceImpl
}
