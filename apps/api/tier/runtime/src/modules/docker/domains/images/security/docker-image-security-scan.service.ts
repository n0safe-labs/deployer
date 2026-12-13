import { Context, Effect, PubSub, Stream } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    DockerImageSecurityScanEvent,
    DockerRuntimeEvent,
} from '@deployer/contracts-entities'
import { dockerVulnerabilityEntrySchema } from '@deployer/contracts-entities'
import type { EffectHostShape } from '@deployer/nest-effect'
import {
    dockerImageSecurityScanHistorySummarySchema,
    type DockerImageSecurityScanHistory,
    type DockerImageSecurityScanHistoryQueryInput,
    type DockerImageSecurityScanHistorySummary,
} from '@deployer/runtime-contracts/modules/docker/security/scanning/images/history'
import type { DockerImageSecurityScanStreamQueryInput } from '@deployer/runtime-contracts/modules/docker/security/scanning/images/stream'

import type { DockerRuntimeMeshRelayService } from '../../../common/mesh/docker-runtime-mesh-relay.service'
import type { ResolvedImageSecurityScan } from '../../../repositories/images/security/docker-image-scanner/docker-image-scanner.types'
import type { DockerImageSecurityRepository } from '../../../repositories/images/security/docker-image-security.repository'

const IMAGE_SCAN_STREAM_REPLAY_BUFFER_SIZE = 600
const DEFAULT_IMAGE_SCAN_CACHE_AGE_MS = 6 * 60 * 60 * 1_000
const DEFAULT_IMAGE_SCAN_HISTORY_LIMIT = 25

/** The stored summary is JSONB; a row we cannot read is reported as no summary, never invented. */
function toHistorySummary(
    raw: Record<string, unknown>
): DockerImageSecurityScanHistorySummary | null {
    const parsed = dockerImageSecurityScanHistorySummarySchema.safeParse(raw)
    return parsed.success ? parsed.data : null
}

/** The stored findings are JSONB; an entry we cannot read is skipped, never invented. */
function toHistoryFindings(
    raw: unknown
): DockerImageSecurityScanHistory['items'][number]['findings'] {
    if (!Array.isArray(raw)) {
        return []
    }

    const findings: DockerImageSecurityScanHistory['items'][number]['findings'] =
        []
    for (const candidate of raw) {
        const parsed = dockerVulnerabilityEntrySchema.safeParse(candidate)
        if (parsed.success) {
            findings.push(parsed.data)
        }
    }
    return findings
}

type ActiveImageScanStream = {
    imageId: string
    events: PubSub.PubSub<DockerImageSecurityScanEvent>
    subscriberCount: number
}

export type EnsureImageSecurityScanResult = {
    started: boolean
    reason: 'started' | 'already-running' | 'cached'
    imageId: string
}

export type EnsureImageSecurityScanOptions = {
    waitForCompletion?: boolean
}

/**
 * Runs one image's scan and publishes its events.
 *
 * ── WHY A `PubSub` AND NOT A `ReplaySubject` ────────────────────────────────
 * A procedure's `.effect()` handler may return a `Stream`, and the boundary converts it
 * once; an `Observable` it cannot carry, so an RxJS collaborator here forced
 * `streamImageSecurityScan` to stay `.handler()` and lose the contract's output check.
 * The replay buffer is the `ReplaySubject(600)` it replaces: a subscriber that joins a
 * running scan still sees the stages it missed.
 */
class DockerImageSecurityScanServiceImpl {
    private readonly imageSecurityScanStreamsInFlight = new Map<
        string,
        ActiveImageScanStream
    >()

    constructor(
        private readonly dockerImageSecurityRepository: Pick<
            DockerImageSecurityRepository,
            | 'getPersistedImageSecurityScan'
            | 'listImageSecurityScanHistory'
            | 'streamImageSecurityScan'
        >,
        private readonly dockerRuntimeMeshRelayService: Pick<
            DockerRuntimeMeshRelayService,
            'relayRuntimeEvent'
        >,
        private readonly host: EffectHostShape
    ) {}

