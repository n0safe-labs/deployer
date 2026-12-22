import { open as openFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'

import { Effect } from 'effect'

import type { RuntimeLogTailSource as RuntimeLogTailSourceName } from '@deployer/runtime-app-contracts'

import type { RuntimeLogTailRawFrame } from './runtime-log-tail.rules'
import type {
    ContainerLogSummary,
    DockerEngineShape,
} from '../../../network/doors/docker-engine/docker-engine'
import type { LogFrame } from '../../../network/doors/log-frames/log-frames'

export const RUNTIME_LOG_TAIL_DEPLOYMENT_LABEL = 'deployer.deployment_id'
export const RUNTIME_LOG_TAIL_SOURCE_MODES = [
    'docker',
    'kubernetes',
    'nomad',
    'local-file',
] as const
export type RuntimeLogTailSourceMode =
    (typeof RUNTIME_LOG_TAIL_SOURCE_MODES)[number]

export const RUNTIME_LOG_TAIL_DOCKER_MANUAL_PATH =
    'Operator -> Runtime node -> verify the Docker engine socket (NODE_AGENT_DOCKER_SOCKET)'
export const RUNTIME_LOG_TAIL_KUBERNETES_MANUAL_PATH =
    'Operator -> Runtime node -> configure Kubernetes API access (RUNTIME_LOG_TAIL_SOURCE=kubernetes)'
export const RUNTIME_LOG_TAIL_NOMAD_MANUAL_PATH =
    'Operator -> Runtime node -> configure Nomad API access (RUNTIME_LOG_TAIL_SOURCE=nomad)'
export const RUNTIME_LOG_TAIL_LOCAL_FILE_MANUAL_PATH =
    'Operator -> Runtime node -> set RUNTIME_LOG_TAIL_LOCAL_FILE to a readable log file path'

export class RuntimeLogTailSourceError extends Error {
    readonly code: 'log_source_unavailable' | 'log_stream_failed'
    readonly reason: string
    readonly retryable: boolean
    readonly details?: Record<string, unknown>

    constructor(input: {
        readonly code: 'log_source_unavailable' | 'log_stream_failed'
        readonly message: string
        readonly reason?: string
        readonly retryable?: boolean
        readonly details?: Record<string, unknown>
    }) {
        super(input.message)
        this.name = 'RuntimeLogTailSourceError'
        this.code = input.code
        this.reason =
            input.reason ??
            (input.code === 'log_source_unavailable'
                ? 'source_unavailable'
                : 'source_stream_failed')
        this.retryable = input.retryable ?? input.code === 'log_stream_failed'
        this.details = input.details
    }
}

export function runtimeLogTailSourceUnavailable(input: {
    readonly message: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason?: string
    readonly details?: Record<string, unknown>
}): RuntimeLogTailSourceError {
    return new RuntimeLogTailSourceError({
        code: 'log_source_unavailable',
        message: input.message,
        reason: input.reason ?? 'source_unavailable',
        retryable: false,
        details: {
            ...(input.details ?? {}),
            dependency: input.dependency,
            manualPath: input.manualPath,
            retryable: false,
        },
    })
}

export type RuntimeLogTailSourceRequest = {
    readonly deploymentId: string
    readonly tail: number
    readonly follow: boolean
    readonly since?: Date
    readonly until?: Date
}

export interface RuntimeLogTailSource {
    readonly name: RuntimeLogTailSourceName
    readonly open: (
        request: RuntimeLogTailSourceRequest
    ) => Effect.Effect<
        AsyncIterable<RuntimeLogTailRawFrame>,
        RuntimeLogTailSourceError
    >
}

export function parseRuntimeLogTailSourceMode(raw: string | undefined): string {
    const normalized = raw?.trim().toLowerCase() ?? ''
    return normalized === '' ? 'docker' : normalized
}

export function resolveRuntimeLogTailSourceMode(
    raw: string | undefined
): RuntimeLogTailSourceMode | null {
    const mode = parseRuntimeLogTailSourceMode(raw)
    return (RUNTIME_LOG_TAIL_SOURCE_MODES as readonly string[]).includes(mode)
        ? (mode as RuntimeLogTailSourceMode)
        : null
}

function emptyStream(): AsyncIterable<RuntimeLogTailRawFrame> {
    return {
        [Symbol.asyncIterator]: () => ({
            next: () =>
                Promise.resolve({
                    done: true as const,
                    value: undefined,
                }),
        }),
    }
}

function emptyFrames(): AsyncIterable<LogFrame> {
    return {
        [Symbol.asyncIterator]: () => ({
            next: () =>
                Promise.resolve({
                    done: true as const,
                    value: undefined,
                }),
        }),
    }
}

/**
 * Merge Docker frame iterators from several containers into one bounded raw
 * frame stream. The shared queue is capped so a slow consumer blocks the
 * producers instead of growing memory; cancellation calls `return` on every
 * engine iterator.
 */
function mergeDockerFrames(input: {
    readonly entries: readonly {
        readonly container: ContainerLogSummary
        readonly frames: AsyncIterable<LogFrame>
    }[]
    readonly sourceName: RuntimeLogTailSourceName
}): AsyncIterable<RuntimeLogTailRawFrame> {
    const WINDOW = 256
    return {
        [Symbol.asyncIterator]: (): AsyncIterator<RuntimeLogTailRawFrame> => {
            const queue: RuntimeLogTailRawFrame[] = []
            const waiters = new Set<() => void>()
            const notify = (): void => {
                for (const wake of waiters) wake()
                waiters.clear()
            }
            const waitForChange = (): Promise<void> =>
                new Promise<void>((resolve) => {
                    waiters.add(resolve)
                })
            let aborted = false
            let finished = false
            let active = input.entries.length
            let failure: RuntimeLogTailSourceError | undefined
            let pending:
                | {
                      readonly resolve: (
                          value: IteratorResult<RuntimeLogTailRawFrame>
                      ) => void
                      readonly reject: (error: unknown) => void
                  }
                | undefined
            const isAborted = (): boolean => aborted
            const iterators: AsyncIterator<LogFrame>[] = []

            const settlePending = (): void => {
                if (pending === undefined) return
                if (queue.length > 0) {
                    const value = queue.shift()
                    if (value !== undefined) {
                        const current = pending
                        pending = undefined
                        notify()
                        current.resolve({ done: false, value })
                    }
                    return
                }
                if (failure !== undefined) {
                    const current = pending
                    const error = failure
                    pending = undefined
                    failure = undefined
                    finished = true
                    current.reject(error)
                    return
                }
                if (active === 0) {
                    const current = pending
                    pending = undefined
                    finished = true
                    current.resolve({ done: true, value: undefined })
                }
            }

            for (const entry of input.entries) {
                void (async () => {
                    const iterator = entry.frames[Symbol.asyncIterator]()
                    iterators.push(iterator)
                    try {
                        while (!isAborted()) {
                            while (queue.length >= WINDOW && !isAborted()) {
                                await waitForChange()
                            }
                            if (isAborted()) break
                            const step = await iterator.next()
                            if (step.done === true || isAborted()) break
                            queue.push({
                                containerId: entry.container.id,
                                containerName:
                                    entry.container.names[0] ??
                                    entry.container.id,
                                source: input.sourceName,
                                stream: step.value.stream,
                                line: step.value.line,
                            })
                            settlePending()
                        }
                    } catch (error) {
                        if (!isAborted()) {
                            failure =
                                error instanceof RuntimeLogTailSourceError
                                    ? error
                                    : new RuntimeLogTailSourceError({
                                          code: 'log_stream_failed',
                                          message:
                                              error instanceof Error
                                                  ? error.message
                                                  : String(error),
                                          reason: 'source_stream_failed',
                                          retryable: true,
                                          details: {
                                              dependency: 'docker-engine',
                                              engineStatus: 0,
                                          },
                                      })
                            settlePending()
                        }
                    } finally {
                        active -= 1
                        settlePending()
                    }
                })()
            }

            const cleanup = (): void => {
                if (aborted) return
                aborted = true
                finished = true
                notify()
                const current = pending
                pending = undefined
                current?.resolve({ done: true, value: undefined })
                for (const iterator of iterators) {
                    try {
                        const result = iterator.return?.()
                        if (result !== undefined) {
                            void Promise.resolve(result).catch(() => undefined)
                        }
                    } catch {
                        // best-effort cancellation; consumer already stopped
                    }
                }
            }

            return {
                next: () => {
                    if (finished || aborted) {
                        return Promise.resolve({
                            done: true as const,
                            value: undefined,
                        })
                    }
                    if (queue.length > 0) {
                        const value = queue.shift()
                        notify()
                        if (value !== undefined) {
                            return Promise.resolve({
                                done: false as const,
                                value,
                            })
                        }
                    }
                    if (failure !== undefined) {
                        const error = failure
                        failure = undefined
                        finished = true
                        return Promise.reject(error)
                    }
                    if (active === 0) {
                        finished = true
                        return Promise.resolve({
                            done: true as const,
                            value: undefined,
                        })
                    }
                    return new Promise<IteratorResult<RuntimeLogTailRawFrame>>(
                        (resolve, reject) => {
                            pending = { resolve, reject }
                            settlePending()
                        }
                    )
                },
                return: () => {
                    cleanup()
                    return Promise.resolve({
                        done: true as const,
                        value: undefined,
                    })
                },
                throw: (error?: unknown) => {
                    cleanup()
                    return Promise.reject(
                        error instanceof Error
                            ? error
                            : new Error(
                                  typeof error === 'string'
                                      ? error
                                      : 'log tail iterator aborted'
                              )
                    )
                },
            }
        },
    }
}

export function createDockerLogTailSource(
    engine: DockerEngineShape
): RuntimeLogTailSource {
    return {
        name: 'docker',
        open(request: RuntimeLogTailSourceRequest) {
            return Effect.gen(function* () {
                const containers = yield* engine.listContainers().pipe(
                    Effect.mapError((error) =>
                        runtimeLogTailSourceUnavailable({
                            message: `Could not list containers for deployment '${request.deploymentId}': ${error.message}`,
                            dependency: 'docker-engine',
                            manualPath: RUNTIME_LOG_TAIL_DOCKER_MANUAL_PATH,
                            reason: 'docker_unavailable',
                            details: { engineStatus: error.status },
                        })
                    )
                )
                const selected = containers.filter(
                    (container) =>
                        container.labels[RUNTIME_LOG_TAIL_DEPLOYMENT_LABEL] ===
                        request.deploymentId
                )
                if (selected.length === 0) return emptyStream()
                const since =
                    request.since === undefined
                        ? undefined
                        : String(Math.floor(request.since.getTime() / 1000))
                const streams = yield* Effect.forEach(
                    selected,
                    (container) =>
                        engine
                            .containerLogs(container.id, {
                                tail: request.tail,
                                follow: request.follow,
                                timestamps: true,
                                ...(since === undefined ? {} : { since }),
                            })
                            .pipe(
                                Effect.mapError((error) =>
                                    runtimeLogTailSourceUnavailable({
                                        message: `Could not open logs for container '${container.id}': ${error.message}`,
                                        dependency: 'docker-engine',
                                        manualPath:
                                            RUNTIME_LOG_TAIL_DOCKER_MANUAL_PATH,
                                        reason:
                                            error.status === 404
                                                ? 'container_missing'
                                                : 'log_stream_unavailable',
                                        details: {
                                            engineStatus: error.status,
                                            containerId: container.id,
                                        },
                                    })
                                )
                            ),
                    { concurrency: 'unbounded' }
                )
                return mergeDockerFrames({
                    entries: selected.map((container, index) => ({
                        container,
                        frames: streams[index] ?? emptyFrames(),
                    })),
                    sourceName: 'docker',
                })
            })
        },
    }
}

const FILE_POLL_INTERVAL_MS = 100
const FILE_TAIL_MAX_BYTES = 4 * 1024 * 1024
const FILE_TAIL_LINE_HINT_BYTES = 4096

async function readRange(
    handle: Awaited<ReturnType<typeof openFile>>,
    start: number,
    length: number
): Promise<Buffer> {
    const buffer = Buffer.alloc(length)
    let readTotal = 0
    while (readTotal < length) {
        const result = await handle.read(
            buffer,
            readTotal,
            length - readTotal,
            start + readTotal
        )
        if (result.bytesRead <= 0) break
        readTotal += result.bytesRead
    }
    return buffer.subarray(0, readTotal)
}

export function createLocalFileLogTailSource(options: {
    readonly path?: string
    readonly envVarName?: string
}): RuntimeLogTailSource {
    const envVarName = options.envVarName ?? 'RUNTIME_LOG_TAIL_LOCAL_FILE'
    const path = options.path?.trim() ?? ''
    const unavailable = (message?: string) =>
        runtimeLogTailSourceUnavailable({
            message:
                message ??
                `${envVarName} is not configured for the local-file log tail source`,
            dependency: envVarName,
            manualPath: RUNTIME_LOG_TAIL_LOCAL_FILE_MANUAL_PATH,
            reason: 'local_file_unavailable',
        })
    return {
        name: 'local-file',
        open(request: RuntimeLogTailSourceRequest) {
            if (path === '') return Effect.fail(unavailable())
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const info = await stat(path)
                    if (!info.isFile()) {
                        throw new Error('configured path is not a file')
                    }
                    return createFileStream({
                        path,
                        request,
                    })
                },
                catch: (error) =>
                    unavailable(
                        `Could not open local log file for the log tail source: ${
                            error instanceof Error
                                ? error.message
                                : String(error)
                        }`
                    ),
            })
        },
    }
}

