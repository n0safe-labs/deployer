import { Context, Effect } from 'effect'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import {
    RUNTIME_LOG_EMIT_MAX_BYTES,
    RUNTIME_LOG_EMIT_MAX_LINES,
    RUNTIME_LOG_FIELDS_MAX_BYTES,
    RUNTIME_LOG_MESSAGE_MAX_BYTES,
    decodeRuntimeLogHistoryCursor,
    encodeRuntimeLogHistoryCursor,
    runtimeLogEmitInputSchema,
    runtimeLogEmitResultSchema,
    runtimeLogHistoryLineSchema,
    runtimeLogHistoryPageSchema,
    type RuntimeLogLine,
    type RuntimeLogStreamQuery,
} from '@deployer/runtime-app-contracts'

import {
    DockerEngineError,
    type DockerEngine,
} from '../../../network/doors/docker-engine/docker-engine'
import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeLogEmitInput as GatewayLogEmitInput,
    type RuntimeLogEmitResult as GatewayLogEmitResult,
    type RuntimeLogHistoryPage,
    type RuntimeLogHistoryQuery,
} from './runtime-domain-gateway.service'
import { RuntimeLogCursorInvalid } from './runtime-log-cursor'
import { RuntimeService } from './runtime.service'

import type { z } from 'zod/v4'

export const RUNTIME_LOG_EMIT_LEVELS = [
    'debug',
    'info',
    'warn',
    'error',
] as const
export const RUNTIME_LOG_STREAMS = ['stdout', 'stderr'] as const

const TRACE_ID_PATTERN = /^[0-9a-f]{32}$/
const SPAN_ID_PATTERN = /^[0-9a-f]{16}$/
const TRACEPARENT_PATTERN = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/

export class RuntimeLogsPayloadTooLargeError extends Error {
    readonly code = 'PAYLOAD_TOO_LARGE' as const
    readonly reason = 'payload_too_large' as const

    constructor(message = 'Log payload is too large') {
        super(message)
        this.name = 'RuntimeLogsPayloadTooLargeError'
    }
}

export class RuntimeLogsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeLogsInvalidArgumentError'
    }
}

export type RuntimeLogEmitInput = z.input<typeof runtimeLogEmitInputSchema>
export type RuntimeLogEmitResult = GatewayLogEmitResult
export type RuntimeLogHistoryLine = RuntimeLogHistoryLineSchema
type RuntimeLogHistoryLineSchema = z.infer<typeof runtimeLogHistoryLineSchema>
export type RuntimeLogHistoryPageType = RuntimeLogHistoryPage
export type RuntimeLogHistoryQueryInput = Omit<
    RuntimeLogHistoryQuery,
    'limit'
> & { readonly limit?: number }
export type RuntimeLogHistoryStreamQueryInput = {
    readonly after?: string
    readonly tail?: number
    readonly level?: 'debug' | 'info' | 'warn' | 'error'
    readonly stream?: 'stdout' | 'stderr'
    readonly text?: string
    readonly fields?: string
}

type PlainRecord = Record<string, unknown>

function isPlainRecord(value: unknown): value is PlainRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function jsonBytes(value: unknown): number {
    const serialized: unknown = JSON.stringify(value)
    if (typeof serialized !== 'string') {
        throw new RuntimeLogsInvalidArgumentError(
            'invalid_fields',
            'Log payload must be JSON serializable'
        )
    }
    return Buffer.byteLength(serialized, 'utf8')
}

function parseFieldsFilter(raw: string | undefined): PlainRecord | undefined {
    if (raw === undefined) return undefined
    const trimmed = raw.trim()
    if (trimmed === '') {
        throw new RuntimeLogsInvalidArgumentError(
            'invalid_fields',
            'Log history fields filter must be a JSON object'
        )
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed) as unknown
    } catch {
        throw new RuntimeLogsInvalidArgumentError(
            'invalid_fields',
            'Log history fields filter must be a JSON object'
        )
    }
    if (!isPlainRecord(parsed)) {
        throw new RuntimeLogsInvalidArgumentError(
            'invalid_fields',
            'Log history fields filter must be a JSON object'
        )
    }
    return parsed
}