    /**
     * Creates or joins the scan for this image and returns the stream of its events.
     *
     * The scan starts when the procedure runs, not when the client begins pulling: a
     * `Stream` is a description, so the job is forked on the app runtime instead of
     * being tied to the subscriber that happened to call first.
     */
    streamImageSecurityScan(
        input: DockerImageSecurityScanStreamQueryInput
    ): Effect.Effect<Stream.Stream<DockerImageSecurityScanEvent, unknown>> {
        return Effect.gen({ self: this }, function* () {
            const imageId = this.normalizeImageIdentifier(input.imageId)
            const active = this.imageSecurityScanStreamsInFlight.get(imageId)
            if (active) {
                return this.observeActiveImageScanStream(active)
            }

            if (input.forceScan ?? false) {
                return this.observeActiveImageScanStream(
                    yield* this.startImageSecurityScanStream(imageId, input)
                )
            }

            return this.observePersistedImageSecuritySnapshot(
                imageId,
                input.maxCacheAgeMs ?? DEFAULT_IMAGE_SCAN_CACHE_AGE_MS
            )
        })
    }

    /**
     * The scans the runtime stored for one image, newest first.
     *
     * A stored row is a completed scan (or an error the writer recorded), not a replay: the
     * summary it carries has no `cached` flag. The live stream is still the only way to start a
     * scan; this read never triggers one.
     */
    history(
        input: DockerImageSecurityScanHistoryQueryInput
    ): Effect.Effect<DockerImageSecurityScanHistory, unknown> {
        return Effect.gen({ self: this }, function* () {
            const page = yield* Effect.tryPromise({
                try: () =>
                    this.dockerImageSecurityRepository.listImageSecurityScanHistory(
                        {
                            imageId: this.normalizeImageIdentifier(
                                input.imageId
                            ),
                            limit:
                                input.limit ?? DEFAULT_IMAGE_SCAN_HISTORY_LIMIT,
                            ...(input.cursor === undefined
                                ? {}
                                : { cursor: input.cursor }),
                        }
                    ),
                catch: (error) => error,
            })

            return {
                items: page.items.map((row) => ({
                    id: row.id,
                    imageId: row.imageId,
                    scanHash: row.scanHash,
                    scanStatus: row.scanStatus,
                    scannedAt: row.scannedAt.toISOString(),
                    summary: toHistorySummary(row.scanSummary),
                    findings: toHistoryFindings(row.vulnerabilities),
                })),
                nextCursor: page.nextCursor,
            }
        })
    }

    /**
     * Starts a scan for a background caller and optionally waits for its completion.
     *
     * Promise-facing because the auto-scan queue that calls it is a Promise loop; the
     * work itself is an Effect, so `runUnwrapped` keeps it on the app runtime instead
     * of re-implementing the wait with a subscription.
     */
    ensureImageSecurityScan(
        input: DockerImageSecurityScanStreamQueryInput,
        options: EnsureImageSecurityScanOptions = {}
    ): Promise<EnsureImageSecurityScanResult> {
        return this.host.runUnwrapped(
            this.ensureImageSecurityScanEffect(input, options)
        )
    }

    private ensureImageSecurityScanEffect(
        input: DockerImageSecurityScanStreamQueryInput,
        options: EnsureImageSecurityScanOptions
    ): Effect.Effect<EnsureImageSecurityScanResult, unknown> {
        return Effect.gen({ self: this }, function* () {
            const imageId = this.normalizeImageIdentifier(input.imageId)
            const forceScan = input.forceScan ?? false
            const maxCacheAgeMs =
                input.maxCacheAgeMs ?? DEFAULT_IMAGE_SCAN_CACHE_AGE_MS
            const waitForCompletion = options.waitForCompletion ?? false

            const existing = this.imageSecurityScanStreamsInFlight.get(imageId)
            if (existing) {
                if (waitForCompletion) {
                    yield* this.awaitCompletion(existing)
                }

                return {
                    started: false,
                    reason: 'already-running',
                    imageId,
                }
            }

            if (!forceScan) {
                const persisted = yield* this.readPersistedImageSecurityScan(
                    imageId,
                    maxCacheAgeMs
                )

                if (persisted) {
                    return {
                        started: false,
                        reason: 'cached',
                        imageId,
                    }
                }
            }

            const active = yield* this.startImageSecurityScanStream(
                imageId,
                input
            )

            if (waitForCompletion) {
                yield* this.awaitCompletion(active)
            }

            return {
                started: true,
                reason: 'started',
                imageId,
            }
        })
    }

