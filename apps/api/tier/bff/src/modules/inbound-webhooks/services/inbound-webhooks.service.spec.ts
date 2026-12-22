import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    InboundWebhookEndpointCreate,
    InboundWebhookEndpointUpdate,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import {
    PlatformAuditService,
    type PlatformAuditEventInput,
} from '../../platform-audit/services/platform-audit.service'
import {
    InboundWebhookEventNotFoundError,
    InboundWebhookNotFoundError,
    InboundWebhookRunbookInvalidError,
    InboundWebhookRunbookUnavailableError,
    InboundWebhookStaleError,
} from '../inbound-webhooks.errors'
import {
    InboundWebhookRepository,
    type InboundWebhookEndpointAuthRecord,
    type InboundWebhookEndpointInsert,
    type InboundWebhookEndpointPatch,
    type InboundWebhookEndpointViewRecord,
    type InboundWebhookEventInsert,
    type InboundWebhookEventListInput,
    type InboundWebhookEventRecord,
    type InboundWebhookEventSettlePatch,
    type InboundWebhookRepositoryShape,
    type InboundWebhookSecretRotationPatch,
} from '../inbound-webhooks.port'
import { signInboundWebhookBody } from '../inbound-webhooks.rules'

import {
    InboundWebhookRunbookClient,
    type InboundWebhookRunbookInspection,
    type InboundWebhookTriggerOutcome,
} from './inbound-webhook-runbook.client'
import {
    InboundWebhooksService,
    type InboundWebhookAuditActor,
} from './inbound-webhooks.service'

const ORG_A = 'org-a'
const ORG_B = 'org-b'
const NOW = new Date('2026-12-16T12:00:00.000Z')
const ACTOR: InboundWebhookAuditActor = {
    userId: 'admin-1',
    label: 'Ada Lovelace',
}