function validateEmitInput(input: unknown): GatewayLogEmitInput {
    if (!isPlainRecord(input)) {
        throw new RuntimeLogsInvalidArgumentError(
            'invalid_lines',
            'Log emit payload must be an object'
        )
    }
    const rawLines = input.lines
    if (!Array.isArray(rawLines) || rawLines.length === 0) {
        throw new RuntimeLogsInvalidArgumentError(
            'invalid_lines',
            'Log emit requires between 1 and 1000 lines'
        )
    }
    if (rawLines.length > RUNTIME_LOG_EMIT_MAX_LINES) {
        throw new RuntimeLogsPayloadTooLargeError(
            `A log emit batch accepts at most ${String(RUNTIME_LOG_EMIT_MAX_LINES)} lines`
        )
    }
    let totalBytes: number
    try {
        totalBytes = jsonBytes(input)
    } catch (error) {
        if (error instanceof RuntimeLogsInvalidArgumentError) throw error
        throw new RuntimeLogsInvalidArgumentError(
            'invalid_payload',
            'Log emit payload must be JSON serializable'
        )
    }
    if (totalBytes > RUNTIME_LOG_EMIT_MAX_BYTES) {
        throw new RuntimeLogsPayloadTooLargeError(
            `Serialized log emit payload exceeds ${String(RUNTIME_LOG_EMIT_MAX_BYTES)} bytes`
        )
    }

    const traceparent = input.traceparent
    if (traceparent !== undefined) {
        if (
            typeof traceparent !== 'string' ||
            !TRACEPARENT_PATTERN.test(traceparent)
        ) {
            throw new RuntimeLogsInvalidArgumentError(
                'invalid_traceparent',
                'Log emit traceparent is malformed'
            )
        }
    }

    const lines = rawLines.map(
        (rawLine, index): GatewayLogEmitInput['lines'][number] => {
            if (!isPlainRecord(rawLine)) {
                throw new RuntimeLogsInvalidArgumentError(
                    'invalid_line',
                    `Log line ${String(index)} must be an object`
                )
            }
            const level = rawLine.level
            if (
                typeof level !== 'string' ||
                !(RUNTIME_LOG_EMIT_LEVELS as readonly string[]).includes(level)
            ) {
                throw new RuntimeLogsInvalidArgumentError(
                    'invalid_level',
                    `Log line ${String(index)} has an invalid level`
                )
            }
            const rawStream = rawLine.stream
            const stream = rawStream === undefined ? 'stdout' : rawStream
            if (
                typeof stream !== 'string' ||
                !(RUNTIME_LOG_STREAMS as readonly string[]).includes(stream)
            ) {
                throw new RuntimeLogsInvalidArgumentError(
                    'invalid_stream',
                    `Log line ${String(index)} has an invalid stream`
                )
            }
            const message = rawLine.message
            if (typeof message !== 'string' || message.length === 0) {
                throw new RuntimeLogsInvalidArgumentError(
                    'invalid_message',
                    `Log line ${String(index)} requires a non-empty message`
                )
            }
            if (
                Buffer.byteLength(message, 'utf8') >
                RUNTIME_LOG_MESSAGE_MAX_BYTES
            ) {
                throw new RuntimeLogsPayloadTooLargeError(
                    `Log message exceeds ${String(RUNTIME_LOG_MESSAGE_MAX_BYTES)} UTF-8 bytes`
                )
            }
            let fields: PlainRecord | undefined
            if (rawLine.fields !== undefined) {
                if (!isPlainRecord(rawLine.fields)) {
                    throw new RuntimeLogsInvalidArgumentError(
                        'invalid_fields',
                        `Log line ${String(index)} fields must be an object`
                    )
                }
                let fieldsBytes: number
                try {
                    fieldsBytes = jsonBytes(rawLine.fields)
                } catch {
                    throw new RuntimeLogsInvalidArgumentError(
                        'invalid_fields',
                        `Log line ${String(index)} fields must be JSON serializable`
                    )
                }
                if (fieldsBytes > RUNTIME_LOG_FIELDS_MAX_BYTES) {
                    throw new RuntimeLogsPayloadTooLargeError(
                        `Log line fields exceed ${String(RUNTIME_LOG_FIELDS_MAX_BYTES)} UTF-8 bytes`
                    )
                }
                fields = rawLine.fields
            }
            const traceId = rawLine.traceId
            if (
                traceId !== undefined &&
                (typeof traceId !== 'string' || !TRACE_ID_PATTERN.test(traceId))
            ) {
                throw new RuntimeLogsInvalidArgumentError(
                    'invalid_trace_id',
                    `Log line ${String(index)} has an invalid traceId`
                )
            }
            const spanId = rawLine.spanId
            if (
                spanId !== undefined &&
                (typeof spanId !== 'string' || !SPAN_ID_PATTERN.test(spanId))
            ) {
                throw new RuntimeLogsInvalidArgumentError(
                    'invalid_span_id',
                    `Log line ${String(index)} has an invalid spanId`
                )
            }
            const at = rawLine.at
            if (
                at !== undefined &&
                (typeof at !== 'string' || Number.isNaN(Date.parse(at)))
            ) {
                throw new RuntimeLogsInvalidArgumentError(
                    'invalid_timestamp',
                    `Log line ${String(index)} has an invalid timestamp`
                )
            }
            return {
                level: level as GatewayLogEmitInput['lines'][number]['level'],
                stream: stream as GatewayLogEmitInput['lines'][number]['stream'],
                message,
                ...(fields === undefined ? {} : { fields }),
                ...(typeof traceId === 'string' ? { traceId } : {}),
                ...(typeof spanId === 'string' ? { spanId } : {}),
                ...(typeof at === 'string' ? { at } : {}),
            }
        }
    )

    return {
        lines,
        ...(typeof traceparent === 'string' ? { traceparent } : {}),
    }
}