function createFileStream(input: {
    readonly path: string
    readonly request: RuntimeLogTailSourceRequest
}): AsyncIterable<RuntimeLogTailRawFrame> {
    const containerId = `local-file:${basename(input.path)}`
    const containerName = basename(input.path)
    const frame = (line: string): RuntimeLogTailRawFrame => ({
        containerId,
        containerName,
        source: 'local-file',
        stream: 'stdout',
        line,
    })
    return {
        [Symbol.asyncIterator]: (): AsyncIterator<RuntimeLogTailRawFrame> => {
            let cancelled = false
            let finished = false
            let initialized = false
            let handle: Awaited<ReturnType<typeof openFile>> | undefined
            let offset = 0
            let pendingText = ''
            let pollTimer: ReturnType<typeof setTimeout> | undefined
            let wakePoll: (() => void) | undefined
            const isCancelled = (): boolean => cancelled
            const isFinished = (): boolean => finished
            const queue: string[] = []

            const closeHandle = (): void => {
                const current = handle
                handle = undefined
                if (current !== undefined) {
                    void current.close().catch(() => undefined)
                }
            }
            const cleanup = (): void => {
                if (cancelled) return
                cancelled = true
                if (pollTimer !== undefined) {
                    clearTimeout(pollTimer)
                    pollTimer = undefined
                }
                const wake = wakePoll
                wakePoll = undefined
                wake?.()
                closeHandle()
            }
            const sleep = (ms: number): Promise<void> =>
                new Promise<void>((resolve) => {
                    if (cancelled) {
                        resolve()
                        return
                    }
                    wakePoll = () => {
                        wakePoll = undefined
                        resolve()
                    }
                    pollTimer = setTimeout(() => {
                        pollTimer = undefined
                        const wake = wakePoll
                        wakePoll = undefined
                        wake?.()
                    }, ms)
                })

            const initialize = async (): Promise<void> => {
                const opened = await openFile(input.path, 'r')
                if (cancelled) {
                    await opened.close()
                    return
                }
                handle = opened
                const info = await opened.stat()
                offset = info.size
                if (input.request.tail <= 0 || info.size <= 0) return
                const maxBytes = Math.min(
                    FILE_TAIL_MAX_BYTES,
                    Math.max(
                        64 * 1024,
                        input.request.tail * FILE_TAIL_LINE_HINT_BYTES
                    )
                )
                const start = Math.max(0, info.size - maxBytes)
                const length = info.size - start
                const raw = (await readRange(opened, start, length))
                    .toString('utf8')
                    .split(/\r?\n/)
                if (start > 0 && raw.length > 0) raw.shift()
                const lines =
                    raw.length > 0 && raw[raw.length - 1] === ''
                        ? raw.slice(0, -1)
                        : raw
                for (const line of lines.slice(-input.request.tail)) {
                    if (line.trim() !== '') queue.push(line)
                }
            }

            const readAppended = async (): Promise<void> => {
                if (handle === undefined) return
                let current: { readonly size: number }
                try {
                    current = await stat(input.path)
                } catch {
                    finished = true
                    return
                }
                if (cancelled) return
                if (current.size < offset) {
                    offset = 0
                    pendingText = ''
                }
                if (current.size > offset) {
                    const appended = (
                        await readRange(handle, offset, current.size - offset)
                    ).toString('utf8')
                    offset = current.size
                    const pieces = (pendingText + appended).split(/\r?\n/)
                    pendingText = pieces.pop() ?? ''
                    for (const line of pieces) {
                        if (line.trim() !== '') queue.push(line)
                    }
                }
            }

            return {
                next: async (): Promise<
                    IteratorResult<RuntimeLogTailRawFrame>
                > => {
                    if (cancelled || finished) {
                        return { done: true, value: undefined }
                    }
                    try {
                        if (!initialized) {
                            initialized = true
                            await initialize()
                        }
                        for (;;) {
                            if (isCancelled()) {
                                return { done: true, value: undefined }
                            }
                            const line = queue.shift()
                            if (line !== undefined) {
                                return { done: false, value: frame(line) }
                            }
                            if (!input.request.follow) {
                                finished = true
                                closeHandle()
                                return { done: true, value: undefined }
                            }
                            await sleep(FILE_POLL_INTERVAL_MS)
                            if (isCancelled()) {
                                return { done: true, value: undefined }
                            }
                            await readAppended()
                            if (isFinished()) {
                                closeHandle()
                                return { done: true, value: undefined }
                            }
                        }
                    } catch (error) {
                        if (isCancelled()) {
                            return { done: true, value: undefined }
                        }
                        cleanup()
                        throw new RuntimeLogTailSourceError({
                            code: 'log_stream_failed',
                            message: `Could not read local log file: ${
                                error instanceof Error
                                    ? error.message
                                    : String(error)
                            }`,
                            reason: 'local_file_read_failed',
                            retryable: true,
                            details: {
                                dependency: 'RUNTIME_LOG_TAIL_LOCAL_FILE',
                                retryable: true,
                            },
                        })
                    }
                },
                return: () => {
                    cleanup()
                    return Promise.resolve({
                        done: true as const,
                        value: undefined,
                    })
                },
                throw: (error?: unknown) => {
                    cleanup()
                    return Promise.reject(
                        error instanceof Error
                            ? error
                            : new Error(
                                  typeof error === 'string'
                                      ? error
                                      : 'log tail iterator aborted'
                              )
                    )
                },
            }
        },
    }
}
