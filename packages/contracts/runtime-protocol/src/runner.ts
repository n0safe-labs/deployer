import { spawnSync } from 'node:child_process'
import {
    existsSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
} from 'node:fs'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
    RUNTIME_PROTOCOL_VERSION,
    VECTOR_CATEGORIES,
    type RuntimeFeature,
    type VectorCategory,
} from './constants'
import { FakeAgent, FakeAgentUnavailableError } from './fake-agent'
import { matchesHeaders, matchesJsonSubset, matchesSseFrames } from './match'
import { parseSse } from './sse'
import {
    validateVector,
    type VectorDocument,
    type VectorRequest,
} from './vector-schema'

export const DEFAULT_VECTORS_DIR = fileURLToPath(
    new URL('../../../../protocol/vectors', import.meta.url)
)

export type ConformanceReasonCode =
    | 'invalid-arguments'
    | 'invalid-filter'
    | 'vectors-dir-unavailable'
    | 'invalid-vector-schema'
    | 'duplicate-vector-name'
    | 'no-vectors'
    | 'fake-agent-unavailable'
    | 'socket-unavailable'
    | 'socket-refused-prepare-failed'
    | 'server-start-failed'
    | 'server-start-timeout'
    | 'requires-fake-agent'
    | 'assertion-failed'
    | 'unexpected-transport-error'
    | 'client-timeout'

export type ConformanceReason = {
    readonly code: string
    readonly message: string
    readonly details?: Record<string, unknown>
}

export type VectorResultStatus = 'pass' | 'fail' | 'skip' | 'unavailable'

export type VectorResult = {
    readonly name: string
    readonly file: string
    readonly category: VectorCategory
    readonly status: VectorResultStatus
    readonly reason?: ConformanceReason
}

export type ConformanceSummary = {
    readonly total: number
    readonly pass: number
    readonly fail: number
    readonly skip: number
    readonly unavailable: number
}

export type ConformanceTargetReport =
    | { readonly kind: 'fake-agent'; readonly socketPath: string }
    | { readonly kind: 'socket'; readonly socketPath: string }

export type ConformanceReport = {
    readonly status: 'passed' | 'failed' | 'incomplete' | 'error'
    readonly exitCode: 0 | 1 | 2
    readonly target: ConformanceTargetReport | null
    readonly summary: ConformanceSummary
    readonly results: readonly VectorResult[]
    readonly error?: ConformanceReason
}

export type LoadedVector = {
    readonly file: string
    readonly vector: VectorDocument
}

export type LoadVectorsIssue = {
    readonly code: 'invalid-vector-schema'
    readonly file: string
    readonly path: string
    readonly message: string
}

export type LoadVectorsResult =
    | { readonly ok: true; readonly vectors: readonly LoadedVector[] }
    | {
          readonly ok: false
          readonly reason: ConformanceReason
          readonly issues?: readonly LoadVectorsIssue[]
      }