    private observeActiveImageScanStream(
        active: ActiveImageScanStream
    ): Stream.Stream<DockerImageSecurityScanEvent> {
        // The counter is relay metadata (`scanSubscribers`), not stream state: it is
        // incremented at subscription start and released on success, failure or
        // interruption alike, which `onStart` + `ensuring` guarantees.
        return Stream.fromPubSub(active.events).pipe(
            Stream.onStart(
                Effect.sync(() => {
                    active.subscriberCount += 1
                })
            ),
            Stream.ensuring(
                Effect.sync(() => {
                    active.subscriberCount = Math.max(
                        0,
                        active.subscriberCount - 1
                    )
                })
            )
        )
    }

    private observePersistedImageSecuritySnapshot(
        imageId: string,
        maxCacheAgeMs: number
    ): Stream.Stream<DockerImageSecurityScanEvent, unknown> {
        return Stream.unwrap(
            Effect.gen({ self: this }, function* () {
                const running =
                    this.imageSecurityScanStreamsInFlight.get(imageId)
                if (running) {
                    return this.observeActiveImageScanStream(running)
                }

                const persisted = yield* this.readPersistedImageSecurityScan(
                    imageId,
                    maxCacheAgeMs
                )

                // A scan may have started while the snapshot was read: follow it rather
                // than answering with the stale (or missing) row.
                const startedMeanwhile =
                    this.imageSecurityScanStreamsInFlight.get(imageId)
                if (startedMeanwhile) {
                    return this.observeActiveImageScanStream(startedMeanwhile)
                }

                return persisted?.scanSummary
                    ? Stream.make(
                          this.cachedCompleteEvent(
                              imageId,
                              persisted.scanSummary,
                              persisted.vulnerabilities
                          )
                      )
                    : Stream.empty
            })
        )
    }

    private startImageSecurityScanStream(
        imageId: string,
        input: DockerImageSecurityScanStreamQueryInput
    ): Effect.Effect<ActiveImageScanStream> {
        return Effect.gen({ self: this }, function* () {
            const existing = this.imageSecurityScanStreamsInFlight.get(imageId)
            if (existing) {
                return existing
            }

            const events =
                yield* PubSub.unbounded<DockerImageSecurityScanEvent>({
                    replay: IMAGE_SCAN_STREAM_REPLAY_BUFFER_SIZE,
                })
            const active: ActiveImageScanStream = {
                imageId,
                events,
                subscriberCount: 0,
            }
            this.imageSecurityScanStreamsInFlight.set(imageId, active)

            this.host.fork(
                `image-security-scan:${imageId}`,
                this.runImageSecurityScanJob(imageId, input, active)
            )

            return active
        })
    }

    private awaitCompletion(
        active: ActiveImageScanStream
    ): Effect.Effect<void> {
        return Stream.runDrain(
            this.observeActiveImageScanStream(active).pipe(Stream.ignore)
        )
    }

