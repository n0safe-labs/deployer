import { Context, Effect, Result } from 'effect'

import type { DockerEngine } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { parseTraefikAccessLogLine } from '../requests.parser'
import {
    RequestsRepositoryPort,
    type RequestsRepositoryShape,
} from '../requests.ports'
import { resolveRequestRetention } from '../requests.retention'
import {
    REQUEST_EVENT_COLLECT_INTERVAL_MS,
    REQUEST_EVENT_FIRST_TAIL,
    REQUEST_EVENT_INITIAL_LOOKBACK_MS,
    REQUEST_EVENT_TAIL,
} from '../requests.types'
import {
    TraefikAccessLogSource,
    traefikAccessLogUsable,
} from '../traefik-access-log.source'

export type RequestsCollectionResult = {
    /** Parsed access-log lines this tick. */
    parsed: number
    /** Rows the store accepted (a replayed fingerprint is not a new row). */
    stored: number
    /** Lines that were not access-log records. */
    ignored: number
    /** Why the source was skipped, or null when it was read. */
    reason: string | null
}

export type RequestsCollectorRequirements =
    RequestsRepositoryPort | TraefikAccessLogSource | DockerEngine

export type RequestsCollectorShape =
    ServiceLifecycleShape<RequestsCollectorRequirements> & {
        readonly collectOnce: () => Effect.Effect<
            RequestsCollectionResult,
            never,
            RequestsCollectorRequirements
        >
    }

export type RequestsCollectorOptions = {
    readonly now?: () => number
    readonly intervalMs?: number
    readonly initialLookbackMs?: number
}

/**
 * Apply retention without failing the collection tick.
 *
 * Retention is independent of the access-log source: a policy read failure
 * logs a warning and skips deletion, and a disabled/unusable policy deletes
 * nothing rather than guessing a window.
 */
function pruneRequests(
    repository: RequestsRepositoryShape,
    now: Date
): Effect.Effect<void> {
    return Effect.gen(function* () {
        const loaded = yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const policy = await repository.readRetentionPolicy()
                signal.throwIfAborted()
                return policy
            },
            catch: (error) => error,
        }).pipe(Effect.result)
        if (Result.isFailure(loaded)) {
            yield* Effect.logWarning(
                `Requests retention policy could not be read; skipping prune: ${String(loaded.failure)}`
            )
            return
        }
        const resolution = resolveRequestRetention(loaded.success)
        if (!resolution.enabled) return
        if (!resolution.usable) {
            yield* Effect.logWarning(
                `Requests retention policy is unusable; skipping prune: ${resolution.configurationError ?? 'unknown configuration error'}`
            )
            return
        }
        yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                await repository.prune(now, resolution)
                signal.throwIfAborted()
            },
            catch: (error) => error,
        }).pipe(
            Effect.catch((error) =>
                Effect.logWarning(
                    `Requests retention prune failed: ${String(error)}`
                )
            )
        )
    })
}

/**
 * The periodic access-log collector.
 *
 * One tick discovers the running ingress, reads only the NEW part of its stdout
 * (Docker `since`, with a small overlap), parses JSON access-log lines, stores the
 * bounded set, and applies age + row-cap retention. A replayed overlap is
 * deduplicated by the row fingerprint.
 *
 * When the ingress is not configured to emit JSON access logs, the tick records
 * that reason and writes nothing: the screen shows the source's own explanation
 * (a manual prerequisite, or an older platform spec to reconcile) instead of
 * charting a synthetic zero.
 */
export class RequestsCollector extends Context.Service<
    RequestsCollector,
    RequestsCollectorShape
>()('runtime/RequestsCollector') {
    static readonly live = class RequestsCollectorImpl implements RequestsCollectorShape {
        private cursorMs: number | null = null
        private firstRead = true

        constructor(private readonly options: RequestsCollectorOptions = {}) {}

        onModuleInit(): Effect.Effect<void> {
            this.cursorMs = null
            this.firstRead = true
            return Effect.void
        }

        onModuleDestroy(): Effect.Effect<void> {
            this.cursorMs = null
            this.firstRead = true
            return Effect.void
        }

        run(): Effect.Effect<void, unknown, RequestsCollectorRequirements> {
            return Effect.forever(
                this.collectOnce()
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Requests collection failed: ${String(cause)}`
                            )
                        )
                    )
                    .pipe(
                        Effect.andThen(
                            Effect.sleep(
                                this.options.intervalMs ??
                                    REQUEST_EVENT_COLLECT_INTERVAL_MS
                            )
                        )
                    )
            )
        }

        collectOnce(): ReturnType<RequestsCollectorShape['collectOnce']> {
            return Effect.gen({ self: this }, function* () {
                const source = yield* TraefikAccessLogSource
                const repository = yield* RequestsRepositoryPort
                const nowMs = this.options.now?.() ?? Date.now()
                const now = new Date(nowMs)

                const discovery = yield* source.discover()
                if (
                    discovery.ingress === null ||
                    !traefikAccessLogUsable(discovery.ingress)
                ) {
                    // Retention is independent of the source: an ingress that stopped
                    // emitting logs must not pin its old rows forever.
                    yield* pruneRequests(repository, now)
                    return {
                        parsed: 0,
                        stored: 0,
                        ignored: 0,
                        reason: discovery.reason,
                    }
                }

                const sinceMs =
                    this.cursorMs ??
                    (yield* Effect.promise(async () => {
                        const last = await repository.latestOccurredAt()
                        return last === null
                            ? nowMs -
                                  (this.options.initialLookbackMs ??
                                      REQUEST_EVENT_INITIAL_LOOKBACK_MS)
                            : Math.min(nowMs, last.getTime() - 60 * 1000)
                    }))

                const firstRead = this.firstRead
                const batch = yield* source.read(
                    new Date(sinceMs),
                    firstRead ? REQUEST_EVENT_FIRST_TAIL : REQUEST_EVENT_TAIL
                )
                if (batch === null) {
                    return {
                        parsed: 0,
                        stored: 0,
                        ignored: 0,
                        reason: discovery.reason,
                    }
                }
                this.firstRead = false

                const parsed = batch.lines
                    .map(parseTraefikAccessLogLine)
                    .filter(
                        (event): event is NonNullable<typeof event> =>
                            event !== null
                    )
                const ignored = batch.lines.length - parsed.length

                const stored =
                    parsed.length === 0
                        ? 0
                        : yield* Effect.promise(() =>
                              repository.recordEvents(parsed)
                          )

                yield* pruneRequests(repository, now)

                // Overlap by two seconds: Docker's `since` has second precision
                // and a line written at the boundary can appear twice. The
                // fingerprint makes the overlap a no-op.
                this.cursorMs = nowMs - 2_000
                return {
                    parsed: parsed.length,
                    stored,
                    ignored,
                    reason: null,
                }
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Requests collection could not complete: ${String(cause)}`
                    ).pipe(
                        Effect.as({
                            parsed: 0,
                            stored: 0,
                            ignored: 0,
                            reason: 'The access-log read failed; this tick wrote nothing.',
                        })
                    )
                )
            )
        }
    }
}
