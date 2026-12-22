import { Context, Effect, Result } from 'effect'

import {
    RUNTIME_EVENT_PAYLOAD_MAX_BYTES,
    decodeRuntimeEventCursor,
    encodeRuntimeEventCursor,
    runtimeEventPublishInputSchema,
    runtimeLifecycleStreamQuerySchema,
    type RuntimeEventPublish,
    type RuntimeLifecycleEvent,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import {
    RuntimeAppG04PayloadTooLargeError,
    type RuntimeAppG04ServiceError,
} from './runtime-app.g04.errors'
import { redactEventPayload, toLifecycleEvent } from './runtime-app.g04.events'
import {
    recordG04Audit,
    RuntimeAppG04Repository,
} from './runtime-app.g04.repository'
import {
    canonicalJson,
    eventScopeFromClaims,
    type RuntimeAppEventRecord,
} from './runtime-app.g04.rules'

export type RuntimeAppEventsServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeAppEventsRequirements =
    RuntimeAppG04Config | RuntimeAppG04Repository

export type LifecycleStreamItem = {
    readonly cursor: string
    readonly event: RuntimeLifecycleEvent
}

export type RuntimeAppEventsServiceShape = {
    readonly publish: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeEventPublish,
        RuntimeAppG04ServiceError,
        RuntimeAppEventsRequirements
    >
    readonly lifecycle: (
        claims: WorkloadAssertionClaims,
        query: unknown
    ) => Effect.Effect<
        AsyncIterableIterator<LifecycleStreamItem>,
        RuntimeAppG03ServiceError,
        RuntimeAppEventsRequirements
    >
}

function storeCall<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: () =>
            new RuntimeAppG03UnavailableError('runtime_store_unavailable'),
    })
}

class EventChangeSignal {
    private pending = false
    private waiter: ((active: boolean) => void) | null = null
    private disposed = false
    get isDisposed(): boolean {
        return this.disposed
    }
    notify(): void {
        if (this.disposed) return
        if (this.waiter !== null) {
            const resume = this.waiter
            this.waiter = null
            resume(true)
            return
        }
        this.pending = true
    }
    wait(): Promise<boolean> {
        if (this.disposed) return Promise.resolve(false)
        if (this.pending) {
            this.pending = false
            return Promise.resolve(true)
        }
        return new Promise((resolve) => {
            this.waiter = resolve
        })
    }
    dispose(): void {
        this.disposed = true
        if (this.waiter !== null) {
            const resume = this.waiter
            this.waiter = null
            resume(false)
        }
    }
}

function eventToPayload(row: RuntimeAppEventRecord): Record<string, unknown> {
    return redactEventPayload(row.payload)
}

/**
 * Runtime-app G04 events service: durable idempotent publish, redacted
 * lifecycle stream with cursor resume and retention refusal, and LISTEN/NOTIFY
 * live delivery via a pull-based async iterator.
 */
export class RuntimeAppEventsService extends Context.Service<
    RuntimeAppEventsService,
    RuntimeAppEventsServiceShape