    private runImageSecurityScanJob(
        imageId: string,
        input: DockerImageSecurityScanStreamQueryInput,
        active: ActiveImageScanStream
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            this.publishImageScanRuntimeEvent(imageId, 'scan_start', {
                state: 'running',
                cached: false,
                subscribers: String(active.subscriberCount),
            })

            const forceScan = input.forceScan ?? false
            const maxCacheAgeMs =
                input.maxCacheAgeMs ?? DEFAULT_IMAGE_SCAN_CACHE_AGE_MS

            if (!forceScan) {
                const persisted = yield* this.readPersistedImageSecurityScan(
                    imageId,
                    maxCacheAgeMs
                )

                if (persisted?.scanSummary) {
                    this.emit(
                        active,
                        this.cachedCompleteEvent(
                            imageId,
                            persisted.scanSummary,
                            persisted.vulnerabilities
                        )
                    )

                    this.publishImageScanRuntimeEvent(
                        imageId,
                        'scan_complete',
                        {
                            state: 'completed',
                            cached: true,
                            subscribers: String(active.subscriberCount),
                        }
                    )
                    return
                }
            }

            const completion = { seen: false }
            const failure = { seen: false, error: null as string | null }

            yield* fromAbortable(
                async (signal) => {
                    // Scan has no AbortSignal; drop callbacks at boundaries.
                    signal.throwIfAborted()
                    const scan =
                        await this.dockerImageSecurityRepository.streamImageSecurityScan(
                            imageId,
                            {
                                onEvent: (event) => {
                                    if (signal.aborted) return
                                    this.emit(active, event)

                                    // A session-level error (scanner === null), such as
                                    // every vulnerability scanner failing, has no
                                    // `complete` event behind it; the runtime activity
                                    // must end in `scan_error`, not in the
                                    // `scan_complete` fallback below.
                                    if (
                                        event.type === 'error' &&
                                        event.scanner === null
                                    ) {
                                        failure.seen = true
                                        failure.error = event.payload.error
                                    }

                                    if (
                                        event.type !== 'complete' &&
                                        event.stage !== 'completed'
                                    ) {
                                        this.publishImageScanRuntimeEvent(
                                            imageId,
                                            'scan_progress',
                                            {
                                                state: event.stage,
                                                cached: false,
                                                subscribers: String(
                                                    active.subscriberCount
                                                ),
                                                progress: event.progress,
                                                stage: event.stage,
                                                scanner: event.scanner,
                                                message: event.message,
                                            }
                                        )
                                    }

                                    if (
                                        event.type === 'complete' ||
                                        event.stage === 'completed'
                                    ) {
                                        completion.seen = true
                                        this.publishImageScanRuntimeEvent(
                                            imageId,
                                            'scan_complete',
                                            {
                                                state: 'completed',
                                                cached: Boolean(
                                                    event.scanSummary?.cached
                                                ),
                                                subscribers: String(
                                                    active.subscriberCount
                                                ),
                                                progress: event.progress,
                                                stage: event.stage,
                                                scanner: event.scanner,
                                                message: event.message,
                                            }
                                        )
                                    }
                                },
                            }
                        )
                    signal.throwIfAborted()
                    return scan
                },
                (error) => error
            )

            if (!completion.seen) {
                if (failure.seen) {
                    this.publishImageScanRuntimeEvent(imageId, 'scan_error', {
                        state: 'error',
                        cached: false,
                        error: failure.error ?? 'Security scan failed',
                        subscribers: String(active.subscriberCount),
                        progress: null,
                        stage: 'error',
                        scanner: null,
                        message: 'Security scan failed',
                    })
                } else {
                    this.publishImageScanRuntimeEvent(
                        imageId,
                        'scan_complete',
                        {
                            state: 'completed',
                            cached: false,
                            subscribers: String(active.subscriberCount),
                        }
                    )
                }
            }
        }).pipe(
            // The scan reports its failure as an event, so the stream ends normally:
            // a failing job would leave the subscriber with an error and no summary.
            // `catchIf(() => true, …)` catches the typed failure only; interruption
            // still reaches the `ensuring` below, which is what shutdown depends on.
            Effect.catchIf(
                () => true,
                (error) =>
                    Effect.sync(() => {
                        this.emit(active, {
                            imageId,
                            timestamp: new Date().toISOString(),
                            type: 'error',
                            stage: 'error',
                            scanner: null,
                            message: 'Security scan stream failed',
                            progress: null,
                            logLine: this.formatError(error),
                            payload: {
                                error: this.formatError(error),
                                scannerResult: null,
                            },
                        })

                        this.publishImageScanRuntimeEvent(
                            imageId,
                            'scan_error',
                            {
                                state: 'error',
                                cached: false,
                                error: this.formatError(error),
                                subscribers: String(active.subscriberCount),
                                progress: null,
                                stage: 'error',
                                scanner: null,
                                message: 'Security scan stream failed',
                            }
                        )
                    })
            ),
            Effect.ensuring(
                Effect.gen({ self: this }, function* () {
                    const current =
                        this.imageSecurityScanStreamsInFlight.get(imageId)
                    if (current === active) {
                        this.imageSecurityScanStreamsInFlight.delete(imageId)
                    }

                    yield* PubSub.shutdown(active.events)
                })
            )
        )
    }

    private readPersistedImageSecurityScan(
        imageId: string,
        maxCacheAgeMs: number
    ): Effect.Effect<ResolvedImageSecurityScan | null, unknown> {
        return Effect.tryPromise({
            try: () =>
                this.dockerImageSecurityRepository.getPersistedImageSecurityScan(
                    imageId,
                    { maxAgeMs: maxCacheAgeMs }
                ),
            catch: (error) => error,
        })
    }

    private cachedCompleteEvent(
        imageId: string,
        scanSummary: NonNullable<ResolvedImageSecurityScan['scanSummary']>,
        vulnerabilities: ResolvedImageSecurityScan['vulnerabilities']
    ): DockerImageSecurityScanEvent {
        return {
            imageId,
            timestamp: new Date().toISOString(),
            type: 'complete',
            stage: 'completed',
            scanner: null,
            message: 'Using cached security scan result from database',
            progress: 100,
            logLine: null,
            scanSummary,
            vulnerabilities,
            payload: {
                scanSummary,
                vulnerabilities,
            },
        }
    }

    private emit(
        active: ActiveImageScanStream,
        event: DockerImageSecurityScanEvent
    ): void {
        PubSub.publishUnsafe(event)(active.events)
    }

    private publishImageScanRuntimeEvent(
        imageId: string,
        action: 'scan_start' | 'scan_progress' | 'scan_complete' | 'scan_error',
        context: {
            state: string
            cached: boolean
            subscribers: string
            error?: string
            progress?: number | null
            stage?: DockerImageSecurityScanEvent['stage']
            scanner?: DockerImageSecurityScanEvent['scanner']
            message?: string
        }
    ): void {
        const event: DockerRuntimeEvent = {
            type: 'docker_event',
            source: 'image',
            action,
            actorId: imageId,
            actorAttributes: {
                scanState: context.state,
                scanCached: context.cached ? 'true' : 'false',
                scanSubscribers: context.subscribers,
                ...(typeof context.progress === 'number'
                    ? { scanProgress: String(context.progress) }
                    : {}),
                ...(context.stage ? { scanStage: context.stage } : {}),
                ...(context.scanner ? { scanScanner: context.scanner } : {}),
                ...(context.message ? { scanMessage: context.message } : {}),
                ...(context.error ? { scanError: context.error } : {}),
            },
            scope: 'local',
            from: 'docker-image-security-scan',
            eventId: `scan:${action}:${imageId}:${String(Date.now())}`,
            nodeId: null,
            timestamp: new Date().toISOString(),
            timestampNano: null,
            raw: {
                synthetic: true,
                lifecycle: 'image_security_scan',
            },
            payload: {
                imageId,
                imageName: null,
                repository: null,
                tag: null,
            },
        }

        this.dockerRuntimeMeshRelayService.relayRuntimeEvent(event)
    }

    private normalizeImageIdentifier(value: string): string {
        return value.trim()
    }

    private formatError(error: unknown): string {
        if (error instanceof Error) {
            return error.message
        }

        if (typeof error === 'string') {
            return error
        }

        try {
            return JSON.stringify(error)
        } catch {
            return String(error)
        }
    }
}

/** The shape IS the implementation, derived rather than restated. */
export type DockerImageSecurityScanServiceShape =
    DockerImageSecurityScanServiceImpl

export class DockerImageSecurityScanService extends Context.Service<
    DockerImageSecurityScanService,
    DockerImageSecurityScanServiceShape
>()('runtime/DockerImageSecurityScanService') {
    static readonly live = DockerImageSecurityScanServiceImpl
}