function nextUuidFactory() {
    let seq = 0
    return () => {
        seq += 1
        return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`
    }
}

function toEndpointView(
    row: InboundWebhookEndpointAuthRecord
): InboundWebhookEndpointViewRecord {
    const { secret: _secret, previousSecret: _previousSecret, ...view } = row
    return view
}

class FakeInboundWebhookRepository {
    readonly endpoints = new Map<string, InboundWebhookEndpointAuthRecord>()
    readonly events = new Map<string, InboundWebhookEventRecord>()
    readonly nextId = nextUuidFactory()
    eventSeq = 0

    shape(): InboundWebhookRepositoryShape {
        return {
            listEndpoints: (organizationId) =>
                Effect.succeed(
                    [...this.endpoints.values()]
                        .filter((row) => row.organizationId === organizationId)
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .slice(0, 200)
                        .map(toEndpointView)
                ),
            findEndpointById: (id, organizationId) => {
                const row = this.endpoints.get(id)
                return Effect.succeed(
                    row?.organizationId === organizationId
                        ? toEndpointView(row)
                        : null
                )
            },
            findEndpointWithSecrets: (id, organizationId) => {
                const row = this.endpoints.get(id)
                return Effect.succeed(
                    row?.organizationId === organizationId ? row : null
                )
            },
            findEndpointForInbound: (id) =>
                Effect.succeed(this.endpoints.get(id) ?? null),
            findEndpointInternal: (id) => {
                const row = this.endpoints.get(id)
                return Effect.succeed(
                    row === undefined ? null : toEndpointView(row)
                )
            },
            insertEndpoint: (input: InboundWebhookEndpointInsert) => {
                const id = this.nextId()
                const row: InboundWebhookEndpointAuthRecord = {
                    id,
                    organizationId: input.organizationId,
                    projectId: input.projectId,
                    name: input.name,
                    enabled: input.enabled,
                    authMode: input.authMode,
                    eventTypes: [...input.eventTypes],
                    maxPayloadBytes: input.maxPayloadBytes,
                    rateLimitPerMinute: input.rateLimitPerMinute,
                    runbookId: input.runbookId,
                    runbookTriggerConfig: { ...input.runbookTriggerConfig },
                    secretRotatedAt: null,
                    previousSecretExpiresAt: null,
                    rowVersion: 1,
                    createdBy: input.createdBy,
                    updatedBy: input.createdBy,
                    createdAt: NOW,
                    updatedAt: NOW,
                    secret: input.secret,
                    previousSecret: null,
                }
                this.endpoints.set(id, row)
                return Effect.succeed(toEndpointView(row))
            },
            updateEndpoint: (
                id,
                organizationId,
                expectedRowVersion,
                patch: InboundWebhookEndpointPatch
            ) => {
                const row = this.endpoints.get(id)
                if (
                    row?.organizationId !== organizationId ||
                    row.rowVersion !== expectedRowVersion
                ) {
                    return Effect.succeed(null)
                }
                const updated: InboundWebhookEndpointAuthRecord = {
                    ...row,
                    ...(patch.name === undefined ? {} : { name: patch.name }),
                    ...(patch.projectId === undefined
                        ? {}
                        : { projectId: patch.projectId }),
                    ...(patch.enabled === undefined
                        ? {}
                        : { enabled: patch.enabled }),
                    ...(patch.authMode === undefined
                        ? {}
                        : { authMode: patch.authMode }),
                    ...(patch.eventTypes === undefined
                        ? {}
                        : { eventTypes: [...patch.eventTypes] }),
                    ...(patch.maxPayloadBytes === undefined
                        ? {}
                        : { maxPayloadBytes: patch.maxPayloadBytes }),
                    ...(patch.rateLimitPerMinute === undefined
                        ? {}
                        : { rateLimitPerMinute: patch.rateLimitPerMinute }),
                    ...(patch.runbookId === undefined
                        ? {}
                        : { runbookId: patch.runbookId }),
                    ...(patch.runbookTriggerConfig === undefined
                        ? {}
                        : {
                              runbookTriggerConfig: {
                                  ...patch.runbookTriggerConfig,
                              },
                          }),
                    updatedBy: patch.updatedBy,
                    updatedAt: new Date(),
                    rowVersion: row.rowVersion + 1,
                }
                this.endpoints.set(id, updated)
                return Effect.succeed(toEndpointView(updated))
            },
            rotateEndpointSecret: (
                id,
                organizationId,
                expectedRowVersion,
                patch: InboundWebhookSecretRotationPatch
            ) => {
                const row = this.endpoints.get(id)
                if (
                    row?.organizationId !== organizationId ||
                    row.rowVersion !== expectedRowVersion
                ) {
                    return Effect.succeed(null)
                }
                const updated: InboundWebhookEndpointAuthRecord = {
                    ...row,
                    secret: patch.secret,
                    previousSecret: patch.previousSecret,
                    previousSecretExpiresAt: patch.previousSecretExpiresAt,
                    secretRotatedAt: patch.secretRotatedAt,
                    updatedBy: patch.updatedBy,
                    updatedAt: new Date(),
                    rowVersion: row.rowVersion + 1,
                }
                this.endpoints.set(id, updated)
                return Effect.succeed(toEndpointView(updated))
            },
            removeEndpoint: (id, organizationId) => {
                const row = this.endpoints.get(id)
                if (row?.organizationId !== organizationId) {
                    return Effect.succeed(false)
                }
                this.endpoints.delete(id)
                for (const [eventId, event] of this.events) {
                    if (event.endpointId === id) this.events.delete(eventId)
                }
                return Effect.succeed(true)
            },
            findEventByIdempotencyKey: (endpointId, idempotencyKey) =>
                Effect.succeed(
                    [...this.events.values()].find(
                        (event) =>
                            event.endpointId === endpointId &&
                            event.idempotencyKey === idempotencyKey
                    ) ?? null
                ),
            insertEvent: (input: InboundWebhookEventInsert) => {
                if (input.idempotencyKey !== null) {
                    const existing = [...this.events.values()].find(
                        (event) =>
                            event.endpointId === input.endpointId &&
                            event.idempotencyKey === input.idempotencyKey
                    )
                    if (existing !== undefined) {
                        return Effect.succeed({
                            event: existing,
                            inserted: false,
                        })
                    }
                }
                this.eventSeq += 1
                const event: InboundWebhookEventRecord = {
                    id: this.nextId(),
                    endpointId: input.endpointId,
                    organizationId: input.organizationId,
                    eventType: input.eventType,
                    idempotencyKey: input.idempotencyKey,
                    payload: { ...input.payload },
                    payloadBytes: input.payloadBytes,
                    status: input.status,
                    matchedRunbookId: input.matchedRunbookId ?? null,
                    runbookRunId: input.runbookRunId ?? null,
                    error: input.error ?? null,
                    sourceIp: input.sourceIp ?? null,
                    attempts: input.attempts ?? 0,
                    nextAttemptAt: input.nextAttemptAt ?? null,
                    lockedUntil: input.lockedUntil ?? null,
                    receivedAt: input.receivedAt,
                    processedAt: input.processedAt ?? null,
                }
                this.events.set(event.id, event)
                return Effect.succeed({ event, inserted: true })
            },
            countEventsSince: (endpointId, since) =>
                Effect.succeed(
                    [...this.events.values()].filter(
                        (event) =>
                            event.endpointId === endpointId &&
                            event.receivedAt.getTime() >= since.getTime() &&
                            event.status !== 'rate_limited'
                    ).length
                ),
            listReceivedEventsDue: (now, limit) =>
                Effect.succeed(
                    [...this.events.values()]
                        .filter(
                            (event) =>
                                event.status === 'received' &&
                                (event.lockedUntil === null ||
                                    event.lockedUntil.getTime() <
                                        now.getTime()) &&
                                (event.nextAttemptAt === null ||
                                    event.nextAttemptAt.getTime() <=
                                        now.getTime())
                        )
                        .sort(
                            (a, b) =>
                                a.receivedAt.getTime() - b.receivedAt.getTime()
                        )
                        .slice(0, limit)
                ),
            claimReceivedEvent: (id, now, leaseUntil) => {
                const event = this.events.get(id)
                if (
                    event?.status !== 'received' ||
                    (event.lockedUntil !== null &&
                        event.lockedUntil.getTime() >= now.getTime()) ||
                    (event.nextAttemptAt !== null &&
                        event.nextAttemptAt.getTime() > now.getTime())
                ) {
                    return Effect.succeed(null)
                }
                const updated: InboundWebhookEventRecord = {
                    ...event,
                    attempts: event.attempts + 1,
                    lockedUntil: leaseUntil,
                }
                this.events.set(id, updated)
                return Effect.succeed(updated)
            },
            settleEvent: (id, patch: InboundWebhookEventSettlePatch) => {
                const event = this.events.get(id)
                if (event === undefined) return Effect.succeed(null)
                const updated: InboundWebhookEventRecord = {
                    ...event,
                    status: patch.status,
                    processedAt: patch.processedAt,
                    ...(patch.matchedRunbookId === undefined
                        ? {}
                        : { matchedRunbookId: patch.matchedRunbookId }),
                    ...(patch.runbookRunId === undefined
                        ? {}
                        : { runbookRunId: patch.runbookRunId }),
                    ...(patch.error === undefined
                        ? {}
                        : { error: patch.error }),
                    ...(patch.nextAttemptAt === undefined
                        ? {}
                        : { nextAttemptAt: patch.nextAttemptAt }),
                    ...(patch.lockedUntil === undefined
                        ? {}
                        : { lockedUntil: patch.lockedUntil }),
                }
                this.events.set(id, updated)
                return Effect.succeed(updated)
            },
            listEvents: (organizationId, input: InboundWebhookEventListInput) =>
                Effect.succeed(
                    [...this.events.values()]
                        .filter(
                            (event) =>
                                event.organizationId === organizationId &&
                                (input.endpointId === undefined ||
                                    event.endpointId === input.endpointId) &&
                                (input.status === undefined ||
                                    event.status === input.status)
                        )
                        .sort(
                            (a, b) =>
                                b.receivedAt.getTime() - a.receivedAt.getTime()
                        )
                        .slice(0, input.limit)
                ),
            findEventById: (id, organizationId) => {
                const event = this.events.get(id)
                return Effect.succeed(
                    event?.organizationId === organizationId ? event : null
                )
            },
            findEventByIdAny: (id) =>
                Effect.succeed(this.events.get(id) ?? null),
        }
    }
}

class FakeInboundWebhookRunbooks {
    inspectCalls: { readonly runbookId: string }[] = []
    triggerCalls: {
        readonly runbookId: string
        readonly organizationId: string
        readonly dedupeKey: string
        readonly reason: string
        readonly deliveryId: string
    }[] = []
    inspectResult = (input: {
        readonly runbookId: string
    }): InboundWebhookRunbookInspection => ({
        ok: true,
        runbook: {
            id: input.runbookId,
            organizationId: currentOrganizationId(),
            name: 'Deploy recovery',
            enabled: true,
            triggerKind: 'webhook',
        },
    })
    triggerResult = (_input: unknown): InboundWebhookTriggerOutcome => ({
        ok: true,
        run: { id: 'run-1', status: 'queued' },
    })

    shape() {
        return {
            inspectRunbook: (input: { readonly runbookId: string }) => {
                this.inspectCalls.push(input)
                return Effect.succeed(this.inspectResult(input))
            },
            triggerSystem: (input: {
                readonly runbookId: string
                readonly organizationId: string
                readonly dedupeKey: string
                readonly reason: string
                readonly deliveryId: string
            }) => {
                this.triggerCalls.push(input)
                return Effect.succeed(this.triggerResult(input))
            },
        }
    }
}

class FakeAudit {
    rows: PlatformAuditEventInput[] = []
    shape() {
        const rows = this.rows
        return {
            recordQuietly: (input: PlatformAuditEventInput) => {
                rows.push(input)
                return Effect.void
            },
        }
    }
}

function setup() {
    const repository = new FakeInboundWebhookRepository()
    const runbooks = new FakeInboundWebhookRunbooks()
    const audit = new FakeAudit()
    const clock = { now: NOW }
    const service = new InboundWebhooksService.live({
        now: () => clock.now,
        secretGenerator: () => 'generated-secret-0123456789abcdef',
        leaseMs: 30_000,
        maxTriggerAttempts: 3,
    })
    const execute = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | InboundWebhookRepository
            | InboundWebhookRunbookClient
            | PlatformAuditService
            | PlatformAuditRepository
            | DatabasePort
        >,
        organizationId = ORG_A
    ): Promise<A> =>
        runWithTenant(organizationId, () =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        InboundWebhookRepository,
                        repository.shape() as never
                    ),
                    Effect.provideService(
                        InboundWebhookRunbookClient,
                        runbooks.shape() as never
                    ),
                    Effect.provideService(
                        PlatformAuditService,
                        audit.shape() as never
                    ),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
            )
        )
    const failureOf = async <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | InboundWebhookRepository
            | InboundWebhookRunbookClient
            | PlatformAuditService
            | PlatformAuditRepository
            | DatabasePort
        >,
        organizationId = ORG_A
    ): Promise<unknown> => {
        const outcome = await execute(Effect.result(effect), organizationId)
        if (outcome._tag !== 'Failure') {
            throw new Error('expected a typed failure')
        }
        return outcome.failure
    }
    const createInput = (
        overrides: Partial<InboundWebhookEndpointCreate> = {}
    ): InboundWebhookEndpointCreate => ({
        name: 'Deploy hooks',
        projectId: null,
        enabled: true,
        authMode: 'hmac_sha256',
        eventTypes: ['deployment.*'],
        maxPayloadBytes: 65_536,
        rateLimitPerMinute: 60,
        runbookId: null,
        runbookTriggerConfig: {},
        ...overrides,
    })
    return {
        repository,
        runbooks,
        audit,
        clock,
        service,
        execute,
        failureOf,
        createInput,
    }
}

function headersFor(
    rawBody: string,
    secret: string,
    timestampSeconds: number,
    extra: Record<string, string> = {}
): Record<string, string> {
    return {
        'x-deployer-timestamp': String(timestampSeconds),
        'x-deployer-signature': signInboundWebhookBody({
            secret,
            timestamp: String(timestampSeconds),
            rawBody,
        }),
        ...extra,
    }
}

describe('InboundWebhooksService admin lifecycle', () => {
    it('creates an endpoint, reveals the secret once and never returns it on reads', async () => {
        const { service, execute, audit, createInput, repository } = setup()
        const created = await execute(
            service.create(
                ACTOR,
                createInput({ runbookTriggerConfig: { dedupeKey: 'deploy:*' } })
            )
        )
        expect(created.secret).toBe('generated-secret-0123456789abcdef')
        expect(created.endpoint).toMatchObject({
            name: 'Deploy hooks',
            authMode: 'hmac_sha256',
            eventTypes: ['deployment.*'],
            runbookTriggerConfig: { dedupeKey: 'deploy:*' },
            secretConfigured: true,
            rowVersion: 1,
        })
        expect(created.endpoint).not.toHaveProperty('secret')
        expect(created.endpoint).not.toHaveProperty('previousSecret')

        const listed = await execute(service.list())
        expect(listed.items).toHaveLength(1)
        expect(listed.items[0]).not.toHaveProperty('secret')
        const fetched = await execute(service.get(created.endpoint.id))
        expect(fetched).not.toHaveProperty('secret')
        expect(repository.endpoints.get(created.endpoint.id)?.secret).toBe(
            created.secret
        )
        expect(audit.rows.map((row) => row.action)).toContain(
            'inbound_webhook.endpoint.created'
        )
        expect(JSON.stringify(audit.rows)).not.toContain(created.secret)
    })

    it('updates with optimistic concurrency, toggles enabled and deletes', async () => {
        const { service, execute, failureOf, createInput, audit } = setup()
        const { endpoint } = await execute(service.create(ACTOR, createInput()))
        const updated = await execute(
            service.update(ACTOR, endpoint.id, {
                name: 'Renamed',
                eventTypes: ['deployment.failed', 'deployment.*'],
                rateLimitPerMinute: 10,
                expectedRowVersion: 1,
            } satisfies InboundWebhookEndpointUpdate)
        )
        expect(updated).toMatchObject({
            name: 'Renamed',
            rateLimitPerMinute: 10,
            rowVersion: 2,
            updatedBy: 'admin-1',
        })
        const stale = await failureOf(
            service.update(ACTOR, endpoint.id, {
                name: 'Too late',
                expectedRowVersion: 1,
            } satisfies InboundWebhookEndpointUpdate)
        )
        expect(stale).toBeInstanceOf(InboundWebhookStaleError)

        const disabled = await execute(service.disable(ACTOR, endpoint.id))
        expect(disabled.enabled).toBe(false)
        const enabled = await execute(service.enable(ACTOR, endpoint.id))
        expect(enabled.enabled).toBe(true)

        const removed = await execute(service.remove(ACTOR, endpoint.id))
        expect(removed).toEqual({ deleted: true })
        expect(await failureOf(service.get(endpoint.id))).toBeInstanceOf(
            InboundWebhookNotFoundError
        )
        expect(audit.rows.map((row) => row.action)).toEqual(
            expect.arrayContaining([
                'inbound_webhook.endpoint.updated',
                'inbound_webhook.endpoint.disabled',
                'inbound_webhook.endpoint.enabled',
                'inbound_webhook.endpoint.deleted',
            ])
        )
    })

    it('rejects invalid patterns, bounds, trigger config and secrets', async () => {
        const { service, failureOf, createInput } = setup()
        for (const input of [
            createInput({ eventTypes: ['bad event'] }),
            createInput({ maxPayloadBytes: 10 }),
            createInput({ rateLimitPerMinute: 0 }),
            createInput({
                runbookTriggerConfig: { dedupeKey: '' },
            }),
            createInput({ secret: 'short' }),
        ]) {
            expect(await failureOf(service.create(ACTOR, input))).toMatchObject(
                {
                    _tag: 'InboundWebhookInvalidError',
                }
            )
        }
    })

    it('hides and refuses cross-tenant admin reads and mutations', async () => {
        const { service, execute, failureOf, createInput } = setup()
        const { endpoint } = await execute(service.create(ACTOR, createInput()))
        await execute(
            service.handleInbound({
                endpointId: endpoint.id,
                rawBody: Buffer.from(
                    JSON.stringify({ eventType: 'deployment.failed' })
                ),
                headers: headersFor(
                    JSON.stringify({ eventType: 'deployment.failed' }),
                    'generated-secret-0123456789abcdef',
                    Math.floor(NOW.getTime() / 1000)
                ),
            })
        )
        const events = await execute(service.listEvents({ limit: 50 }))
        expect(events.items).toHaveLength(1)
        const eventId = events.items[0]?.id ?? ''

        const otherList = await execute(service.list(), ORG_B)
        expect(otherList.items).toEqual([])
        const otherEvents = await execute(
            service.listEvents({ limit: 50 }),
            ORG_B
        )
        expect(otherEvents.items).toEqual([])
        expect(await failureOf(service.get(endpoint.id), ORG_B)).toBeInstanceOf(
            InboundWebhookNotFoundError
        )
        expect(
            await failureOf(service.getEvent(eventId), ORG_B)
        ).toBeInstanceOf(InboundWebhookEventNotFoundError)
        expect(
            await failureOf(
                service.update(ACTOR, endpoint.id, {
                    name: 'stolen',
                    expectedRowVersion: 1,
                }),
                ORG_B
            )
        ).toBeInstanceOf(InboundWebhookNotFoundError)
        expect(
            await failureOf(
                service.rotateSecret(ACTOR, endpoint.id, {
                    graceSeconds: 0,
                }),
                ORG_B
            )
        ).toBeInstanceOf(InboundWebhookNotFoundError)
        expect(
            await failureOf(service.remove(ACTOR, endpoint.id), ORG_B)
        ).toBeInstanceOf(InboundWebhookNotFoundError)
    })

    it('rotates the secret, accepts the previous secret during grace and reveals the new one once', async () => {
        const { service, execute, failureOf, createInput, repository } = setup()
        const created = await execute(service.create(ACTOR, createInput()))
        const oldSecret = created.secret
        const rotated = await execute(
            service.rotateSecret(ACTOR, created.endpoint.id, {
                secret: 'rotated-secret-0123456789abcdef',
                graceSeconds: 60,
                expectedRowVersion: 1,
            })
        )
        expect(rotated.secret).toBe('rotated-secret-0123456789abcdef')
        expect(rotated.endpoint.rowVersion).toBe(2)
        expect(rotated.endpoint.previousSecretExpiresAt).toBe(
            new Date(NOW.getTime() + 60_000).toISOString()
        )
        expect(rotated.endpoint).not.toHaveProperty('secret')
        expect(repository.endpoints.get(created.endpoint.id)?.secret).toBe(
            rotated.secret
        )
        const fetched = await execute(service.get(created.endpoint.id))
        expect(fetched).not.toHaveProperty('secret')
        expect(JSON.stringify(fetched)).not.toContain(rotated.secret)

        const body = JSON.stringify({
            eventType: 'deployment.failed',
            n: 1,
        })
        const ts = Math.floor(NOW.getTime() / 1000)
        const oldDuringGrace = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(body),
                headers: headersFor(body, oldSecret, ts),
            })
        )
        expect(oldDuringGrace.httpStatus).toBe(200)

        const newSecretWorks = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(body),
                headers: headersFor(body, rotated.secret, ts),
            })
        )
        expect(newSecretWorks.httpStatus).toBe(200)

        expect(
            await failureOf(
                service.rotateSecret(ACTOR, created.endpoint.id, {
                    secret: 'another-explicit-secret-1234567890',
                    graceSeconds: 0,
                    expectedRowVersion: 1,
                })
            )
        ).toBeInstanceOf(InboundWebhookStaleError)
    })
})

describe('InboundWebhooksService inbound HMAC/bearer matrix', () => {
    it('verifies a valid HMAC request, redacts payload and audits a safe outcome', async () => {
        const { service, execute, createInput, repository, audit } = setup()
        const created = await execute(service.create(ACTOR, createInput()))
        const body = JSON.stringify({
            eventType: 'deployment.failed',
            token: 'super-secret-token',
            nested: {
                authorization: 'Bearer abc',
                cookie: 'sid=1',
                ok: 'visible',
            },
            list: [1, 2, 3],
        })
        const ts = Math.floor(NOW.getTime() / 1000)
        const result = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(body),
                headers: headersFor(body, created.secret, ts),
                sourceIp: '203.0.113.5',
            })
        )
        expect(result).toMatchObject({
            httpStatus: 200,
            body: {
                accepted: true,
                matched: true,
                status: 'verified',
                duplicate: false,
            },
        })
        const events = await execute(service.listEvents({ limit: 50 }))
        expect(events.items).toHaveLength(1)
        const event = events.items[0]
        expect(event).toMatchObject({
            status: 'verified',
            eventType: 'deployment.failed',
            payloadBytes: Buffer.byteLength(body),
            sourceIp: '203.0.113.5',
            attempts: 1,
        })
        expect(event?.payload).toMatchObject({
            eventType: 'deployment.failed',
            token: '[redacted]',
            nested: {
                authorization: '[redacted]',
                cookie: '[redacted]',
                ok: 'visible',
            },
        })
        expect(JSON.stringify(event?.payload)).not.toContain(
            'super-secret-token'
        )
        expect(JSON.stringify(event?.payload)).not.toContain('Bearer abc')
        expect(JSON.stringify(audit.rows)).not.toContain(created.secret)
        expect(JSON.stringify(audit.rows)).not.toContain('super-secret-token')
        expect(JSON.stringify(audit.rows)).not.toContain(body)
        expect(audit.rows.map((row) => row.action)).toContain(
            'inbound_webhook.event.verified'
        )
        const stored = [...repository.events.values()][0]
        expect(stored?.payload).toMatchObject({
            token: '[redacted]',
        })
    })

    it('rejects tampered body, wrong secret, stale and future timestamps with 401', async () => {
        const { service, execute, createInput, repository } = setup()
        const created = await execute(service.create(ACTOR, createInput()))
        const body = JSON.stringify({ eventType: 'deployment.failed' })
        const ts = Math.floor(NOW.getTime() / 1000)
        const nowSec = ts
        const cases = [
            // tampered body
            {
                rawBody: `${body} `,
                headers: headersFor(body, created.secret, ts),
            },
            // bad secret
            {
                rawBody: body,
                headers: headersFor(body, 'wrong-secret-0123456789abcdef', ts),
            },
            // stale timestamp
            {
                rawBody: body,
                headers: headersFor(body, created.secret, nowSec - 301),
            },
            // future timestamp
            {
                rawBody: body,
                headers: headersFor(body, created.secret, nowSec + 301),
            },
            // missing signature
            {
                rawBody: body,
                headers: { 'x-deployer-timestamp': String(ts) },
            },
        ]
        for (const request of cases) {
            const result = await execute(
                service.handleInbound({
                    endpointId: created.endpoint.id,
                    rawBody: Buffer.from(request.rawBody),
                    headers: request.headers,
                })
            )
            expect(result).toMatchObject({
                httpStatus: 401,
                body: {
                    accepted: false,
                    code: 'inbound_webhook_unauthorized',
                },
            })
        }
        expect(repository.events.size).toBe(0)
    })

    it('expires previous-secret grace and supports bearer mode with rotation', async () => {
        const { service, execute, createInput, clock } = setup()
        const created = await execute(service.create(ACTOR, createInput()))
        const rotated = await execute(
            service.rotateSecret(ACTOR, created.endpoint.id, {
                secret: 'new-hmac-secret-0123456789abcdef',
                graceSeconds: 30,
                expectedRowVersion: 1,
            })
        )
        const body = JSON.stringify({ eventType: 'deployment.failed' })
        const oldSecret = created.secret
        clock.now = new Date(NOW.getTime() + 31_000)
        const expired = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(body),
                headers: headersFor(
                    body,
                    oldSecret,
                    Math.floor(clock.now.getTime() / 1000)
                ),
            })
        )
        expect(expired.httpStatus).toBe(401)
        const newSecret = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(body),
                headers: headersFor(
                    body,
                    rotated.secret,
                    Math.floor(clock.now.getTime() / 1000)
                ),
            })
        )
        expect(newSecret.httpStatus).toBe(200)

        const bearer = await execute(
            service.create(
                ACTOR,
                createInput({
                    name: 'Bearer hook',
                    authMode: 'bearer',
                    secret: 'bearer-secret-0123456789abcdef',
                    eventTypes: ['deployment.*'],
                })
            )
        )
        const bearerBody = JSON.stringify({
            eventType: 'deployment.failed',
            n: 2,
        })
        const viaAuthorization = await execute(
            service.handleInbound({
                endpointId: bearer.endpoint.id,
                rawBody: Buffer.from(bearerBody),
                headers: { authorization: `Bearer ${bearer.secret}` },
            })
        )
        expect(viaAuthorization.httpStatus).toBe(200)
        const viaHeader = await execute(
            service.handleInbound({
                endpointId: bearer.endpoint.id,
                rawBody: Buffer.from(bearerBody),
                headers: { 'x-webhook-secret': bearer.secret },
            })
        )
        expect(viaHeader.httpStatus).toBe(200)
        const wrong = await execute(
            service.handleInbound({
                endpointId: bearer.endpoint.id,
                rawBody: Buffer.from(bearerBody),
                headers: { authorization: 'Bearer wrong' },
            })
        )
        expect(wrong.httpStatus).toBe(401)

        const bearerRotated = await execute(
            service.rotateSecret(ACTOR, bearer.endpoint.id, {
                secret: 'bearer-new-secret-0123456789abcdef',
                graceSeconds: 20,
                expectedRowVersion: 1,
            })
        )
        const graceBearer = await execute(
            service.handleInbound({
                endpointId: bearer.endpoint.id,
                rawBody: Buffer.from(bearerBody),
                headers: { authorization: `Bearer ${bearer.secret}` },
            })
        )
        expect(graceBearer.httpStatus).toBe(200)
        clock.now = new Date(clock.now.getTime() + 21_000)
        const expiredBearer = await execute(
            service.handleInbound({
                endpointId: bearer.endpoint.id,
                rawBody: Buffer.from(bearerBody),
                headers: { authorization: `Bearer ${bearer.secret}` },
            })
        )
        expect(expiredBearer.httpStatus).toBe(401)
        const newBearer = await execute(
            service.handleInbound({
                endpointId: bearer.endpoint.id,
                rawBody: Buffer.from(bearerBody),
                headers: { authorization: `Bearer ${bearerRotated.secret}` },
            })
        )
        expect(newBearer.httpStatus).toBe(200)
    })

    it('rejects unknown endpoints, disabled endpoints, oversized bodies and invalid JSON', async () => {
        const { service, execute, createInput, repository } = setup()
        const created = await execute(
            service.create(ACTOR, createInput({ maxPayloadBytes: 256 }))
        )
        const unknown = await execute(
            service.handleInbound({
                endpointId: '00000000-0000-4000-8000-000000000099',
                rawBody: Buffer.from('{}'),
                headers: {},
            })
        )
        expect(unknown.httpStatus).toBe(404)

        const disabled = await execute(
            service.disable(ACTOR, created.endpoint.id)
        )
        expect(disabled.enabled).toBe(false)
        const disabledResponse = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from('{"eventType":"deployment.failed"}'),
                headers: headersFor(
                    '{"eventType":"deployment.failed"}',
                    created.secret,
                    Math.floor(NOW.getTime() / 1000)
                ),
            })
        )
        expect(disabledResponse).toMatchObject({
            httpStatus: 404,
            body: { code: 'inbound_webhook_not_found' },
        })
        await execute(service.enable(ACTOR, created.endpoint.id))

        const bigBody = JSON.stringify({
            eventType: 'deployment.failed',
            padding: 'x'.repeat(300),
        })
        const tooLarge = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(bigBody),
                headers: headersFor(
                    bigBody,
                    created.secret,
                    Math.floor(NOW.getTime() / 1000)
                ),
            })
        )
        expect(tooLarge).toMatchObject({
            httpStatus: 413,
            body: { code: 'inbound_webhook_payload_too_large' },
        })

        const invalidJson = '{not-json'
        const badJson = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(invalidJson),
                headers: headersFor(
                    invalidJson,
                    created.secret,
                    Math.floor(NOW.getTime() / 1000)
                ),
            })
        )
        expect(badJson).toMatchObject({
            httpStatus: 400,
            body: { code: 'inbound_webhook_rejected' },
        })
        const events = await execute(service.listEvents({ limit: 50 }))
        expect(events.items).toHaveLength(1)
        expect(events.items[0]).toMatchObject({
            status: 'rejected',
            eventType: 'invalid_payload',
            payload: {},
        })
        expect(events.items[0]?.error).toContain('invalid_json')

        const noRaw = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: undefined,
                headers: {},
            })
        )
        expect(noRaw).toMatchObject({
            httpStatus: 400,
            body: { code: 'inbound_webhook_raw_body_unavailable' },
        })
        expect(repository.events.size).toBe(1)
    })

    it('persists unmatched events and returns a typed 202 response with audit log', async () => {
        const { service, execute, createInput, audit } = setup()
        const created = await execute(
            service.create(ACTOR, createInput({ eventTypes: ['deployment.*'] }))
        )
        const body = JSON.stringify({ eventType: 'service.created' })
        const result = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(body),
                headers: headersFor(
                    body,
                    created.secret,
                    Math.floor(NOW.getTime() / 1000)
                ),
            })
        )
        expect(result).toMatchObject({
            httpStatus: 202,
            body: {
                accepted: true,
                matched: false,
                status: 'unmatched',
            },
        })
        const events = await execute(service.listEvents({ limit: 50 }))
        expect(events.items[0]).toMatchObject({
            status: 'unmatched',
            matchedRunbookId: null,
            runbookRunId: null,
        })
        expect(audit.rows.map((row) => row.action)).toContain(
            'inbound_webhook.event.unmatched'
        )
    })

    it('enforces the persisted sliding-minute rate limit and still returns duplicate results', async () => {
        const { service, execute, createInput } = setup()
        const created = await execute(
            service.create(ACTOR, createInput({ rateLimitPerMinute: 2 }))
        )
        const ts = Math.floor(NOW.getTime() / 1000)
        const send = async (n: number, idempotencyKey?: string) => {
            const body = JSON.stringify({
                eventType: 'deployment.failed',
                n,
                ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
            })
            return execute(
                service.handleInbound({
                    endpointId: created.endpoint.id,
                    rawBody: Buffer.from(body),
                    headers: headersFor(body, created.secret, ts),
                })
            )
        }
        expect((await send(1, 'evt-1')).httpStatus).toBe(200)
        expect((await send(2)).httpStatus).toBe(200)
        const limited = await send(3)
        expect(limited).toMatchObject({
            httpStatus: 429,
            body: { code: 'inbound_webhook_rate_limited' },
        })
        const duplicate = await send(1, 'evt-1')
        expect(duplicate).toMatchObject({
            httpStatus: 200,
            body: { duplicate: true },
        })
        expect(typeof (duplicate.body as Record<string, unknown>).eventId).toBe(
            'string'
        )
        const events = await execute(service.listEvents({ limit: 50 }))
        expect(events.items.map((event) => event.status).sort()).toEqual([
            'rate_limited',
            'verified',
            'verified',
        ])
    })
})

describe('InboundWebhooksService runbook trigger', () => {
    it('validates runbook bindings at configure/test time with typed refusals', async () => {
        const { service, execute, failureOf, createInput, runbooks } = setup()
        const cases: readonly {
            readonly inspection: InboundWebhookRunbookInspection
            readonly code: string
            readonly tag: string
        }[] = [
            {
                inspection: {
                    ok: false,
                    code: 'runbook_missing',
                    reason: "runbook 'rb-1' was not found",
                },
                code: 'runbook_missing',
                tag: 'InboundWebhookRunbookInvalidError',
            },
            {
                inspection: {
                    ok: true,
                    runbook: {
                        id: 'rb-1',
                        organizationId: ORG_A,
                        name: 'Disabled',
                        enabled: false,
                        triggerKind: 'webhook',
                    },
                },
                code: 'runbook_disabled',
                tag: 'InboundWebhookRunbookInvalidError',
            },
            {
                inspection: {
                    ok: true,
                    runbook: {
                        id: 'rb-1',
                        organizationId: ORG_A,
                        name: 'Manual',
                        enabled: true,
                        triggerKind: 'manual',
                    },
                },
                code: 'runbook_invalid_trigger',
                tag: 'InboundWebhookRunbookInvalidError',
            },
            {
                inspection: {
                    ok: true,
                    runbook: {
                        id: 'rb-1',
                        organizationId: ORG_B,
                        name: 'Other tenant',
                        enabled: true,
                        triggerKind: 'webhook',
                    },
                },
                code: 'runbook_wrong_organization',
                tag: 'InboundWebhookRunbookInvalidError',
            },
            {
                inspection: {
                    ok: false,
                    code: 'runbook_unavailable',
                    reason: 'runtime unreachable',
                },
                code: 'runbook_unavailable',
                tag: 'InboundWebhookRunbookUnavailableError',
            },
        ]
        for (const entry of cases) {
            runbooks.inspectResult = () => entry.inspection
            const failure = await failureOf(
                service.create(
                    ACTOR,
                    createInput({
                        runbookId: '11111111-1111-4111-8111-111111111111',
                    })
                )
            )
            expect(failure).toMatchObject({ _tag: entry.tag })
            if (entry.tag === 'InboundWebhookRunbookInvalidError') {
                expect(failure).toBeInstanceOf(
                    InboundWebhookRunbookInvalidError
                )
                expect(
                    (failure as InboundWebhookRunbookInvalidError).code
                ).toBe(entry.code)
            } else {
                expect(failure).toBeInstanceOf(
                    InboundWebhookRunbookUnavailableError
                )
            }
        }

        runbooks.inspectResult = (input) => ({
            ok: true,
            runbook: {
                id: input.runbookId,
                organizationId: ORG_A,
                name: 'Deploy recovery',
                enabled: true,
                triggerKind: 'webhook',
            },
        })
        const created = await execute(
            service.create(
                ACTOR,
                createInput({
                    runbookId: '11111111-1111-4111-8111-111111111111',
                })
            )
        )
        const tested = await execute(service.test(ACTOR, created.endpoint.id))
        expect(tested).toMatchObject({
            ok: true,
            endpointId: created.endpoint.id,
            runbook: {
                id: '11111111-1111-4111-8111-111111111111',
                triggerKind: 'webhook',
            },
        })
        runbooks.inspectResult = () => ({
            ok: false,
            code: 'runbook_missing',
            reason: 'gone',
        })
        const testFailure = await failureOf(
            service.test(ACTOR, created.endpoint.id)
        )
        expect(testFailure).toBeInstanceOf(InboundWebhookRunbookInvalidError)
    })

    it('triggers the runbook once per idempotency key and returns the same event on retry', async () => {
        const { service, execute, createInput, runbooks, audit } = setup()
        runbooks.triggerResult = () => ({
            ok: true,
            run: { id: 'run-42', status: 'queued' },
        })
        const created = await execute(
            service.create(
                ACTOR,
                createInput({
                    runbookId: '11111111-1111-4111-8111-111111111111',
                    runbookTriggerConfig: {
                        dedupeKey: 'deploy:prod',
                        reason: 'deployment failed',
                    },
                })
            )
        )
        const body = JSON.stringify({
            eventType: 'deployment.failed',
            idempotencyKey: 'evt-1',
        })
        const ts = Math.floor(NOW.getTime() / 1000)
        const headers = headersFor(body, created.secret, ts)
        const first = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(body),
                headers,
            })
        )
        expect(first).toMatchObject({
            httpStatus: 200,
            body: {
                accepted: true,
                matched: true,
                status: 'triggered',
                runbookId: '11111111-1111-4111-8111-111111111111',
                runbookRunId: 'run-42',
                duplicate: false,
            },
        })
        expect(runbooks.triggerCalls).toHaveLength(1)
        expect(runbooks.triggerCalls[0]).toMatchObject({
            runbookId: '11111111-1111-4111-8111-111111111111',
            organizationId: ORG_A,
            dedupeKey: 'deploy:prod',
            reason: 'deployment failed',
        })
        const second = await execute(
            service.handleInbound({
                endpointId: created.endpoint.id,
                rawBody: Buffer.from(body),
                headers,
            })
        )
        expect(second).toMatchObject({
            httpStatus: 200,
            body: {
                duplicate: true,
                status: 'triggered',
                eventId: (first.body as Record<string, unknown>).eventId,
                runbookRunId: 'run-42',
            },
        })
        expect(runbooks.triggerCalls).toHaveLength(1)
        const events = await execute(service.listEvents({ limit: 50 }))
        expect(events.items).toHaveLength(1)
        expect(events.items[0]).toMatchObject({
            status: 'triggered',
            runbookRunId: 'run-42',
            idempotencyKey: 'evt-1',
        })
        expect(audit.rows.map((row) => row.action)).toContain(
            'inbound_webhook.event.triggered'
        )
        expect(JSON.stringify(audit.rows)).not.toContain(created.secret)
    })

    it('persists trigger_failed with a typed 502 response for every refusal code', async () => {
        const { service, execute, createInput, runbooks, audit } = setup()
        const created = await execute(
            service.create(
                ACTOR,
                createInput({
                    runbookId: '11111111-1111-4111-8111-111111111111',
                })
            )
        )
        const ts = Math.floor(NOW.getTime() / 1000)
        for (const [index, code] of (
            [
                'runbook_missing',
                'runbook_disabled',
                'runbook_invalid_trigger',
                'runbook_wrong_organization',
                'runtime_unavailable',
                'platform_secret_unavailable',
            ] as const
        ).entries()) {
            runbooks.triggerResult = () => ({
                ok: false,
                code,
                reason: `refused ${code}`,
            })
            const body = JSON.stringify({
                eventType: 'deployment.failed',
                n: index,
            })
            const result = await execute(
                service.handleInbound({
                    endpointId: created.endpoint.id,
                    rawBody: Buffer.from(body),
                    headers: headersFor(body, created.secret, ts),
                })
            )
            expect(result).toMatchObject({
                httpStatus: 502,
                body: {
                    accepted: false,
                    code: 'inbound_webhook_trigger_failed',
                    status: 'trigger_failed',
                    runbookRunId: null,
                },
            })
            expect(
                String((result.body as Record<string, unknown>).error)
            ).toContain(code)
        }
        const events = await execute(service.listEvents({ limit: 50 }))
        expect(events.items).toHaveLength(6)
        expect(
            events.items.every((event) => event.status === 'trigger_failed')
        ).toBe(true)
        expect(events.items.every((event) => event.runbookRunId === null)).toBe(
            true
        )
        expect(
            audit.rows.filter(
                (row) => row.action === 'inbound_webhook.event.trigger_failed'
            )
        ).toHaveLength(6)
    })
})

describe('InboundWebhooksService worker settlement', () => {
    it('recovers a persisted received event with a lease and settles it once', async () => {
        const { service, execute, createInput, repository, runbooks } = setup()
        runbooks.triggerResult = () => ({
            ok: true,
            run: { id: 'run-worker', status: 'queued' },
        })
        const created = await execute(
            service.create(
                ACTOR,
                createInput({
                    runbookId: '11111111-1111-4111-8111-111111111111',
                })
            )
        )
        const inserted = await execute(
            Effect.gen(function* () {
                const repo = yield* InboundWebhookRepository
                return yield* repo.insertEvent({
                    endpointId: created.endpoint.id,
                    organizationId: ORG_A,
                    eventType: 'deployment.failed',
                    idempotencyKey: 'worker-evt',
                    payload: { eventType: 'deployment.failed' },
                    payloadBytes: 30,
                    status: 'received',
                    receivedAt: NOW,
                })
            })
        )
        expect(inserted.inserted).toBe(true)
        const result = await execute(service.processPending())
        expect(result).toEqual({ processed: 1 })
        expect(repository.events.get(inserted.event.id)).toMatchObject({
            status: 'triggered',
            runbookRunId: 'run-worker',
            attempts: 1,
        })
        expect(runbooks.triggerCalls).toHaveLength(1)

        // A second tick is a no-op because the event is settled.
        expect(await execute(service.processPending())).toEqual({
            processed: 0,
        })
        expect(runbooks.triggerCalls).toHaveLength(1)
    })

    it('does not claim a row whose lease is still held and settles attempts exhausted', async () => {
        const { service, execute, createInput, repository, runbooks } = setup()
        const created = await execute(service.create(ACTOR, createInput()))
        const held = await execute(
            Effect.gen(function* () {
                const repo = yield* InboundWebhookRepository
                return yield* repo.insertEvent({
                    endpointId: created.endpoint.id,
                    organizationId: ORG_A,
                    eventType: 'deployment.failed',
                    idempotencyKey: 'held',
                    payload: {},
                    payloadBytes: 2,
                    status: 'received',
                    lockedUntil: new Date(NOW.getTime() + 60_000),
                    receivedAt: NOW,
                })
            })
        )
        expect(await execute(service.processPending())).toEqual({
            processed: 0,
        })
        expect(repository.events.get(held.event.id)?.status).toBe('received')

        const exhausted = await execute(
            Effect.gen(function* () {
                const repo = yield* InboundWebhookRepository
                return yield* repo.insertEvent({
                    endpointId: created.endpoint.id,
                    organizationId: ORG_A,
                    eventType: 'deployment.failed',
                    idempotencyKey: 'exhausted',
                    payload: {},
                    payloadBytes: 2,
                    status: 'received',
                    attempts: 3,
                    receivedAt: NOW,
                })
            })
        )
        const processed = await execute(service.processPending())
        expect(processed.processed).toBe(1)
        expect(repository.events.get(exhausted.event.id)).toMatchObject({
            status: 'trigger_failed',
            runbookRunId: null,
        })
        expect(
            String(repository.events.get(exhausted.event.id)?.error)
        ).toContain('trigger_attempts_exhausted')
        expect(runbooks.triggerCalls).toHaveLength(0)
    })
})
