import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    isNull,
    lt,
    lte,
    ne,
    or,
    sql,
} from 'drizzle-orm'
import { Effect } from 'effect'

import {
    inboundWebhookEndpoints,
    inboundWebhookEvents,
    type InboundWebhookEndpointRow,
    type InboundWebhookEventRow,
} from '@deployer/schema/global/platform/inbound-webhook'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import {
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
} from './inbound-webhooks.port'

const endpointViewColumns = {
    id: inboundWebhookEndpoints.id,
    organizationId: inboundWebhookEndpoints.organizationId,
    projectId: inboundWebhookEndpoints.projectId,
    name: inboundWebhookEndpoints.name,
    enabled: inboundWebhookEndpoints.enabled,
    authMode: inboundWebhookEndpoints.authMode,
    eventTypes: inboundWebhookEndpoints.eventTypes,
    maxPayloadBytes: inboundWebhookEndpoints.maxPayloadBytes,
    rateLimitPerMinute: inboundWebhookEndpoints.rateLimitPerMinute,
    runbookId: inboundWebhookEndpoints.runbookId,
    runbookTriggerConfig: inboundWebhookEndpoints.runbookTriggerConfig,
    secretRotatedAt: inboundWebhookEndpoints.secretRotatedAt,
    previousSecretExpiresAt: inboundWebhookEndpoints.previousSecretExpiresAt,
    rowVersion: inboundWebhookEndpoints.rowVersion,
    createdBy: inboundWebhookEndpoints.createdBy,
    updatedBy: inboundWebhookEndpoints.updatedBy,
    createdAt: inboundWebhookEndpoints.createdAt,
    updatedAt: inboundWebhookEndpoints.updatedAt,
} as const

type EndpointViewRow = Pick<
    InboundWebhookEndpointRow,
    keyof typeof endpointViewColumns
>

const toEndpointView = (
    row: EndpointViewRow
): InboundWebhookEndpointViewRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    projectId: row.projectId,
    name: row.name,
    enabled: row.enabled,
    authMode: row.authMode,
    eventTypes: [...row.eventTypes],
    maxPayloadBytes: row.maxPayloadBytes,
    rateLimitPerMinute: row.rateLimitPerMinute,
    runbookId: row.runbookId,
    runbookTriggerConfig: { ...row.runbookTriggerConfig },
    secretRotatedAt: row.secretRotatedAt,
    previousSecretExpiresAt: row.previousSecretExpiresAt,
    rowVersion: row.rowVersion,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toEndpointAuth = (
    row: InboundWebhookEndpointRow
): InboundWebhookEndpointAuthRecord => ({
    ...toEndpointView(row),
    secret: row.secret,
    previousSecret: row.previousSecret,
})

const toEventRecord = (
    row: InboundWebhookEventRow
): InboundWebhookEventRecord => ({
    id: row.id,
    endpointId: row.endpointId,
    organizationId: row.organizationId,
    eventType: row.eventType,
    idempotencyKey: row.idempotencyKey,
    payload: { ...row.payload },
    payloadBytes: row.payloadBytes,
    status: row.status,
    matchedRunbookId: row.matchedRunbookId,
    runbookRunId: row.runbookRunId,
    error: row.error,
    sourceIp: row.sourceIp,
    attempts: row.attempts,
    nextAttemptAt: row.nextAttemptAt,
    lockedUntil: row.lockedUntil,
    receivedAt: row.receivedAt,
    processedAt: row.processedAt,
})

