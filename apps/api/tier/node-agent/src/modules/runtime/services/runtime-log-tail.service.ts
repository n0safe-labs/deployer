import { Context, Effect, Option } from 'effect'

import { unixAuditTargetHash, type UnixAuditEntry } from '@deployer/effect-unix'
import {
    RUNTIME_LOG_TAIL_DEFAULT_BUFFER,
    RUNTIME_LOG_TAIL_MAX_BUFFER,
    runtimeLogTailQuerySchema,
    type RuntimeLogTailEndEvent,
    type RuntimeLogTailEndReason,
    type RuntimeLogTailErrorEvent,
    type RuntimeLogTailEvent,
    type RuntimeLogTailQuery,
} from '@deployer/runtime-app-contracts'

import { DockerEngine } from '../../../network/doors/docker-engine/docker-engine'

import { RuntimeAuditService } from './runtime-audit.service'
import {
    compareRuntimeLogTailCursors,
    decodeRuntimeLogTailCursor,
    encodeRuntimeLogTailCursor,
    matchesRuntimeLogTailText,
    parseRuntimeLogTailLine,
    parseTailSelectors,
    renderRuntimeLogTailLine,
    type RuntimeLogTailCursor,
    type RuntimeLogTailRawFrame,
} from './runtime-log-tail.rules'
import {
    createDockerLogTailSource,
    createLocalFileLogTailSource,
    parseRuntimeLogTailSourceMode,
    resolveRuntimeLogTailSourceMode,
    RuntimeLogTailSourceError,
    RUNTIME_LOG_TAIL_DOCKER_MANUAL_PATH,
    RUNTIME_LOG_TAIL_KUBERNETES_MANUAL_PATH,
    RUNTIME_LOG_TAIL_LOCAL_FILE_MANUAL_PATH,
    RUNTIME_LOG_TAIL_NOMAD_MANUAL_PATH,
    type RuntimeLogTailSource,
    type RuntimeLogTailSourceRequest,
} from './runtime-log-tail.source'

import type { RuntimeDomainCall } from './runtime-domain-gateway.service'
import type { z } from 'zod/v4'

export type RuntimeLogTailQueryInput = z.input<typeof runtimeLogTailQuerySchema>

export type RuntimeLogTailErrorKind =
    | 'invalid_argument'
    | 'cursor_invalid'
    | 'source_unavailable'
    | 'stream_failed'

export class RuntimeLogTailError extends Error {
    readonly kind: RuntimeLogTailErrorKind
    readonly reason: string
    readonly retryable: boolean
    readonly details?: Record<string, unknown>

    constructor(input: {
        readonly kind: RuntimeLogTailErrorKind
        readonly message: string
        readonly reason: string
        readonly retryable: boolean
        readonly details?: Record<string, unknown>
    }) {
        super(input.message)
        this.name = 'RuntimeLogTailError'
        this.kind = input.kind
        this.reason = input.reason
        this.retryable = input.retryable
        this.details = input.details
    }
}

export class RuntimeLogTailRing<T> {
    private readonly items: T[] = []
    private droppedCount = 0
    private overflow = false

    constructor(readonly capacity: number) {
        if (!Number.isInteger(capacity) || capacity < 1) {
            throw new TypeError(
                'Log tail ring capacity must be a positive integer'
            )
        }
    }

    push(item: T): {
        readonly dropped: T | undefined
        readonly overflowed: boolean
    } {
        let dropped: T | undefined
        if (this.items.length >= this.capacity) {
            dropped = this.items.shift()
            this.droppedCount += 1
            this.overflow = true
        }
        this.items.push(item)
        return { dropped, overflowed: this.overflow }
    }

    shift(): T | undefined {
        return this.items.shift()
    }

    get length(): number {
        return this.items.length
    }

    get dropped(): number {
        return this.droppedCount
    }

    get overflowed(): boolean {
        return this.overflow
    }
}