export function toHistoryLineFromLive(input: {
    readonly line: RuntimeLogLine
    readonly workload: WorkloadPrincipal
    readonly receivedAt?: string
}): RuntimeLogHistoryLine {
    const { line, workload } = input
    return {
        id: line.id,
        at: line.at,
        receivedAt: input.receivedAt ?? new Date().toISOString(),
        level: line.level,
        stream: line.stream,
        message: line.text,
        fields: {},
        traceparent: null,
        traceId: null,
        spanId: null,
        containerId: line.containerId,
        containerName: line.containerName,
        source: 'live',
        serviceId: workload.serviceId,
        deploymentId: workload.deploymentId,
        environment: workload.environment,
    }
}

function parseHistoryPage(
    page: unknown
): Effect.Effect<RuntimeLogHistoryPage, RuntimeDomainUnavailableError> {
    const parsed = runtimeLogHistoryPageSchema.safeParse(page)
    if (!parsed.success) {
        return Effect.fail(
            new RuntimeDomainUnavailableError('runtime', 'invalid_response')
        )
    }
    return Effect.succeed(parsed.data)
}

export type RuntimeLogsServiceShape = {
    readonly emit: (
        call: RuntimeDomainCall,
        input: RuntimeLogEmitInput
    ) => Effect.Effect<
        RuntimeLogEmitResult,
        | RuntimeLogsInvalidArgumentError
        | RuntimeLogsPayloadTooLargeError
        | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly history: (
        call: RuntimeDomainCall,
        query: RuntimeLogHistoryQueryInput
    ) => Effect.Effect<
        RuntimeLogHistoryPage,
        RuntimeLogsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly historyStream: (
        call: RuntimeDomainCall,
        query: RuntimeLogHistoryStreamQueryInput
    ) => Effect.Effect<
        AsyncIterable<RuntimeLogHistoryLine>,
        | RuntimeLogsInvalidArgumentError
        | RuntimeDomainError
        | DockerEngineError
        | RuntimeLogCursorInvalid,
        RuntimeDomainGateway | DockerEngine | RuntimeService | NodeState
    >
}