const endpointPatchValues = (
    patch: InboundWebhookEndpointPatch
): Partial<typeof inboundWebhookEndpoints.$inferInsert> => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.projectId === undefined ? {} : { projectId: patch.projectId }),
    ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
    ...(patch.authMode === undefined ? {} : { authMode: patch.authMode }),
    ...(patch.eventTypes === undefined
        ? {}
        : { eventTypes: [...patch.eventTypes] }),
    ...(patch.maxPayloadBytes === undefined
        ? {}
        : { maxPayloadBytes: patch.maxPayloadBytes }),
    ...(patch.rateLimitPerMinute === undefined
        ? {}
        : { rateLimitPerMinute: patch.rateLimitPerMinute }),
    ...(patch.runbookId === undefined ? {} : { runbookId: patch.runbookId }),
    ...(patch.runbookTriggerConfig === undefined
        ? {}
        : { runbookTriggerConfig: { ...patch.runbookTriggerConfig } }),
    updatedBy: patch.updatedBy,
    updatedAt: new Date(),
})

/**
 * Drizzle store over `inbound_webhook_endpoints` / `inbound_webhook_events`.
 *
 * Admin reads select only metadata columns; `secret` and `previous_secret` are
 * selected solely by the two internal verifier/rotation methods and never
 * cross a contract. Event insert uses `onConflictDoNothing` on the partial
 * unique index so a provider retry returns the existing row.
 */