export type RuntimeLogTailAuditSink = Pick<
    RuntimeAuditServiceShapeLike,
    'record'
>

type RuntimeAuditServiceShapeLike = {
    readonly record: (entry: UnixAuditEntry) => Effect.Effect<void, unknown>
}

export type RuntimeLogTailServiceOptions = {
    readonly source?: RuntimeLogTailSource
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly audit?: RuntimeLogTailAuditSink
}

export type RuntimeLogTailServiceShape = {
    readonly tail: (
        call: RuntimeDomainCall,
        query: RuntimeLogTailQueryInput
    ) => Effect.Effect<AsyncIterable<RuntimeLogTailEvent>, RuntimeLogTailError>
}

function defaultDependency(sourceName: string): string {
    switch (sourceName) {
        case 'docker':
            return 'docker-engine'
        case 'local-file':
            return 'RUNTIME_LOG_TAIL_LOCAL_FILE'
        case 'kubernetes':
            return 'kubernetes-api'
        case 'nomad':
            return 'nomad-api'
        default:
            return 'log-source'
    }
}

function defaultManualPath(sourceName: string): string {
    switch (sourceName) {
        case 'docker':
            return RUNTIME_LOG_TAIL_DOCKER_MANUAL_PATH
        case 'local-file':
            return RUNTIME_LOG_TAIL_LOCAL_FILE_MANUAL_PATH
        case 'kubernetes':
            return RUNTIME_LOG_TAIL_KUBERNETES_MANUAL_PATH
        case 'nomad':
            return RUNTIME_LOG_TAIL_NOMAD_MANUAL_PATH
        default:
            return 'Operator -> Runtime node -> configure the runtime log tail source'
    }
}

function mapSourceOpenError(
    error: RuntimeLogTailSourceError,
    sourceName: string
): RuntimeLogTailError {
    const dependency =
        typeof error.details?.dependency === 'string'
            ? error.details.dependency
            : defaultDependency(sourceName)
    const manualPath =
        typeof error.details?.manualPath === 'string'
            ? error.details.manualPath
            : defaultManualPath(sourceName)
    if (error.code === 'log_stream_failed') {
        return new RuntimeLogTailError({
            kind: 'stream_failed',
            message: error.message,
            reason: 'log_stream_failed',
            retryable: error.retryable,
            details: {
                ...(error.details ?? {}),
                dependency,
                manualPath,
                cause: error.reason,
            },
        })
    }
    return new RuntimeLogTailError({
        kind: 'source_unavailable',
        message: error.message,
        reason: 'log_source_unavailable',
        retryable: false,
        details: {
            ...(error.details ?? {}),
            dependency,
            manualPath,
            retryable: false,
            cause: error.reason,
        },
    })
}

function toSourceStreamError(
    error: unknown,
    sourceName: string
): RuntimeLogTailSourceError {
    if (error instanceof RuntimeLogTailSourceError) return error
    return new RuntimeLogTailSourceError({
        code: 'log_stream_failed',
        message: error instanceof Error ? error.message : String(error),
        reason: 'source_stream_failed',
        retryable: true,
        details: {
            dependency: defaultDependency(sourceName),
            retryable: true,
        },
    })
}

function buildAuditEntry(
    call: RuntimeDomainCall,
    input: {
        readonly decision: UnixAuditEntry['decision']
        readonly status: number | null
        readonly errorCode: string | null
        readonly reason: string | null
    }
): UnixAuditEntry {
    const workload = call.workload
    return {
        workloadId: workload.workloadId,
        serviceId: workload.serviceId,
        deploymentId: workload.deploymentId,
        projectId: workload.projectId,
        environment: workload.environment,
        nodeId: workload.node,
        action: 'logs.tail',
        procedure: '/v1/logs/tail',
        method: 'GET',
        pathname: '/v1/logs/tail',
        scope: 'logs.read',
        decision: input.decision,
        status: input.status,
        errorCode: input.errorCode,
        targetHash: unixAuditTargetHash('GET', '/v1/logs/tail'),
        requestId: call.requestId,
        occurredAt: Date.now(),
    }
}