/** Load and strict-validate every `*.json` vector file in lexicographic order. */
export function loadVectors(vectorsDir: string): LoadVectorsResult {
    let entries: string[]
    try {
        entries = readdirSync(vectorsDir)
            .filter((entry) => entry.endsWith('.json'))
            .sort()
    } catch (error) {
        return {
            ok: false,
            reason: {
                code: 'vectors-dir-unavailable',
                message: `Cannot read vectors directory ${vectorsDir}: ${error instanceof Error ? error.message : String(error)}`,
            },
        }
    }

    const issues: LoadVectorsIssue[] = []
    const vectors: LoadedVector[] = []
    const seenNames = new Set<string>()

    for (const file of entries) {
        let parsed: unknown
        try {
            parsed = JSON.parse(
                readFileSync(join(vectorsDir, file), 'utf8')
            ) as unknown
        } catch (error) {
            issues.push({
                code: 'invalid-vector-schema',
                file,
                path: '(root)',
                message: `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
            })
            continue
        }
        const validation = validateVector(parsed)
        if (!validation.ok) {
            for (const issue of validation.issues) {
                issues.push({
                    code: 'invalid-vector-schema',
                    file,
                    path: issue.path,
                    message: issue.message,
                })
            }
            continue
        }
        if (seenNames.has(validation.vector.name)) {
            issues.push({
                code: 'invalid-vector-schema',
                file,
                path: 'name',
                message: `Duplicate vector name ${JSON.stringify(validation.vector.name)}`,
            })
            continue
        }
        seenNames.add(validation.vector.name)
        vectors.push({ file, vector: validation.vector })
    }

    if (issues.length > 0) {
        return {
            ok: false,
            reason: {
                code: 'invalid-vector-schema',
                message: `Vector validation failed with ${String(issues.length)} issue(s)`,
                details: { issues },
            },
            issues,
        }
    }
    return { ok: true, vectors }
}

type RawResponse = {
    readonly kind: 'response'
    readonly status: number
    readonly headers: IncomingHttpHeaders
    readonly body: Buffer
}

type TransportError = {
    readonly kind: 'error'
    readonly code: string
    readonly message: string
}

type RequestOutcome = RawResponse | TransportError

function buildBody(body: VectorRequest['body']): Buffer | undefined {
    if (body === undefined || body === null) return undefined
    if (typeof body === 'string') return Buffer.from(body, 'utf8')
    const { char, bytes } = body.repeat
    const width = Buffer.byteLength(char, 'utf8')
    if (width === 0 || bytes % width !== 0) {
        throw new Error('Invalid repeat body validated before execution')
    }
    if (width === 1) {
        return Buffer.alloc(bytes, char)
    }
    return Buffer.from(char.repeat(bytes / width), 'utf8')
}

function performRequest(
    socketPath: string,
    request: VectorRequest,
    halfClose: boolean,
    body: Buffer | undefined
): Promise<RequestOutcome> {
    return new Promise<RequestOutcome>((resolve) => {
        let settled = false
        let responseEnded = false
        let currentResponse: RawResponse | undefined
        let timedOut = false
        const timeout: {
            handle: ReturnType<typeof setTimeout> | undefined
        } = { handle: undefined }

        const finish = (outcome: RequestOutcome): void => {
            if (settled) return
            settled = true
            if (timeout.handle !== undefined) clearTimeout(timeout.handle)
            resolve(outcome)
        }

        const headers: Record<string, string> = { ...request.headers }
        if (
            body !== undefined &&
            headers['content-length'] === undefined &&
            headers['transfer-encoding'] === undefined
        ) {
            headers['content-length'] = String(body.byteLength)
        }

        let outgoing
        try {
            outgoing = httpRequest(
                {
                    socketPath,
                    path: request.path,
                    method: request.method,
                    headers,
                    agent: false,
                },
                (incoming) => {
                    const chunks: Buffer[] = []
                    incoming.on('data', (chunk: Buffer) => {
                        chunks.push(chunk)
                    })
                    incoming.on('end', () => {
                        responseEnded = true
                        currentResponse = {
                            kind: 'response',
                            status: incoming.statusCode ?? 0,
                            headers: incoming.headers,
                            body: Buffer.concat(chunks),
                        }
                        finish(currentResponse)
                    })
                    incoming.on('error', (error: Error) => {
                        if (responseEnded && currentResponse !== undefined) {
                            finish(currentResponse)
                            return
                        }
                        finish({
                            kind: 'error',
                            code:
                                (error as NodeJS.ErrnoException).code ??
                                'ECONNRESET',
                            message: error.message,
                        })
                    })
                    incoming.on('aborted', () => {
                        if (!responseEnded) {
                            finish({
                                kind: 'error',
                                code: 'ECONNRESET',
                                message: 'Response aborted before completion',
                            })
                        }
                    })
                }
            )
        } catch (error) {
            finish({
                kind: 'error',
                code: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN',
                message: error instanceof Error ? error.message : String(error),
            })
            return
        }

        timeout.handle = setTimeout(() => {
            timedOut = true
            outgoing.destroy()
            finish({
                kind: 'error',
                code: 'DEADLINE_EXCEEDED',
                message: 'Conformance runner client timeout exceeded',
            })
        }, 30_000)
        timeout.handle.unref()

        outgoing.on('error', (error: NodeJS.ErrnoException) => {
            if (responseEnded && currentResponse !== undefined) return
            if (timedOut) {
                finish({
                    kind: 'error',
                    code: 'DEADLINE_EXCEEDED',
                    message: 'Conformance runner client timeout exceeded',
                })
                return
            }
            finish({
                kind: 'error',
                code: error.code ?? 'UNKNOWN',
                message: error.message,
            })
        })

        if (halfClose) {
            const endWrite = (): void => {
                outgoing.socket?.end()
            }
            if (body !== undefined) outgoing.end(body, endWrite)
            else outgoing.end(endWrite)
        } else if (body !== undefined) {
            outgoing.end(body)
        } else {
            outgoing.end()
        }
    })
}

type SocketPreparation = {
    readonly socketPath: string
    readonly cleanup: () => void
}

function prepareSocket(
    request: VectorRequest,
    target: {
        readonly kind: 'fake-agent' | 'socket'
        readonly socketPath?: string
    }
):
    | { readonly ok: true; readonly prepared: SocketPreparation }
    | { readonly ok: false; readonly reason: ConformanceReason } {
    const mode = request.socket ?? 'live'
    if (mode === 'live' || mode === 'half-close') {
        if (target.socketPath === undefined || target.socketPath === '') {
            return {
                ok: false,
                reason: {
                    code: 'socket-unavailable',
                    message: 'No target socket is configured',
                },
            }
        }
        return {
            ok: true,
            prepared: {
                socketPath: target.socketPath,
                cleanup: () => undefined,
            },
        }
    }
    let directory: string
    try {
        directory = mkdtempSync(join(tmpdir(), 'deployer-conformance-'))
    } catch (error) {
        return {
            ok: false,
            reason: {
                code: 'socket-unavailable',
                message: `Cannot create temp directory: ${error instanceof Error ? error.message : String(error)}`,
            },
        }
    }
    const cleanup = (): void => {
        rmSync(directory, { recursive: true, force: true })
    }
    const socketPath = join(directory, 'target.sock')
    if (mode === 'missing') {
        rmSync(socketPath, { force: true })
        return { ok: true, prepared: { socketPath, cleanup } }
    }
    // mode === 'refused': spawn a short-lived child that binds the Unix socket
    // and exits without unlinking it, leaving a stale socket that answers
    // ECONNREFUSED deterministically on macOS and Linux.
    try {
        const script = `require('node:net').createServer().listen(${JSON.stringify(socketPath)},()=>process.exit(0))`
        const result = spawnSync(process.execPath, ['-e', script], {
            encoding: 'utf8',
            timeout: 5_000,
        })
        if (result.error !== undefined || !existsSync(socketPath)) {
            cleanup()
            return {
                ok: false,
                reason: {
                    code: 'socket-refused-prepare-failed',
                    message: `Cannot prepare stale Unix socket at ${socketPath}: ${result.error?.message ?? result.stderr}`,
                },
            }
        }
    } catch (error) {
        cleanup()
        return {
            ok: false,
            reason: {
                code: 'socket-refused-prepare-failed',
                message: `Cannot prepare stale Unix socket: ${error instanceof Error ? error.message : String(error)}`,
            },
        }
    }
    return { ok: true, prepared: { socketPath, cleanup } }
}

function transportErrorMatches(expected: string, actual: string): boolean {
    if (expected === actual) return true
    if (expected === 'EPIPE' && actual === 'ECONNRESET') return true
    return false
}

function evaluate(
    vector: VectorDocument,
    outcome: RequestOutcome
): ConformanceReason | undefined {
    const expectation = vector.expect
    if (outcome.kind === 'error') {
        if (expectation.status !== undefined && expectation.status !== 0) {
            return {
                code: 'assertion-failed',
                message: `Expected HTTP status ${String(expectation.status)}, got transport error ${outcome.code}`,
            }
        }
        if (expectation.errorCode === undefined) {
            if (expectation.status === 0) return undefined
            return {
                code: 'unexpected-transport-error',
                message: `Transport error ${outcome.code}: ${outcome.message}`,
            }
        }
        if (!transportErrorMatches(expectation.errorCode, outcome.code)) {
            return {
                code: 'assertion-failed',
                message: `Expected transport error ${expectation.errorCode}, got ${outcome.code}: ${outcome.message}`,
            }
        }
        return undefined
    }

    if (
        expectation.status !== undefined &&
        outcome.status !== expectation.status
    ) {
        const preview = outcome.body.toString('utf8').slice(0, 200)
        return {
            code: 'assertion-failed',
            message: `Expected status ${String(expectation.status)}, got ${String(outcome.status)} (body: ${preview})`,
        }
    }

    if (expectation.headers !== undefined) {
        const headerCheck = matchesHeaders(expectation.headers, outcome.headers)
        if (!headerCheck.ok) {
            return {
                code: 'assertion-failed',
                message: `Header ${headerCheck.header}: expected ${JSON.stringify(headerCheck.expected)}, got ${JSON.stringify(headerCheck.actual)}`,
            }
        }
    }

    const bodyText = outcome.body.toString('utf8')
    if (expectation.bodyContains !== undefined) {
        if (!bodyText.includes(expectation.bodyContains)) {
            return {
                code: 'assertion-failed',
                message: `Response body did not contain ${JSON.stringify(expectation.bodyContains)}`,
            }
        }
    }

    let parsedBody: unknown
    let bodyParsed = false
    const parseJsonBody = (): boolean => {
        if (bodyParsed) return true
        try {
            parsedBody = JSON.parse(bodyText) as unknown
            bodyParsed = true
            return true
        } catch {
            return false
        }
    }

    if (expectation.json !== undefined) {
        if (!parseJsonBody()) {
            return {
                code: 'assertion-failed',
                message: 'Response body was not valid JSON',
            }
        }
        if (!matchesJsonSubset(expectation.json, parsedBody)) {
            return {
                code: 'assertion-failed',
                message: `Response JSON did not match expected subset: ${bodyText.slice(0, 300)}`,
            }
        }
    }

    if (expectation.errorCode !== undefined) {
        if (!parseJsonBody()) {
            return {
                code: 'assertion-failed',
                message: `Expected errorCode ${expectation.errorCode}, response body was not JSON`,
            }
        }
        const actualCode =
            typeof parsedBody === 'object' && parsedBody !== null
                ? (parsedBody as { code?: unknown }).code
                : undefined
        if (actualCode !== expectation.errorCode) {
            return {
                code: 'assertion-failed',
                message: `Expected errorCode ${expectation.errorCode}, got ${JSON.stringify(actualCode)}`,
            }
        }
    }

    if (expectation.sse !== undefined) {
        const parsed = parseSse(bodyText)
        const frameCheck = matchesSseFrames(
            expectation.sse.frames,
            parsed.frames
        )
        if (!frameCheck.ok) {
            return {
                code: 'assertion-failed',
                message: frameCheck.message,
            }
        }
        const minimum = expectation.sse.minComments ?? 0
        if (parsed.comments < minimum) {
            return {
                code: 'assertion-failed',
                message: `Expected at least ${String(minimum)} SSE comment(s), got ${String(parsed.comments)}`,
            }
        }
    }

    return undefined
}

export type RunConformanceOptions = {
    readonly vectorsDir: string
    readonly target:
        | { readonly kind: 'fake-agent' }
        | { readonly kind: 'socket'; readonly socketPath: string }
    readonly filter?: VectorCategory
    readonly onResult?: (result: VectorResult) => void
    readonly fakeAgentOptions?: {
        readonly features?: readonly RuntimeFeature[]
        readonly bodyLimitBytes?: number
    }
}

function summarize(results: readonly VectorResult[]): ConformanceSummary {
    let pass = 0
    let fail = 0
    let skip = 0
    let unavailable = 0
    for (const result of results) {
        if (result.status === 'pass') pass += 1
        else if (result.status === 'fail') fail += 1
        else if (result.status === 'skip') skip += 1
        else unavailable += 1
    }
    return { total: results.length, pass, fail, skip, unavailable }
}

function errorReport(
    reason: ConformanceReason,
    target: ConformanceTargetReport | null
): ConformanceReport {
    return {
        status: 'error',
        exitCode: 2,
        target,
        summary: { total: 0, pass: 0, fail: 0, skip: 0, unavailable: 0 },
        results: [],
        error: reason,
    }
}

/** Run conformance vectors against the reference fake agent or a live socket. */
export async function runConformance(
    options: RunConformanceOptions
): Promise<ConformanceReport> {
    if (
        options.filter !== undefined &&
        !VECTOR_CATEGORIES.includes(options.filter)
    ) {
        return errorReport(
            {
                code: 'invalid-filter',
                message: `Unknown vector category ${options.filter}; expected one of ${VECTOR_CATEGORIES.join(', ')}`,
            },
            null
        )
    }
    const loaded = loadVectors(options.vectorsDir)
    if (!loaded.ok) {
        return errorReport(loaded.reason, null)
    }
    const filtered =
        options.filter === undefined
            ? loaded.vectors
            : loaded.vectors.filter(
                  (entry) => entry.vector.category === options.filter
              )
    if (filtered.length === 0) {
        return errorReport(
            {
                code: 'no-vectors',
                message:
                    options.filter === undefined
                        ? `No vector files found in ${options.vectorsDir}`
                        : `No vectors match category ${options.filter}`,
            },
            null
        )
    }

    let fakeAgent: FakeAgent | undefined
    let socketPath: string | undefined
    let targetReport: ConformanceTargetReport
    if (options.target.kind === 'fake-agent') {
        try {
            fakeAgent = await FakeAgent.start(options.fakeAgentOptions)
        } catch (error) {
            if (error instanceof FakeAgentUnavailableError) {
                return errorReport(
                    {
                        code: 'fake-agent-unavailable',
                        message: error.message,
                        details: {
                            reason: error.reason,
                            ...(error.errno === undefined
                                ? {}
                                : { errno: error.errno }),
                        },
                    },
                    null
                )
            }
            return errorReport(
                {
                    code: 'fake-agent-unavailable',
                    message:
                        error instanceof Error ? error.message : String(error),
                },
                null
            )
        }
        socketPath = fakeAgent.socketPath
        targetReport = { kind: 'fake-agent', socketPath }
    } else {
        socketPath = options.target.socketPath
        targetReport = { kind: 'socket', socketPath }
    }

    const results: VectorResult[] = []
    try {
        for (const entry of filtered) {
            const vector = entry.vector
            const requires = vector.requires ?? 'live-socket'
            let result: VectorResult
            if (
                requires === 'fake-agent' &&
                options.target.kind !== 'fake-agent'
            ) {
                result = {
                    name: vector.name,
                    file: entry.file,
                    category: vector.category,
                    status: 'skip',
                    reason: {
                        code: 'requires-fake-agent',
                        message:
                            'This vector requires the reference fake agent conformance fixtures',
                    },
                }
            } else {
                const prepared = prepareSocket(vector.request, {
                    kind: options.target.kind,
                    socketPath,
                })
                if (!prepared.ok) {
                    result = {
                        name: vector.name,
                        file: entry.file,
                        category: vector.category,
                        status: 'unavailable',
                        reason: prepared.reason,
                    }
                } else {
                    try {
                        const body = buildBody(vector.request.body)
                        const outcome = await performRequest(
                            prepared.prepared.socketPath,
                            vector.request,
                            (vector.request.socket ?? 'live') === 'half-close',
                            body
                        )
                        const socketMode = vector.request.socket ?? 'live'
                        const connectLikeErrors = new Set([
                            'ENOENT',
                            'ECONNREFUSED',
                            'EACCES',
                            'ENOTSOCK',
                        ])
                        if (
                            outcome.kind === 'error' &&
                            socketMode === 'live' &&
                            requires !== 'none' &&
                            connectLikeErrors.has(outcome.code)
                        ) {
                            result = {
                                name: vector.name,
                                file: entry.file,
                                category: vector.category,
                                status: 'unavailable',
                                reason: {
                                    code: 'socket-unavailable',
                                    message: `Runtime socket ${prepared.prepared.socketPath} is unavailable (${outcome.code}: ${outcome.message})`,
                                    details: {
                                        errno: outcome.code,
                                        socketPath:
                                            prepared.prepared.socketPath,
                                    },
                                },
                            }
                        } else {
                            const failure = evaluate(vector, outcome)
                            result =
                                failure === undefined
                                    ? {
                                          name: vector.name,
                                          file: entry.file,
                                          category: vector.category,
                                          status: 'pass',
                                      }
                                    : {
                                          name: vector.name,
                                          file: entry.file,
                                          category: vector.category,
                                          status: 'fail',
                                          reason: failure,
                                      }
                        }
                    } finally {
                        prepared.prepared.cleanup()
                    }
                }
            }
            results.push(result)
            options.onResult?.(result)
        }
    } finally {
        if (fakeAgent !== undefined) await fakeAgent.close()
    }

    const summary = summarize(results)
    const exitCode: 0 | 1 | 2 =
        summary.fail > 0
            ? 1
            : summary.skip > 0 || summary.unavailable > 0
              ? 2
              : 0
    const status =
        exitCode === 0 ? 'passed' : exitCode === 1 ? 'failed' : 'incomplete'
    return {
        status,
        exitCode,
        target: targetReport,
        summary,
        results,
    }
}

export { RUNTIME_PROTOCOL_VERSION }