export class InboundWebhookRepositoryImpl implements InboundWebhookRepositoryShape {
    listEndpoints(
        organizationId: string
    ): ReturnType<InboundWebhookRepositoryShape['listEndpoints']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select(endpointViewColumns)
                    .from(inboundWebhookEndpoints)
                    .where(
                        eq(
                            inboundWebhookEndpoints.organizationId,
                            organizationId
                        )
                    )
                    .orderBy(asc(inboundWebhookEndpoints.name))
                    .limit(200)
            )
            return rows.map((row) => toEndpointView(row as EndpointViewRow))
        })
    }

    findEndpointById(
        id: string,
        organizationId: string
    ): ReturnType<InboundWebhookRepositoryShape['findEndpointById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select(endpointViewColumns)
                    .from(inboundWebhookEndpoints)
                    .where(
                        and(
                            eq(inboundWebhookEndpoints.id, id),
                            eq(
                                inboundWebhookEndpoints.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toEndpointView(row)
        })
    }

    findEndpointWithSecrets(
        id: string,
        organizationId: string
    ): ReturnType<InboundWebhookRepositoryShape['findEndpointWithSecrets']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(inboundWebhookEndpoints)
                    .where(
                        and(
                            eq(inboundWebhookEndpoints.id, id),
                            eq(
                                inboundWebhookEndpoints.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toEndpointAuth(row)
        })
    }

    findEndpointForInbound(
        id: string
    ): ReturnType<InboundWebhookRepositoryShape['findEndpointForInbound']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(inboundWebhookEndpoints)
                    .where(eq(inboundWebhookEndpoints.id, id))
                    .limit(1)
            )
            return row === undefined ? null : toEndpointAuth(row)
        })
    }

    findEndpointInternal(
        id: string
    ): ReturnType<InboundWebhookRepositoryShape['findEndpointInternal']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select(endpointViewColumns)
                    .from(inboundWebhookEndpoints)
                    .where(eq(inboundWebhookEndpoints.id, id))
                    .limit(1)
            )
            return row === undefined ? null : toEndpointView(row)
        })
    }

    insertEndpoint(
        input: InboundWebhookEndpointInsert
    ): ReturnType<InboundWebhookRepositoryShape['insertEndpoint']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(inboundWebhookEndpoints)
                    .values({
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        name: input.name,
                        enabled: input.enabled,
                        authMode: input.authMode,
                        secret: input.secret,
                        eventTypes: [...input.eventTypes],
                        maxPayloadBytes: input.maxPayloadBytes,
                        rateLimitPerMinute: input.rateLimitPerMinute,
                        runbookId: input.runbookId,
                        runbookTriggerConfig: { ...input.runbookTriggerConfig },
                        createdBy: input.createdBy,
                        updatedBy: input.createdBy,
                    })
                    .returning(endpointViewColumns)
            )
            if (row === undefined) {
                throw new Error(
                    'inbound webhook endpoint insert returned no row'
                )
            }
            return toEndpointView(row)
        })
    }

    updateEndpoint(
        id: string,
        organizationId: string,
        expectedRowVersion: number,
        patch: InboundWebhookEndpointPatch
    ): ReturnType<InboundWebhookRepositoryShape['updateEndpoint']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .update(inboundWebhookEndpoints)
                    .set({
                        ...endpointPatchValues(patch),
                        rowVersion: expectedRowVersion + 1,
                    })
                    .where(
                        and(
                            eq(inboundWebhookEndpoints.id, id),
                            eq(
                                inboundWebhookEndpoints.organizationId,
                                organizationId
                            ),
                            eq(
                                inboundWebhookEndpoints.rowVersion,
                                expectedRowVersion
                            )
                        )
                    )
                    .returning(endpointViewColumns)
            )
            return row === undefined ? null : toEndpointView(row)
        })
    }

    rotateEndpointSecret(
        id: string,
        organizationId: string,
        expectedRowVersion: number,
        patch: InboundWebhookSecretRotationPatch
    ): ReturnType<InboundWebhookRepositoryShape['rotateEndpointSecret']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .update(inboundWebhookEndpoints)
                    .set({
                        secret: patch.secret,
                        previousSecret: patch.previousSecret,
                        previousSecretExpiresAt: patch.previousSecretExpiresAt,
                        secretRotatedAt: patch.secretRotatedAt,
                        updatedBy: patch.updatedBy,
                        updatedAt: new Date(),
                        rowVersion: expectedRowVersion + 1,
                    })
                    .where(
                        and(
                            eq(inboundWebhookEndpoints.id, id),
                            eq(
                                inboundWebhookEndpoints.organizationId,
                                organizationId
                            ),
                            eq(
                                inboundWebhookEndpoints.rowVersion,
                                expectedRowVersion
                            )
                        )
                    )
                    .returning(endpointViewColumns)
            )
            return row === undefined ? null : toEndpointView(row)
        })
    }

    removeEndpoint(
        id: string,
        organizationId: string
    ): ReturnType<InboundWebhookRepositoryShape['removeEndpoint']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .delete(inboundWebhookEndpoints)
                    .where(
                        and(
                            eq(inboundWebhookEndpoints.id, id),
                            eq(
                                inboundWebhookEndpoints.organizationId,
                                organizationId
                            )
                        )
                    )
                    .returning({ id: inboundWebhookEndpoints.id })
            )
            return rows.length > 0
        })
    }

    findEventByIdempotencyKey(
        endpointId: string,
        idempotencyKey: string
    ): ReturnType<InboundWebhookRepositoryShape['findEventByIdempotencyKey']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(inboundWebhookEvents)
                    .where(
                        and(
                            eq(inboundWebhookEvents.endpointId, endpointId),
                            eq(
                                inboundWebhookEvents.idempotencyKey,
                                idempotencyKey
                            )
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toEventRecord(row)
        })
    }

    insertEvent(
        input: InboundWebhookEventInsert
    ): ReturnType<InboundWebhookRepositoryShape['insertEvent']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const result = yield* storage(database, async (db) => {
                const [row] = await db
                    .insert(inboundWebhookEvents)
                    .values({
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
                    })
                    .onConflictDoNothing()
                    .returning()
                if (row !== undefined) {
                    return { event: toEventRecord(row), inserted: true }
                }
                if (input.idempotencyKey !== null) {
                    const [existing] = await db
                        .select()
                        .from(inboundWebhookEvents)
                        .where(
                            and(
                                eq(
                                    inboundWebhookEvents.endpointId,
                                    input.endpointId
                                ),
                                eq(
                                    inboundWebhookEvents.idempotencyKey,
                                    input.idempotencyKey
                                )
                            )
                        )
                        .limit(1)
                    if (existing !== undefined) {
                        return {
                            event: toEventRecord(existing),
                            inserted: false,
                        }
                    }
                }
                throw new Error('inbound webhook event insert returned no row')
            })
            return result
        })
    }

    countEventsSince(
        endpointId: string,
        since: Date
    ): ReturnType<InboundWebhookRepositoryShape['countEventsSince']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select({ value: count() })
                    .from(inboundWebhookEvents)
                    .where(
                        and(
                            eq(inboundWebhookEvents.endpointId, endpointId),
                            gte(inboundWebhookEvents.receivedAt, since),
                            ne(inboundWebhookEvents.status, 'rate_limited')
                        )
                    )
            )
            return row?.value ?? 0
        })
    }

    listReceivedEventsDue(
        now: Date,
        limit: number
    ): ReturnType<InboundWebhookRepositoryShape['listReceivedEventsDue']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(inboundWebhookEvents)
                    .where(
                        and(
                            eq(inboundWebhookEvents.status, 'received'),
                            or(
                                isNull(inboundWebhookEvents.lockedUntil),
                                lt(inboundWebhookEvents.lockedUntil, now)
                            ),
                            or(
                                isNull(inboundWebhookEvents.nextAttemptAt),
                                lte(inboundWebhookEvents.nextAttemptAt, now)
                            )
                        )
                    )
                    .orderBy(asc(inboundWebhookEvents.receivedAt))
                    .limit(limit)
            )
            return rows.map(toEventRecord)
        })
    }

    claimReceivedEvent(
        id: string,
        now: Date,
        leaseUntil: Date
    ): ReturnType<InboundWebhookRepositoryShape['claimReceivedEvent']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .update(inboundWebhookEvents)
                    .set({
                        attempts: sql`${inboundWebhookEvents.attempts} + 1`,
                        lockedUntil: leaseUntil,
                    })
                    .where(
                        and(
                            eq(inboundWebhookEvents.id, id),
                            eq(inboundWebhookEvents.status, 'received'),
                            or(
                                isNull(inboundWebhookEvents.lockedUntil),
                                lt(inboundWebhookEvents.lockedUntil, now)
                            ),
                            or(
                                isNull(inboundWebhookEvents.nextAttemptAt),
                                lte(inboundWebhookEvents.nextAttemptAt, now)
                            )
                        )
                    )
                    .returning()
            )
            return row === undefined ? null : toEventRecord(row)
        })
    }

    settleEvent(
        id: string,
        patch: InboundWebhookEventSettlePatch
    ): ReturnType<InboundWebhookRepositoryShape['settleEvent']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .update(inboundWebhookEvents)
                    .set({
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
                    })
                    .where(eq(inboundWebhookEvents.id, id))
                    .returning()
            )
            return row === undefined ? null : toEventRecord(row)
        })
    }

    listEvents(
        organizationId: string,
        input: InboundWebhookEventListInput
    ): ReturnType<InboundWebhookRepositoryShape['listEvents']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(inboundWebhookEvents)
                    .where(
                        and(
                            eq(
                                inboundWebhookEvents.organizationId,
                                organizationId
                            ),
                            ...(input.endpointId === undefined
                                ? []
                                : [
                                      eq(
                                          inboundWebhookEvents.endpointId,
                                          input.endpointId
                                      ),
                                  ]),
                            ...(input.status === undefined
                                ? []
                                : [
                                      eq(
                                          inboundWebhookEvents.status,
                                          input.status
                                      ),
                                  ])
                        )
                    )
                    .orderBy(desc(inboundWebhookEvents.receivedAt))
                    .limit(input.limit)
            )
            return rows.map(toEventRecord)
        })
    }

    findEventById(
        id: string,
        organizationId: string
    ): ReturnType<InboundWebhookRepositoryShape['findEventById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(inboundWebhookEvents)
                    .where(
                        and(
                            eq(inboundWebhookEvents.id, id),
                            eq(
                                inboundWebhookEvents.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toEventRecord(row)
        })
    }

    findEventByIdAny(
        id: string
    ): ReturnType<InboundWebhookRepositoryShape['findEventByIdAny']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(inboundWebhookEvents)
                    .where(eq(inboundWebhookEvents.id, id))
                    .limit(1)
            )
            return row === undefined ? null : toEventRecord(row)
        })
    }
}