function recordTailAudit(
    audit: RuntimeLogTailAuditSink | undefined,
    call: RuntimeDomainCall,
    input: {
        readonly decision: UnixAuditEntry['decision']
        readonly status: number | null
        readonly errorCode: string | null
        readonly reason: string | null
    }
): Effect.Effect<void> {
    if (audit === undefined) return Effect.void
    try {
        return audit.record(buildAuditEntry(call, input)).pipe(Effect.ignore)
    } catch {
        return Effect.void
    }
}

function resolveSource(
    options: RuntimeLogTailServiceOptions,
    env: Readonly<Record<string, string | undefined>>
): Effect.Effect<RuntimeLogTailSource, RuntimeLogTailError> {
    if (options.source !== undefined) return Effect.succeed(options.source)
    const rawMode = parseRuntimeLogTailSourceMode(env.RUNTIME_LOG_TAIL_SOURCE)
    const mode = resolveRuntimeLogTailSourceMode(env.RUNTIME_LOG_TAIL_SOURCE)
    if (mode === 'docker') {
        return Effect.gen(function* () {
            const engine = yield* Effect.serviceOption(DockerEngine)
            if (Option.isNone(engine)) {
                return yield* Effect.fail(
                    new RuntimeLogTailError({
                        kind: 'source_unavailable',
                        message:
                            'Docker engine is unavailable for the log tail source',
                        reason: 'log_source_unavailable',
                        retryable: false,
                        details: {
                            dependency: 'docker-engine',
                            manualPath: RUNTIME_LOG_TAIL_DOCKER_MANUAL_PATH,
                            retryable: false,
                            cause: 'docker_unavailable',
                        },
                    })
                )
            }
            return createDockerLogTailSource(engine.value)
        })
    }
    if (mode === 'local-file') {
        return Effect.succeed(
            createLocalFileLogTailSource({
                path: env.RUNTIME_LOG_TAIL_LOCAL_FILE,
            })
        )
    }
    if (mode === 'kubernetes') {
        return Effect.fail(
            new RuntimeLogTailError({
                kind: 'source_unavailable',
                message:
                    'Kubernetes log tail source is not configured on this runtime node',
                reason: 'log_source_unavailable',
                retryable: false,
                details: {
                    dependency: 'kubernetes-api',
                    manualPath: RUNTIME_LOG_TAIL_KUBERNETES_MANUAL_PATH,
                    retryable: false,
                    cause: 'source_unavailable',
                },
            })
        )
    }
    if (mode === 'nomad') {
        return Effect.fail(
            new RuntimeLogTailError({
                kind: 'source_unavailable',
                message:
                    'Nomad log tail source is not configured on this runtime node',
                reason: 'log_source_unavailable',
                retryable: false,
                details: {
                    dependency: 'nomad-api',
                    manualPath: RUNTIME_LOG_TAIL_NOMAD_MANUAL_PATH,
                    retryable: false,
                    cause: 'source_unavailable',
                },
            })
        )
    }
    return Effect.fail(
        new RuntimeLogTailError({
            kind: 'source_unavailable',
            message: `Unsupported log tail source '${rawMode}'`,
            reason: 'log_source_unavailable',
            retryable: false,
            details: {
                dependency: 'RUNTIME_LOG_TAIL_SOURCE',
                manualPath:
                    'Operator -> Runtime node -> set RUNTIME_LOG_TAIL_SOURCE to docker, kubernetes, nomad or local-file',
                retryable: false,
                cause: 'unsupported_source',
            },
        })
    )
}

function endEvent(
    cursor: string | null,
    reason: RuntimeLogTailEndReason
): RuntimeLogTailEndEvent {
    return {
        type: 'end',
        cursor,
        reason,
        at: new Date().toISOString(),
    }
}