>()('runtime/RuntimeAppEventsService') {
    static readonly live = class RuntimeAppEventsServiceImpl implements RuntimeAppEventsServiceShape {
        private readonly nowOverride: (() => Date) | undefined

        constructor(options: RuntimeAppEventsServiceOptions = {}) {
            this.nowOverride = options.now
        }

        private now(config: { readonly now?: () => Date }): Date {
            return (this.nowOverride ?? config.now ?? (() => new Date()))()
        }

        private audit(
            repository: Parameters<typeof recordG04Audit>[0],
            claims: WorkloadAssertionClaims,
            action: string,
            outcome: 'allowed' | 'denied' | 'failed',
            resourceId?: string | null,
            reason?: string | null,
            metadata?: Record<string, unknown> | null
        ): Effect.Effect<void> {
            return Effect.promise(() =>
                recordG04Audit(repository, {
                    claims,
                    action,
                    resourceType: 'runtime_event',
                    resourceId: resourceId ?? null,
                    outcome,
                    reason: reason ?? null,
                    metadata: metadata ?? null,
                })
            )
        }

        publish(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): Effect.Effect<
            RuntimeEventPublish,
            RuntimeAppG04ServiceError,
            RuntimeAppEventsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeEventPublishInputSchema.safeParse(input)
                if (!parsed.success) {
                    yield* this.audit(
                        repository,
                        claims,
                        'events.publish',
                        'failed',
                        null,
                        'invalid_argument',
                        { stage: 'validation' }
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid event publish input'
                        )
                    )
                }
                const body = parsed.data
                const payload = redactEventPayload(body.payload)
                const encodedPayload = canonicalJson(payload)
                if (
                    Buffer.byteLength(encodedPayload, 'utf8') >
                    RUNTIME_EVENT_PAYLOAD_MAX_BYTES
                ) {
                    yield* this.audit(
                        repository,
                        claims,
                        'events.publish',
                        'failed',
                        body.eventId,
                        'payload_too_large',
                        { stage: 'payload_size' }
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG04PayloadTooLargeError(
                            'payload_too_large',
                            `Event payload exceeds ${String(RUNTIME_EVENT_PAYLOAD_MAX_BYTES)} bytes`
                        )
                    )
                }
                const publishedAt = body.occurredAt
                    ? new Date(body.occurredAt)
                    : now
                if (Number.isNaN(publishedAt.getTime())) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid event occurredAt'
                        )
                    )
                }
                const inserted = yield* storeCall(() =>
                    repository.insertEvent({
                        scope: eventScopeFromClaims(claims),
                        eventId: body.eventId,
                        type: body.type,
                        category: body.category,
                        source: 'publish',
                        payload,
                        publishedAt,
                    })
                )
                const existingMatches =
                    inserted.row.type === body.type &&
                    inserted.row.category === body.category &&
                    canonicalJson(inserted.row.payload) === encodedPayload &&
                    inserted.row.organizationId === claims.organizationId &&
                    inserted.row.serviceId === claims.serviceId &&
                    inserted.row.deploymentId === claims.deploymentId
                if (!inserted.inserted && !existingMatches) {
                    yield* this.audit(
                        repository,
                        claims,
                        'events.publish',
                        'denied',
                        body.eventId,
                        'event_conflict'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'event_conflict',
                            'Event id already exists with different content'
                        )
                    )
                }
                const replayed = !inserted.inserted
                yield* this.audit(
                    repository,
                    claims,
                    'events.publish',
                    'allowed',
                    body.eventId,
                    null,
                    {
                        type: body.type,
                        category: body.category,
                        replayed,
                    }
                )
                return {
                    eventId: body.eventId,
                    type: body.type,
                    category: body.category,
                    accepted: true as const,
                    replayed,
                    publishedAt: inserted.row.publishedAt.toISOString(),
                }
            })
        }

        lifecycle(
            claims: WorkloadAssertionClaims,
            query: unknown
        ): Effect.Effect<
            AsyncIterableIterator<LifecycleStreamItem>,
            RuntimeAppG03ServiceError,
            RuntimeAppEventsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeLifecycleStreamQuerySchema.safeParse(
                    query ?? {}
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid lifecycle stream query'
                        )
                    )
                }
                const opts = parsed.data
                let afterCursor: {
                    readonly publishedAtMs: number
                    readonly sequence: string
                } | null = null
                if (opts.after !== undefined) {
                    const decoded = decodeRuntimeEventCursor(opts.after)
                    if (decoded === null) {
                        yield* this.audit(
                            repository,
                            claims,
                            'events.lifecycle',
                            'denied',
                            null,
                            'invalid_cursor'
                        )
                        return yield* Effect.fail(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_cursor',
                                'Malformed lifecycle event cursor'
                            )
                        )
                    }
                    const retentionFrom = new Date(
                        now.getTime() - config.eventRetentionHours * 3_600_000
                    )
                    if (decoded.publishedAtMs < retentionFrom.getTime()) {
                        yield* this.audit(
                            repository,
                            claims,
                            'events.lifecycle',
                            'denied',
                            null,
                            'cursor_expired'
                        )
                        return yield* Effect.fail(
                            new RuntimeAppG03PreconditionError(
                                'cursor_expired',
                                'Lifecycle event cursor has expired; reload the stream',
                                {
                                    retentionHours: config.eventRetentionHours,
                                }
                            )
                        )
                    }
                    afterCursor = {
                        publishedAtMs: decoded.publishedAtMs,
                        sequence: decoded.sequence,
                    }
                }
                const scope = {
                    organizationId: claims.organizationId,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                }
                const signal = new EventChangeSignal()
                const listenResult = yield* Effect.result(
                    Effect.tryPromise({
                        try: () =>
                            repository.listenEventChanges(() => {
                                signal.notify()
                            }),
                        catch: () =>
                            new RuntimeAppG03UnavailableError(
                                'runtime_store_unavailable'
                            ),
                    })
                )
                if (Result.isFailure(listenResult)) {
                    return yield* Effect.fail(listenResult.failure)
                }
                const close = listenResult.success
                const initialResult = yield* Effect.result(
                    Effect.gen(function* () {
                        if (afterCursor !== null) {
                            const limit = opts.tail === 0 ? 0 : opts.tail
                            const rows =
                                limit === 0
                                    ? []
                                    : yield* storeCall(() =>
                                          repository.listEventsAfter(
                                              scope,
                                              afterCursor,
                                              {
                                                  limit,
                                                  category: opts.category,
                                              }
                                          )
                                      )
                            return { rows, lastCursor: afterCursor }
                        }
                        const baseline = yield* storeCall(() =>
                            repository.listRecentEvents(scope, {
                                limit: Math.max(opts.tail, 1),
                                category: opts.category,
                            })
                        )
                        const last = baseline[baseline.length - 1]
                        const lastCursor =
                            last === undefined
                                ? { publishedAtMs: 0, sequence: '0' }
                                : {
                                      publishedAtMs: last.publishedAt.getTime(),
                                      sequence: String(last.sequence),
                                  }
                        return {
                            rows: opts.tail === 0 ? [] : baseline,
                            lastCursor,
                        }
                    })
                )
                if (Result.isFailure(initialResult)) {
                    signal.dispose()
                    yield* Effect.promise(() => close().catch(() => undefined))
                    return yield* Effect.fail(initialResult.failure)
                }
                let lastCursor = initialResult.success.lastCursor
                const initialRows = initialResult.success.rows
                yield* this.audit(
                    repository,
                    claims,
                    'events.lifecycle',
                    'allowed',
                    null,
                    null,
                    {
                        tail: opts.tail,
                        category: opts.category ?? null,
                        resumed: opts.after !== undefined,
                    }
                )
                async function* generate(): AsyncGenerator<LifecycleStreamItem> {
                    try {
                        for (const row of initialRows) {
                            lastCursor = {
                                publishedAtMs: row.publishedAt.getTime(),
                                sequence: String(row.sequence),
                            }
                            yield {
                                cursor: encodeRuntimeEventCursor({
                                    sequence: row.sequence,
                                    publishedAt: row.publishedAt,
                                }),
                                event: {
                                    ...toLifecycleEvent(row),
                                    payload: eventToPayload(row),
                                },
                            }
                        }
                        for (;;) {
                            if (signal.isDisposed) return
                            const rows = await repository.listEventsAfter(
                                scope,
                                lastCursor,
                                { limit: 100, category: opts.category }
                            )
                            if (rows.length > 0) {
                                for (const row of rows) {
                                    lastCursor = {
                                        publishedAtMs:
                                            row.publishedAt.getTime(),
                                        sequence: String(row.sequence),
                                    }
                                    yield {
                                        cursor: encodeRuntimeEventCursor({
                                            sequence: row.sequence,
                                            publishedAt: row.publishedAt,
                                        }),
                                        event: {
                                            ...toLifecycleEvent(row),
                                            payload: eventToPayload(row),
                                        },
                                    }
                                }
                                continue
                            }
                            const active = await signal.wait()
                            if (!active) return
                        }
                    } finally {
                        signal.dispose()
                        await close().catch(() => undefined)
                    }
                }
                const generator = generate()
                const wrapped: AsyncIterableIterator<LifecycleStreamItem> = {
                    next: () => generator.next(),
                    return: async (value) => {
                        signal.dispose()
                        await close().catch(() => undefined)
                        return generator.return(
                            value as LifecycleStreamItem | undefined
                        )
                    },
                    throw: async (error) => {
                        signal.dispose()
                        await close().catch(() => undefined)
                        return generator.throw(error)
                    },
                    [Symbol.asyncIterator]() {
                        return this
                    },
                }
                return wrapped
            })
        }
    }
}