export class RuntimeLogsServiceImpl implements RuntimeLogsServiceShape {
    emit(
        call: RuntimeDomainCall,
        input: RuntimeLogEmitInput
    ): ReturnType<RuntimeLogsServiceShape['emit']> {
        return Effect.gen(function* () {
            const normalized = yield* Effect.try({
                try: () => validateEmitInput(input),
                catch: (error) =>
                    error instanceof RuntimeLogsInvalidArgumentError ||
                    error instanceof RuntimeLogsPayloadTooLargeError
                        ? error
                        : new RuntimeLogsInvalidArgumentError(
                              'invalid_payload',
                              'Log emit payload is invalid'
                          ),
            })
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.emitLogs(call, normalized)
            const parsed = runtimeLogEmitResultSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }

    history(
        call: RuntimeDomainCall,
        query: RuntimeLogHistoryQueryInput
    ): ReturnType<RuntimeLogsServiceShape['history']> {
        return Effect.gen(function* () {
            const fields = yield* Effect.try({
                try: () => parseFieldsFilter(query.fields),
                catch: (error) =>
                    error instanceof RuntimeLogsInvalidArgumentError
                        ? error
                        : new RuntimeLogsInvalidArgumentError(
                              'invalid_fields',
                              'Log history fields filter is invalid'
                          ),
            })
            if (query.cursor !== undefined) {
                const decoded = decodeRuntimeLogHistoryCursor(query.cursor)
                if (decoded === null) {
                    return yield* Effect.fail(
                        new RuntimeLogsInvalidArgumentError(
                            'invalid_cursor',
                            'Malformed log history cursor'
                        )
                    )
                }
            }
            const gateway = yield* RuntimeDomainGateway
            const normalized: RuntimeLogHistoryQuery = {
                limit: query.limit ?? 100,
                ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
                ...(query.since === undefined ? {} : { since: query.since }),
                ...(query.until === undefined ? {} : { until: query.until }),
                ...(query.level === undefined ? {} : { level: query.level }),
                ...(query.stream === undefined ? {} : { stream: query.stream }),
                ...(query.text === undefined ? {} : { text: query.text }),
                ...(query.fields === undefined || fields === undefined
                    ? {}
                    : { fields: query.fields }),
            }
            const result = yield* gateway.getLogsHistory(call, normalized)
            return yield* parseHistoryPage(result)
        })
    }

    historyStream(
        call: RuntimeDomainCall,
        query: RuntimeLogHistoryStreamQueryInput
    ): ReturnType<RuntimeLogsServiceShape['historyStream']> {
        return Effect.gen(function* () {
            const fields = yield* Effect.try({
                try: () => parseFieldsFilter(query.fields),
                catch: (error) =>
                    error instanceof RuntimeLogsInvalidArgumentError
                        ? error
                        : new RuntimeLogsInvalidArgumentError(
                              'invalid_fields',
                              'Log history fields filter is invalid'
                          ),
            })
            const after = query.after
            if (
                after !== undefined &&
                decodeRuntimeLogHistoryCursor(after) === null
            ) {
                return yield* Effect.fail(
                    new RuntimeLogsInvalidArgumentError(
                        'invalid_cursor',
                        'Malformed log history cursor'
                    )
                )
            }
            const tail = query.tail ?? 100
            if (!Number.isInteger(tail) || tail < 0 || tail > 500) {
                return yield* Effect.fail(
                    new RuntimeLogsInvalidArgumentError(
                        'invalid_tail',
                        'Log history tail must be between 0 and 500'
                    )
                )
            }

            const gateway = yield* RuntimeDomainGateway
            const runtime = yield* RuntimeService

            const replay: RuntimeLogHistoryLine[] = []
            if (tail > 0) {
                let remaining = tail
                let currentCursor = after
                const filters = {
                    ...(query.level === undefined
                        ? {}
                        : { level: query.level }),
                    ...(query.stream === undefined
                        ? {}
                        : { stream: query.stream }),
                    ...(query.text === undefined ? {} : { text: query.text }),
                    ...(query.fields === undefined || fields === undefined
                        ? {}
                        : { fields: query.fields }),
                }
                for (;;) {
                    const limit = Math.min(remaining, 500)
                    const page = yield* parseHistoryPage(
                        yield* gateway.getLogsHistory(call, {
                            ...filters,
                            limit,
                            ...(currentCursor === undefined
                                ? {}
                                : { cursor: currentCursor }),
                        })
                    )
                    if (page.lines.length === 0) break
                    let yielded = 0
                    for (const line of page.lines) {
                        if (remaining <= 0) break
                        replay.push(line)
                        remaining -= 1
                        yielded += 1
                    }
                    if (remaining <= 0 || !page.truncated || yielded === 0) {
                        break
                    }
                    const lastLine = page.lines[page.lines.length - 1]
                    if (lastLine === undefined) break
                    currentCursor = encodeRuntimeLogHistoryCursor({
                        at: lastLine.at,
                        id: lastLine.id,
                    })
                }
            }

            let liveIterator: AsyncIterator<RuntimeLogLine> | undefined
            const liveAllowed =
                fields === undefined || Object.keys(fields).length === 0
            if (liveAllowed) {
                const streamQuery: RuntimeLogStreamQuery = {
                    ...(query.level !== undefined && query.level !== 'debug'
                        ? { level: query.level }
                        : {}),
                    ...(query.stream === undefined
                        ? {}
                        : { stream: query.stream }),
                    tail: 0,
                    follow: true,
                }
                const liveEffect = runtime
                    .stream(call.workload.deploymentId, streamQuery)
                    .pipe(
                        Effect.catchIf(
                            (error): error is DockerEngineError =>
                                error instanceof DockerEngineError &&
                                (error.status === 404 || error.status === 0),
                            () => Effect.succeed(undefined)
                        )
                    )
                const live = yield* liveEffect
                if (live !== undefined) {
                    liveIterator = live[Symbol.asyncIterator]()
                }
            }

            const history = [...replay]
            const workload = call.workload
            const levelFilter = query.level
            const streamFilter = query.stream
            const textFilter = query.text?.trim().toLowerCase() ?? ''
            const hasTextFilter = textFilter !== ''

            return (async function* (): AsyncGenerator<RuntimeLogHistoryLine> {
                let lastAtMs = Number.NEGATIVE_INFINITY
                let lastKey: string | undefined
                try {
                    for (const line of history) {
                        lastAtMs = Math.max(lastAtMs, Date.parse(line.at))
                        lastKey = `${line.at}|${line.id}`
                        yield line
                    }
                    if (liveIterator === undefined) return
                    for (;;) {
                        const step = await liveIterator.next()
                        if (step.done === true) return
                        const liveLine = step.value
                        if (
                            levelFilter !== undefined &&
                            liveLine.level !== levelFilter
                        ) {
                            continue
                        }
                        if (
                            streamFilter !== undefined &&
                            liveLine.stream !== streamFilter
                        ) {
                            continue
                        }
                        if (
                            hasTextFilter &&
                            !liveLine.text.toLowerCase().includes(textFilter)
                        ) {
                            continue
                        }
                        const atMs = Date.parse(liveLine.at)
                        const key = `${liveLine.at}|${liveLine.id}`
                        if (
                            atMs < lastAtMs ||
                            (lastAtMs === atMs && key === lastKey)
                        ) {
                            continue
                        }
                        lastAtMs = atMs
                        lastKey = key
                        yield toHistoryLineFromLive({
                            line: liveLine,
                            workload,
                        })
                    }
                } finally {
                    await liveIterator?.return?.()
                }
            })()
        })
    }
}

export class RuntimeLogsService extends Context.Service<
    RuntimeLogsService,
    RuntimeLogsServiceShape
>()('node-agent/RuntimeLogsService') {
    static readonly live = RuntimeLogsServiceImpl
}