function createTailEventStream(input: {
    readonly stream: AsyncIterable<RuntimeLogTailRawFrame>
    readonly query: RuntimeLogTailQuery
    readonly selectors: readonly string[]
    readonly deploymentId: string
    readonly sourceName: string
    readonly afterCursor: RuntimeLogTailCursor | undefined
    readonly afterRaw: string | undefined
    readonly capacity: number
    readonly sourceFollow: boolean
    readonly forcedUntilPast: boolean
    readonly audit: RuntimeLogTailAuditSink | undefined
    readonly call: RuntimeDomainCall
}): AsyncIterable<RuntimeLogTailEvent> {
    return {
        [Symbol.asyncIterator]: (): AsyncIterator<RuntimeLogTailEvent> => {
            const sourceIterator = input.stream[Symbol.asyncIterator]()
            const ring = new RuntimeLogTailRing<RuntimeLogTailEvent>(
                input.capacity
            )
            let started = false
            let cancelled = false
            let finished = false
            let terminalBuilt = false
            let terminalEvents: RuntimeLogTailEvent[] = []
            let stopPump = false
            let sourceReturned = false
            let terminal:
                | { readonly kind: 'done' }
                | { readonly kind: 'until' }
                | { readonly kind: 'backpressure' }
                | { readonly kind: 'source_error'; readonly error: unknown }
                | undefined
            let pendingResolve:
                | ((result: IteratorResult<RuntimeLogTailEvent>) => void)
                | undefined
            let abortResolve:
                | ((value: IteratorResult<RuntimeLogTailRawFrame>) => void)
                | undefined
            const abortPromise = new Promise<
                IteratorResult<RuntimeLogTailRawFrame>
            >((resolve) => {
                abortResolve = resolve
            })
            const shouldStop = (): boolean => cancelled || stopPump
            const isFinished = (): boolean => finished
            const closeSource = (): void => {
                if (sourceReturned) return
                sourceReturned = true
                try {
                    const result = sourceIterator.return?.()
                    if (result !== undefined) {
                        void Promise.resolve(result).catch(() => undefined)
                    }
                } catch {
                    // best-effort cancellation; the consumer is already gone
                }
            }
            const sequences = new Map<string, number>()
            let lastCursor: string | null = input.afterRaw ?? null
            const sinceMs = input.query.since?.getTime()
            const untilMs = input.query.until?.getTime()
            const textFilter =
                input.query.text === undefined
                    ? ''
                    : input.query.text.trim().toLowerCase()
            const allowedStream = input.query.stream
            const allowedLevel = input.query.level
            const mode = input.query.mode

            const buildTerminalEvents = (): RuntimeLogTailEvent[] => {
                const current = terminal
                if (current === undefined) return []
                terminal = undefined
                if (current.kind === 'source_error') {
                    const sourceError = toSourceStreamError(
                        current.error,
                        input.sourceName
                    )
                    const event: RuntimeLogTailErrorEvent = {
                        type: 'error',
                        code:
                            sourceError.code === 'log_source_unavailable'
                                ? 'log_source_unavailable'
                                : 'log_stream_failed',
                        message: sourceError.message,
                        reason: sourceError.reason,
                        retryable: sourceError.retryable,
                        ...(sourceError.details === undefined
                            ? {}
                            : { details: sourceError.details }),
                    }
                    return [event, endEvent(lastCursor, 'source_closed')]
                }
                if (current.kind === 'backpressure') {
                    const event: RuntimeLogTailErrorEvent = {
                        type: 'error',
                        code: 'backpressure',
                        message: `Log tail buffer overflowed after ${String(ring.capacity)} events`,
                        reason: 'buffer_overflow',
                        retryable: true,
                        details: {
                            capacity: ring.capacity,
                            dropped: ring.dropped,
                        },
                    }
                    return [event, endEvent(lastCursor, 'backpressure')]
                }
                if (current.kind === 'until') {
                    return [endEvent(lastCursor, 'until_reached')]
                }
                const reason: RuntimeLogTailEndReason = input.sourceFollow
                    ? 'source_closed'
                    : input.forcedUntilPast
                      ? 'until_reached'
                      : 'completed'
                return [endEvent(lastCursor, reason)]
            }

            const shiftEvent = (): RuntimeLogTailEvent | undefined => {
                if (ring.length > 0) {
                    const event = ring.shift()
                    if (event?.type === 'line') {
                        lastCursor = event.line.cursor
                    }
                    return event
                }
                if (terminal !== undefined) {
                    terminalEvents = buildTerminalEvents()
                    terminalBuilt = true
                }
                const next = terminalEvents.shift()
                if (next !== undefined) return next
                if (terminalBuilt) finished = true
                return undefined
            }

            const flushPending = (): void => {
                if (pendingResolve === undefined) return
                const event = shiftEvent()
                if (event !== undefined) {
                    const resolve = pendingResolve
                    pendingResolve = undefined
                    resolve({ done: false, value: event })
                    return
                }
                if (finished) {
                    const resolve = pendingResolve
                    pendingResolve = undefined
                    resolve({ done: true, value: undefined })
                }
            }

            const runPump = async (): Promise<void> => {
                try {
                    for (;;) {
                        if (shouldStop()) break
                        const step = await Promise.race([
                            sourceIterator.next(),
                            abortPromise,
                        ])
                        if (shouldStop()) break
                        if (step.done === true) {
                            terminal = { kind: 'done' }
                            break
                        }
                        const raw = step.value
                        const sequence = sequences.get(raw.containerId) ?? 0
                        sequences.set(raw.containerId, sequence + 1)
                        const parsed = parseRuntimeLogTailLine({
                            frame: raw,
                            readAt: new Date(),
                            selectors: input.selectors,
                        })
                        if (parsed === null) continue
                        if (untilMs !== undefined && parsed.atMs > untilMs) {
                            terminal = { kind: 'until' }
                            stopPump = true
                            break
                        }
                        const cursor: RuntimeLogTailCursor = {
                            at: parsed.at,
                            atMs: parsed.atMs,
                            containerId: raw.containerId,
                            sequence,
                            deploymentId: input.deploymentId,
                        }
                        const include =
                            (sinceMs === undefined || parsed.atMs >= sinceMs) &&
                            (untilMs === undefined || parsed.atMs <= untilMs) &&
                            (allowedStream === undefined ||
                                raw.stream === allowedStream) &&
                            (allowedLevel === undefined ||
                                parsed.level === allowedLevel) &&
                            (textFilter === '' ||
                                matchesRuntimeLogTailText(
                                    parsed,
                                    textFilter
                                )) &&
                            (input.afterCursor === undefined ||
                                compareRuntimeLogTailCursors(
                                    cursor,
                                    input.afterCursor
                                ) > 0)
                        if (include) {
                            const encodedCursor = encodeRuntimeLogTailCursor({
                                at: parsed.at,
                                containerId: raw.containerId,
                                sequence,
                                deploymentId: input.deploymentId,
                            })
                            const line = renderRuntimeLogTailLine({
                                parsed,
                                mode,
                                id: `${raw.containerId}:${parsed.at}:${String(sequence)}`,
                                cursor: encodedCursor,
                                containerId: raw.containerId,
                                containerName: raw.containerName,
                                source: raw.source,
                                stream: raw.stream,
                            })
                            const pushed = ring.push({ type: 'line', line })
                            if (pushed.overflowed) {
                                terminal = { kind: 'backpressure' }
                                stopPump = true
                                flushPending()
                                break
                            }
                            flushPending()
                        }
                        if (untilMs !== undefined && parsed.atMs >= untilMs) {
                            terminal = { kind: 'until' }
                            stopPump = true
                            break
                        }
                    }
                    if (!cancelled && !stopPump && terminal === undefined) {
                        terminal = { kind: 'done' }
                    }
                } catch (error) {
                    if (!cancelled) {
                        terminal = { kind: 'source_error', error }
                    }
                } finally {
                    if (
                        stopPump ||
                        terminal?.kind === 'source_error' ||
                        terminal?.kind === 'backpressure' ||
                        terminal?.kind === 'until'
                    ) {
                        closeSource()
                    }
                    if (!cancelled) {
                        if (
                            terminal?.kind === 'source_error' ||
                            terminal?.kind === 'backpressure'
                        ) {
                            const errorCode =
                                terminal.kind === 'backpressure'
                                    ? 'backpressure'
                                    : toSourceStreamError(
                                          terminal.error,
                                          input.sourceName
                                      ).code
                            await Effect.runPromise(
                                recordTailAudit(input.audit, input.call, {
                                    decision: 'error',
                                    status: null,
                                    errorCode,
                                    reason:
                                        terminal.kind === 'backpressure'
                                            ? 'buffer_overflow'
                                            : toSourceStreamError(
                                                  terminal.error,
                                                  input.sourceName
                                              ).reason,
                                })
                            )
                        }
                        flushPending()
                    }
                }
            }

            let pump: Promise<void> | undefined
            const startPump = (): void => {
                if (started) return
                started = true
                pump = runPump()
            }
            const cleanup = (): void => {
                if (cancelled) return
                cancelled = true
                abortResolve?.({ done: true, value: undefined })
                closeSource()
                const resolve = pendingResolve
                pendingResolve = undefined
                resolve?.({ done: true, value: undefined })
            }

            return {
                next: () => {
                    if (cancelled || finished) {
                        return Promise.resolve({
                            done: true as const,
                            value: undefined,
                        })
                    }
                    startPump()
                    const event = shiftEvent()
                    if (event !== undefined) {
                        return Promise.resolve({
                            done: false as const,
                            value: event,
                        })
                    }
                    if (isFinished()) {
                        return Promise.resolve({
                            done: true as const,
                            value: undefined,
                        })
                    }
                    return new Promise<IteratorResult<RuntimeLogTailEvent>>(
                        (resolve) => {
                            pendingResolve = resolve
                            flushPending()
                        }
                    )
                },
                return: async () => {
                    cleanup()
                    await pump?.catch(() => undefined)
                    return { done: true as const, value: undefined }
                },
                throw: async (error?: unknown) => {
                    cleanup()
                    await pump?.catch(() => undefined)
                    throw error
                },
            }
        },
    }
}

