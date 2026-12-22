import { Context, Effect } from 'effect'

import type {
    LogDrain,
    LogDrainCreateBody,
    LogDrainDeliveries,
    LogDrainDelivery,
    LogDrainFlushResult,
    LogDrainList,
    LogDrainStatus,
    LogDrainTestResult,
    LogDrainUpdateBody,
} from '@deployer/runtime-contracts'
import { attempt } from '@deployer/shared/core/utils/effects'

import {
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

import {
    LogDrainNotFoundError,
    LogDrainValidationError,
    decodeLogDrainDeliveryCursor,
    encodeLogDrainDeliveryCursor,
    normalizeLogDrainFilter,
    sanitizeLogDrainHeaders,
    validateLogDrainUrl,
} from './log-drain.rules'

import type { LogDrainDispatcherShape } from './log-drain.dispatcher'
import type { LogDrainRepository } from './log-drain.repository'
import type {
    LogDrainDeliveryRecord,
    LogDrainDestination,
} from './log-drain.types'

export type LogDrainServiceShape = {
    readonly list: () => Effect.Effect<LogDrainList, unknown>
    readonly status: () => Effect.Effect<LogDrainStatus, unknown>
    readonly create: (
        input: LogDrainCreateBody
    ) => Effect.Effect<LogDrain, unknown>
    readonly update: (
        id: string,
        input: LogDrainUpdateBody
    ) => Effect.Effect<LogDrain, unknown>
    readonly remove: (id: string) => Effect.Effect<{ deleted: true }, unknown>
    readonly test: (id: string) => Effect.Effect<LogDrainTestResult, unknown>
    readonly flush: () => Effect.Effect<LogDrainFlushResult, unknown>
    readonly deliveries: (input: {
        drainId?: string | undefined
        status?: 'retrying' | 'delivered' | 'failed' | 'dead-letter' | undefined
        limit?: number | undefined
        cursor?: string | undefined
    }) => Effect.Effect<LogDrainDeliveries, unknown>
}

const toDeliveryView = (row: LogDrainDeliveryRecord): LogDrainDelivery => ({
    id: row.id,
    drainId: row.drainId,
    status: row.status,
    batchSize: row.batchSize,
    attempts: row.attempts,
    statusCode: row.statusCode,
    error: row.error,
    firstAttemptAt: row.firstAttemptAt.toISOString(),
    lastAttemptAt: row.lastAttemptAt.toISOString(),
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
})

const toView = (
    drain: LogDrainDestination,
    lastDelivery: LogDrainDeliveryRecord | null
): LogDrain => ({
    id: drain.id,
    name: drain.name,
    kind: drain.kind,
    url: drain.url,
    enabled: drain.enabled,
    headerNames: Object.keys(drain.headers ?? {}),
    tokenConfigured: drain.token !== null && drain.token !== '',
    filters: drain.filters,
    batchSize: drain.batchSize,
    flushIntervalMs: drain.flushIntervalMs,
    createdAt: drain.createdAt.toISOString(),
    updatedAt: drain.updatedAt.toISOString(),
    lastDelivery: lastDelivery === null ? null : toDeliveryView(lastDelivery),
})

const asInvalid = (error: unknown): never => {
    if (error instanceof LogDrainValidationError)
        throw new RuntimeInvalid({ reason: error.reason })
    throw error
}

/**
 * CRUD, test and delivery history for `/settings/log-drains`.
 *
 * Every persisted value is validated here; the BFF/controller only proves the caller is
 * an administrator. Read responses never include a header VALUE or the token, only the
 * header names and `tokenConfigured`.
 */
export class LogDrainService extends Context.Service<
    LogDrainService,
    LogDrainServiceShape
>()('runtime/LogDrainService') {
    static readonly live = class LogDrainServiceImpl implements LogDrainServiceShape {
        constructor(
            private readonly store: LogDrainRepository,
            private readonly dispatcher: LogDrainDispatcherShape
        ) {}

        list(): ReturnType<LogDrainServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const drains = yield* attempt(() => this.store.list())
                const latest = yield* attempt(() =>
                    this.store.latestDeliveryByDrain()
                )
                return {
                    drains: drains.map((drain) =>
                        toView(drain, latest.get(drain.id) ?? null)
                    ),
                    queue: this.dispatcher.snapshot(),
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        status(): ReturnType<LogDrainServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const drains = yield* attempt(() => this.store.list())
                const latest = yield* attempt(() =>
                    this.store.latestDeliveryByDrain()
                )
                return {
                    drains: drains.map((drain) => {
                        const last = latest.get(drain.id) ?? null
                        return {
                            id: drain.id,
                            name: drain.name,
                            enabled: drain.enabled,
                            lastDelivery:
                                last === null ? null : toDeliveryView(last),
                        }
                    }),
                    queue: this.dispatcher.snapshot(),
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        create(
            input: LogDrainCreateBody
        ): ReturnType<LogDrainServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const validated = yield* attempt(async () => {
                    try {
                        return {
                            url: await validateLogDrainUrl(input.url),
                            headers: sanitizeLogDrainHeaders(input.headers),
                        }
                    } catch (error) {
                        return asInvalid(error)
                    }
                })
                const drain = yield* attempt(() =>
                    this.store.create({
                        name: input.name,
                        kind: input.kind,
                        url: validated.url,
                        enabled: input.enabled,
                        headers: validated.headers,
                        token: input.token ?? null,
                        filters: normalizeLogDrainFilter(input.filters),
                        batchSize: input.batchSize,
                        flushIntervalMs: input.flushIntervalMs,
                    })
                )
                this.dispatcher.refresh()
                return toView(drain, null)
            })
        }

        update(
            id: string,
            input: LogDrainUpdateBody
        ): ReturnType<LogDrainServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* attempt(() => this.store.findById(id))
                if (current === null)
                    return yield* new RuntimeNotFound({
                        reason: `Log drain '${id}' not found`,
                    })

                const validated = yield* attempt(async () => {
                    try {
                        return {
                            url:
                                input.url === undefined
                                    ? current.url
                                    : await validateLogDrainUrl(input.url),
                            headers:
                                input.headers === undefined
                                    ? current.headers
                                    : sanitizeLogDrainHeaders(input.headers),
                        }
                    } catch (error) {
                        return asInvalid(error)
                    }
                })

                const filters =
                    input.filters === undefined
                        ? current.filters
                        : input.filters === null
                          ? normalizeLogDrainFilter(null)
                          : normalizeLogDrainFilter({
                                ...current.filters,
                                ...input.filters,
                            })

                const updated = yield* attempt(() =>
                    this.store.update(id, {
                        ...(input.name === undefined
                            ? {}
                            : { name: input.name }),
                        ...(input.kind === undefined
                            ? {}
                            : { kind: input.kind }),
                        url: validated.url,
                        ...(input.enabled === undefined
                            ? {}
                            : { enabled: input.enabled }),
                        headers: validated.headers,
                        ...(input.token === undefined
                            ? {}
                            : { token: input.token }),
                        filters,
                        ...(input.batchSize === undefined
                            ? {}
                            : { batchSize: input.batchSize }),
                        ...(input.flushIntervalMs === undefined
                            ? {}
                            : { flushIntervalMs: input.flushIntervalMs }),
                    })
                )
                if (updated === null)
                    return yield* new RuntimeNotFound({
                        reason: `Log drain '${id}' not found`,
                    })
                this.dispatcher.refresh()
                const latest = yield* attempt(() =>
                    this.store.latestDeliveryByDrain()
                )
                return toView(updated, latest.get(id) ?? null)
            })
        }

        remove(id: string): ReturnType<LogDrainServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                const removed = yield* attempt(() => this.store.remove(id))
                if (!removed)
                    return yield* new RuntimeNotFound({
                        reason: `Log drain '${id}' not found`,
                    })
                this.dispatcher.refresh()
                return { deleted: true as const }
            })
        }

        test(id: string): ReturnType<LogDrainServiceShape['test']> {
            return Effect.gen({ self: this }, function* () {
                return yield* attempt(() => this.dispatcher.sendTest(id)).pipe(
                    Effect.catch((error) =>
                        error instanceof LogDrainNotFoundError
                            ? Effect.fail(
                                  new RuntimeNotFound({
                                      reason: error.message,
                                  })
                              )
                            : Effect.fail(error)
                    )
                )
            })
        }

        flush(): ReturnType<LogDrainServiceShape['flush']> {
            return Effect.gen({ self: this }, function* () {
                return yield* attempt(() => this.dispatcher.flushNow())
            })
        }

        deliveries(input: {
            drainId?: string | undefined
            status?:
                'retrying' | 'delivered' | 'failed' | 'dead-letter' | undefined
            limit?: number | undefined
            cursor?: string | undefined
        }): ReturnType<LogDrainServiceShape['deliveries']> {
            return Effect.gen({ self: this }, function* () {
                const limit = input.limit ?? 50
                const cursor =
                    input.cursor === undefined
                        ? null
                        : decodeLogDrainDeliveryCursor(input.cursor)
                if (input.cursor !== undefined && cursor === null) {
                    return yield* new RuntimeInvalid({
                        reason: 'The delivery cursor is not valid.',
                    })
                }
                // One extra row answers "is there an older page?" without a
                // second count query; the page itself stays `limit` rows.
                const rows = yield* attempt(() =>
                    this.store.listDeliveries({
                        ...(input.drainId === undefined
                            ? {}
                            : { drainId: input.drainId }),
                        ...(input.status === undefined
                            ? {}
                            : { status: input.status }),
                        ...(cursor === null ? {} : { cursor }),
                        limit: limit + 1,
                    })
                )
                const page = rows.slice(0, limit)
                const last = page.at(-1)
                const nextCursor =
                    rows.length > limit && last !== undefined
                        ? encodeLogDrainDeliveryCursor({
                              createdAt: last.createdAt,
                              id: last.id,
                          })
                        : null
                return {
                    deliveries: page.map(toDeliveryView),
                    nextCursor,
                    generatedAt: new Date().toISOString(),
                }
            })
        }
    }
}