export class RuntimeLogTailServiceImpl implements RuntimeLogTailServiceShape {
    private readonly options: RuntimeLogTailServiceOptions

    constructor(options: RuntimeLogTailServiceOptions = {}) {
        this.options = options
    }

    tail(
        call: RuntimeDomainCall,
        queryInput: RuntimeLogTailQueryInput
    ): ReturnType<RuntimeLogTailServiceShape['tail']> {
        const options = this.options
        const env = options.env ?? process.env
        return Effect.gen(function* () {
            const auditOption = yield* Effect.serviceOption(RuntimeAuditService)
            const audit =
                options.audit ??
                (Option.isSome(auditOption) ? auditOption.value : undefined)
            const refuse = (
                error: RuntimeLogTailError,
                status: number,
                errorCode: string
            ) =>
                Effect.gen(function* () {
                    yield* recordTailAudit(audit, call, {
                        decision:
                            error.kind === 'invalid_argument' ||
                            error.kind === 'cursor_invalid'
                                ? 'denied'
                                : 'error',
                        status,
                        errorCode,
                        reason: error.reason,
                    })
                    return yield* Effect.fail(error)
                })
            const parsed = runtimeLogTailQuerySchema.safeParse(queryInput)
            if (!parsed.success) {
                return yield* refuse(
                    new RuntimeLogTailError({
                        kind: 'invalid_argument',
                        message: 'Invalid log tail query',
                        reason: 'invalid_query',
                        retryable: false,
                    }),
                    400,
                    'INVALID_ARGUMENT'
                )
            }
            const query = parsed.data
            const selectors = parseTailSelectors(query.fields)
            if (selectors === null) {
                return yield* refuse(
                    new RuntimeLogTailError({
                        kind: 'invalid_argument',
                        message: 'Invalid log tail field selectors',
                        reason: 'invalid_fields',
                        retryable: false,
                    }),
                    400,
                    'INVALID_ARGUMENT'
                )
            }
            if (
                query.since !== undefined &&
                query.until !== undefined &&
                query.since.getTime() > query.until.getTime()
            ) {
                return yield* refuse(
                    new RuntimeLogTailError({
                        kind: 'invalid_argument',
                        message: 'Log tail since must not be after until',
                        reason: 'invalid_time_range',
                        retryable: false,
                    }),
                    400,
                    'INVALID_ARGUMENT'
                )
            }
            let afterCursor: RuntimeLogTailCursor | undefined
            if (query.after !== undefined) {
                const decoded = decodeRuntimeLogTailCursor(query.after)
                if (decoded === null) {
                    return yield* refuse(
                        new RuntimeLogTailError({
                            kind: 'cursor_invalid',
                            message: 'Malformed log tail cursor',
                            reason: 'invalid_cursor',
                            retryable: false,
                        }),
                        400,
                        'INVALID_ARGUMENT'
                    )
                }
                if (decoded.deploymentId !== call.workload.deploymentId) {
                    return yield* refuse(
                        new RuntimeLogTailError({
                            kind: 'cursor_invalid',
                            message: 'Malformed log tail cursor',
                            reason: 'invalid_cursor',
                            retryable: false,
                            details: { cause: 'deployment_mismatch' },
                        }),
                        400,
                        'INVALID_ARGUMENT'
                    )
                }
                afterCursor = decoded
            }
            const source = yield* resolveSource(options, env).pipe(
                Effect.catch((error) => refuse(error, 503, 'UNAVAILABLE'))
            )
            const nowMs = Date.now()
            const untilPast =
                query.until !== undefined && query.until.getTime() <= nowMs
            const sourceFollow = query.follow && !untilPast
            const forcedUntilPast = query.follow && untilPast
            const sinceCandidates = [
                query.since?.getTime(),
                afterCursor?.atMs,
            ].filter((value): value is number => typeof value === 'number')
            const since =
                sinceCandidates.length === 0
                    ? undefined
                    : new Date(Math.max(...sinceCandidates))
            const request: RuntimeLogTailSourceRequest = {
                deploymentId: call.workload.deploymentId,
                tail: query.tail,
                follow: sourceFollow,
                ...(since === undefined ? {} : { since }),
                ...(query.until === undefined ? {} : { until: query.until }),
            }
            const opened = yield* source.open(request).pipe(
                Effect.match({
                    onSuccess: (stream) =>
                        ({ ok: true as const, stream }) as const,
                    onFailure: (error) =>
                        ({ ok: false as const, error }) as const,
                })
            )
            if (!opened.ok) {
                const mapped = mapSourceOpenError(opened.error, source.name)
                return yield* refuse(mapped, 503, 'UNAVAILABLE')
            }
            const capacity = Math.min(
                RUNTIME_LOG_TAIL_MAX_BUFFER,
                Math.max(
                    1,
                    query.maxBuffer ??
                        Math.max(RUNTIME_LOG_TAIL_DEFAULT_BUFFER, query.tail)
                )
            )
            return createTailEventStream({
                stream: opened.stream,
                query,
                selectors,
                deploymentId: call.workload.deploymentId,
                sourceName: source.name,
                afterCursor,
                afterRaw: query.after,
                capacity,
                sourceFollow,
                forcedUntilPast,
                audit,
                call,
            })
        })
    }
}

export class RuntimeLogTailService extends Context.Service<
    RuntimeLogTailService,
    RuntimeLogTailServiceShape
>()('node-agent/RuntimeLogTailService') {
    static readonly live = RuntimeLogTailServiceImpl
}
