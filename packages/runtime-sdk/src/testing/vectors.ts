import { linkSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { SseParser } from '../transport/sse'
import { unixSocketFetch } from '../transport/unix-fetch'

import type { FakeRuntimeAgent } from './fake-agent'
import type { SseMessage } from '../transport/sse'

/** Default vectors directory relative to this source file. */
export const DEFAULT_VECTORS_DIRECTORY = fileURLToPath(
    new URL('../../../../protocol/vectors', import.meta.url)
)

export type RuntimeVectorBody =
    | string
    | {
          readonly repeat: {
              readonly char: string
              readonly bytes: number
          }
      }

export type RuntimeVectorRequest = {
    readonly method: string
    readonly path: string
    readonly headers?: Readonly<Record<string, string>>
    readonly body?: RuntimeVectorBody
    /** Optional socket selector in the vector schema (e.g. missing socket). */
    readonly socket?: string
}

export type RuntimeVectorFrame = {
    readonly event: string
    readonly id?: string
    readonly data: unknown
}

export type RuntimeVectorSseExpectation = {
    readonly frames: readonly RuntimeVectorFrame[]
    readonly minComments?: number
}

export type RuntimeVectorExpectation = {
    readonly status?: number
    readonly headers?: Readonly<Record<string, string>>
    readonly json?: unknown
    readonly bodyContains?: string
    readonly errorCode?: string
    readonly sse?: RuntimeVectorSseExpectation
}

export type RuntimeVector = {
    readonly name: string
    readonly category: string
    readonly request: RuntimeVectorRequest
    readonly expect: RuntimeVectorExpectation
    readonly requires?: string | readonly string[]
}

export type VectorsUnavailableReason = 'vectors-unavailable'

export class VectorsUnavailableError extends Error {
    readonly code = 'VECTORS_UNAVAILABLE'
    readonly reason: VectorsUnavailableReason
    readonly directory: string

    constructor(directory: string, message?: string) {
        super(
            message ??
                `Runtime protocol vectors are not available at "${directory}"; generate them before running the vector suite.`
        )
        this.name = 'VectorsUnavailableError'
        this.reason = 'vectors-unavailable'
        this.directory = directory
    }
}

export type VectorsLoadResult =
    | {
          readonly available: true
          readonly directory: string
          readonly files: readonly string[]
          readonly vectors: readonly RuntimeVector[]
      }
    | {
          readonly available: false
          readonly directory: string
          readonly reason: VectorsUnavailableReason
          readonly message: string
      }

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseVector(value: unknown, source: string): RuntimeVector {
    if (!isRecord(value)) {
        throw new TypeError(`Vector ${source}: expected a JSON object.`)
    }
    const name = value.name
    const category = value.category
    const request = value.request
    const expect = value.expect
    if (typeof name !== 'string' || name === '') {
        throw new TypeError(
            `Vector ${source}: "name" must be a non-empty string.`
        )
    }
    if (typeof category !== 'string' || category === '') {
        throw new TypeError(
            `Vector ${source}: "category" must be a non-empty string.`
        )
    }
    if (
        !isRecord(request) ||
        typeof request.method !== 'string' ||
        typeof request.path !== 'string'
    ) {
        throw new TypeError(
            `Vector ${source}: "request" must have string "method" and "path".`
        )
    }
    if (
        !isRecord(expect) ||
        (expect.status !== undefined && typeof expect.status !== 'number')
    ) {
        throw new TypeError(
            `Vector ${source}: "expect" must be an object with numeric "status" when present.`
        )
    }
    return value as unknown as RuntimeVector
}

async function listJsonFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true })
    const files: string[] = []
    for (const entry of entries) {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) {
            files.push(...(await listJsonFiles(path)))
        } else if (entry.isFile() && entry.name.endsWith('.json')) {
            files.push(path)
        }
    }
    return files.sort()
}

/**
 * Load JSON vectors from the repository `protocol/vectors` directory.
 *
 * A missing or empty directory is a typed unavailable result, never a silent
 * pass: callers report a skip with reason `vectors-unavailable`.
 */
export async function loadVectors(
    options: { readonly directory?: string | URL } = {}
): Promise<VectorsLoadResult> {
    const directory =
        options.directory === undefined
            ? DEFAULT_VECTORS_DIRECTORY
            : typeof options.directory === 'string'
              ? options.directory
              : fileURLToPath(options.directory)
    let files: string[]
    try {
        files = await listJsonFiles(directory)
    } catch (error) {
        return {
            available: false,
            directory,
            reason: 'vectors-unavailable',
            message:
                error instanceof Error
                    ? `Runtime protocol vectors are unavailable at "${directory}": ${error.message}`
                    : `Runtime protocol vectors are unavailable at "${directory}".`,
        }
    }
    if (files.length === 0) {
        return {
            available: false,
            directory,
            reason: 'vectors-unavailable',
            message: `Runtime protocol vectors directory "${directory}" contains no JSON vectors.`,
        }
    }
    const vectors: RuntimeVector[] = []
    for (const file of files) {
        const raw = await readFile(file, 'utf8')
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) {
            for (const item of parsed) {
                vectors.push(parseVector(item, file))
            }
        } else {
            vectors.push(parseVector(parsed, file))
        }
    }
    return { available: true, directory, files, vectors }
}

export async function requireVectors(
    options: { readonly directory?: string | URL } = {}
): Promise<readonly RuntimeVector[]> {
    const loaded = await loadVectors(options)
    if (!loaded.available) {
        throw new VectorsUnavailableError(loaded.directory, loaded.message)
    }
    return loaded.vectors
}

export type VectorSkipReason =
    | 'vectors-unavailable'
    | 'unsupported-path'
    | 'unsupported-requires'
    | 'unsupported-socket'
    | 'unsupported-body'
    | 'unsupported-expectation'

export type VectorRunResult =
    | { readonly status: 'pass'; readonly vector: RuntimeVector }
    | {
          readonly status: 'skip'
          readonly vector: RuntimeVector
          readonly reason: VectorSkipReason
          readonly message: string
      }
    | {
          readonly status: 'fail'
          readonly vector: RuntimeVector
          readonly message: string
          readonly expected?: unknown
          readonly actual?: unknown
      }

export type VectorSummary = {
    readonly passed: number
    readonly skipped: number
    readonly failed: number
    readonly results: readonly VectorRunResult[]
}

function expandBody(body: RuntimeVectorBody): string {
    if (typeof body === 'string') return body
    const { char, bytes } = body.repeat
    if (!Number.isInteger(bytes) || bytes < 0) {
        throw new TypeError('repeat.bytes must be a non-negative integer')
    }
    const width = Buffer.byteLength(char, 'utf8')
    if (width === 0 || bytes % width !== 0) {
        throw new TypeError(
            'repeat.bytes must be divisible by the UTF-8 byte length of repeat.char'
        )
    }
    if (width === 1) return Buffer.alloc(bytes, char).toString('utf8')
    return char.repeat(bytes / width)
}

function servedByFakeAgent(request: RuntimeVectorRequest): boolean {
    const pathname = request.path.split('?')[0] ?? request.path
    const method = request.method.toUpperCase()
    if (method === 'POST') {
        return (
            pathname === '/api/v1/flags/evaluate' ||
            pathname === '/api/v1/logs/emit' ||
            pathname === '/api/v1/health/report' ||
            pathname === '/api/v1/storage/presign/get' ||
            pathname === '/api/v1/storage/presign/put' ||
            pathname === '/api/v1/storage/credentials/redeem' ||
            pathname === '/api/v1/storage/volume-backups' ||
            /^\/api\/v1\/storage\/volume-backups\/[^/]+\/(restore|drill)$/u.test(
                pathname
            ) ||
            pathname === '/api/v1/databases/rotate-credentials' ||
            pathname === '/api/v1/databases/branches' ||
            pathname === '/api/v1/databases/credentials/lease' ||
            pathname === '/api/v1/databases/credentials/redeem' ||
            pathname === '/api/v1/databases/credentials/revoke' ||
            pathname === '/api/v1/secrets/read' ||
            pathname === '/api/v1/secrets/rotate' ||
            pathname === '/api/v1/secrets/write' ||
            pathname === '/api/v1/secrets/bind' ||
            pathname === '/api/v1/secrets/revoke' ||
            pathname === '/api/v1/secrets/step-up' ||
            pathname === '/api/v1/secret-bindings/resolve' ||
            pathname === '/api/v1/volume-snapshots' ||
            /^\/api\/v1\/volume-snapshots\/[^/]+\/restore$/u.test(pathname) ||
            pathname === '/api/v1/processes' ||
            pathname === '/api/v1/processes/policy' ||
            pathname === '/api/v1/processes/exec' ||
            pathname === '/api/v1/processes/tasks' ||
            /^\/api\/v1\/processes\/[^/]+\/(stop|restart|start|signal)$/u.test(
                pathname
            ) ||
            pathname === '/api/v1/jobs' ||
            /^\/api\/v1\/jobs\/[^/]+\/await$/u.test(pathname) ||
            pathname === '/api/v1/schedules' ||
            /^\/api\/v1\/schedules\/[^/]+\/(update|pause|resume|run-now)$/u.test(
                pathname
            ) ||
            pathname === '/api/v1/events' ||
            pathname === '/api/v1/auth/peer-assertion' ||
            pathname === '/api/v1/auth/peer/verify' ||
            pathname === '/api/v1/gateway/token' ||
            pathname === '/api/v1/gateway/revoke' ||
            pathname === '/api/v1/network/hostnames' ||
            /^\/api\/v1\/network\/hostnames\/[^/]+\/verify$/u.test(pathname) ||
            pathname === '/api/v1/network/ports' ||
            /^\/api\/v1\/network\/ports\/[^/]+\/(expose|release)$/u.test(
                pathname
            ) ||
            pathname === '/api/v1/webhooks/inbound' ||
            pathname === '/api/v1/webhooks/outbound' ||
            /^\/api\/v1\/webhooks\/inbound\/[^/]+\/rotate-secret$/u.test(
                pathname
            ) ||
            pathname === '/api/v1/cdn/purges' ||
            pathname === '/api/v1/sidecars' ||
            /^\/api\/v1\/sidecars\/[^/]+\/(start|stop)$/u.test(pathname) ||
            pathname === '/api/v1/metrics/emit' ||
            pathname === '/api/v1/metrics/scrape-config' ||
            /^\/api\/v1\/metrics\/collectors\/[^/]+\/run$/u.test(pathname) ||
            pathname === '/api/v1/flags/evaluate-batch'
        )
    }
    if (method === 'DELETE') {
        return (
            /^\/api\/v1\/databases\/branches\/[^/]+$/u.test(pathname) ||
            /^\/api\/v1\/storage\/volume-backups\/[^/]+$/u.test(pathname) ||
            /^\/api\/v1\/volume-snapshots\/[^/]+$/u.test(pathname) ||
            /^\/api\/v1\/jobs\/[^/]+$/u.test(pathname) ||
            /^\/api\/v1\/schedules\/[^/]+$/u.test(pathname) ||
            /^\/api\/v1\/network\/hostnames\/[^/]+$/u.test(pathname) ||
            /^\/api\/v1\/webhooks\/inbound\/[^/]+$/u.test(pathname) ||
            /^\/api\/v1\/webhooks\/outbound\/[^/]+$/u.test(pathname) ||
            /^\/api\/v1\/sidecars\/[^/]+$/u.test(pathname) ||
            pathname === '/api/v1/metrics/scrape-config'
        )
    }
    if (method !== 'GET') return false
    return (
        pathname === '/api/v1/storage/volumes' ||
        pathname === '/api/v1/storage/free-space' ||
        pathname === '/api/v1/storage/volume-backups' ||
        /^\/api\/v1\/storage\/volume-backups\/[^/]+$/u.test(pathname) ||
        pathname === '/api/v1/databases' ||
        pathname === '/api/v1/databases/connection-helper' ||
        pathname === '/api/v1/databases/connection-delivery' ||
        pathname === '/api/v1/databases/credentials' ||
        pathname === '/api/v1/databases/branches' ||
        pathname === '/api/v1/secrets' ||
        pathname === '/api/v1/secret-bindings' ||
        pathname === '/api/v1/volume-snapshots' ||
        pathname === '/api/v1/meta' ||
        pathname === '/api/v1/meta/whoami' ||
        pathname === '/api/v1/meta/deployment' ||
        pathname === '/api/v1/discovery/services' ||
        /^\/api\/v1\/discovery\/services\/[a-z0-9-]+$/u.test(pathname) ||
        /^\/api\/v1\/discovery\/services\/[a-z0-9-]+\/wait$/u.test(pathname) ||
        pathname === '/api/v1/logs' ||
        pathname === '/api/v1/logs/stream' ||
        pathname === '/api/v1/logs/history' ||
        pathname === '/api/v1/logs/history/stream' ||
        pathname === '/api/v1/logs/tail' ||
        pathname === '/api/v1/metrics' ||
        pathname === '/api/v1/metrics/series' ||
        pathname === '/api/v1/metrics/scrape' ||
        pathname === '/api/v1/metrics/stream' ||
        pathname === '/api/v1/metrics/scrape-config' ||
        pathname === '/api/v1/metrics/collectors' ||
        pathname === '/api/v1/usage' ||
        pathname === '/api/v1/health' ||
        pathname === '/api/v1/config' ||
        pathname === '/api/v1/config/watch' ||
        pathname === '/api/v1/config/history' ||
        pathname === '/api/v1/config/watch/poll' ||
        pathname === '/api/v1/flags' ||
        pathname === '/api/v1/flags/watch' ||
        pathname === '/api/v1/flags/history' ||
        pathname === '/api/v1/flags/watch/poll' ||
        pathname === '/api/v1/processes' ||
        pathname === '/api/v1/processes/policy' ||
        /^\/api\/v1\/processes\/[^/]+$/u.test(pathname) ||
        /^\/api\/v1\/processes\/[^/]+\/logs$/u.test(pathname) ||
        /^\/api\/v1\/processes\/tasks\/[^/]+$/u.test(pathname) ||
        pathname === '/api/v1/jobs' ||
        /^\/api\/v1\/jobs\/[^/]+$/u.test(pathname) ||
        pathname === '/api/v1/schedules' ||
        /^\/api\/v1\/schedules\/[^/]+$/u.test(pathname) ||
        /^\/api\/v1\/schedules\/[^/]+\/runs$/u.test(pathname) ||
        /^\/api\/v1\/schedules\/[^/]+\/runs\/[^/]+$/u.test(pathname) ||
        pathname === '/api/v1/events/lifecycle' ||
        pathname === '/api/v1/access-log' ||
        pathname === '/api/v1/access-log/sources' ||
        pathname === '/api/v1/gateway/session' ||
        pathname === '/api/v1/network/urls' ||
        pathname === '/api/v1/network/ports' ||
        pathname === '/api/v1/webhooks/inbound' ||
        pathname === '/api/v1/webhooks/inbound/deliveries' ||
        pathname === '/api/v1/webhooks/outbound' ||
        pathname === '/api/v1/webhooks/outbound/deliveries' ||
        pathname === '/api/v1/cdn/purges' ||
        /^\/api\/v1\/cdn\/purges\/[^/]+$/u.test(pathname) ||
        pathname === '/api/v1/sidecars' ||
        /^\/api\/v1\/sidecars\/[^/]+$/u.test(pathname) ||
        /^\/api\/v1\/sidecars\/[^/]+\/logs$/u.test(pathname)
    )
}

function headerValue(headers: Headers, name: string): string | undefined {
    return headers.get(name) ?? undefined
}

/** Recursive JSON subset match: objects allow extra keys; arrays are exact. */
function matchesJsonSubset(expected: unknown, actual: unknown): boolean {
    if (Array.isArray(expected)) {
        return (
            Array.isArray(actual) &&
            expected.length === actual.length &&
            expected.every((item, index) =>
                matchesJsonSubset(item, actual[index])
            )
        )
    }
    if (isRecord(expected)) {
        if (!isRecord(actual)) return false
        return Object.entries(expected).every(
            ([key, value]) =>
                Object.prototype.hasOwnProperty.call(actual, key) &&
                matchesJsonSubset(value, actual[key])
        )
    }
    return Object.is(expected, actual)
}

function headerMatches(expected: string, actual: string): boolean {
    return expected.endsWith('*')
        ? actual.startsWith(expected.slice(0, -1))
        : actual === expected
}

function messageMatches(
    actual: SseMessage,
    expected: RuntimeVectorFrame
): boolean {
    if (actual.event !== expected.event) return false
    if (expected.id !== undefined && actual.id !== expected.id) return false
    if (expected.id === undefined && actual.id !== undefined) return false
    if (expected.data === undefined) return true
    const actualData = (() => {
        try {
            return JSON.parse(actual.data) as unknown
        } catch {
            return actual.data
        }
    })()
    return matchesJsonSubset(expected.data, actualData)
}

async function readBodyForExpectation(
    response: Response,
    expectation: RuntimeVectorExpectation
): Promise<{
    text: string
    frames?: readonly SseMessage[]
    comments?: readonly string[]
}> {
    if (expectation.sse === undefined) {
        return { text: await response.text() }
    }
    const body = response.body
    if (body === null) return { text: '', frames: [], comments: [] }
    const reader = body.getReader()
    const decoder = new TextDecoder()
    const parser = new SseParser()
    const frames: SseMessage[] = []
    let text = ''
    const deadline = Date.now() + 3000
    try {
        for (;;) {
            const remaining = deadline - Date.now()
            if (remaining <= 0) break
            let timer: ReturnType<typeof setTimeout> | undefined
            let read: Awaited<ReturnType<typeof reader.read>>
            try {
                read = await Promise.race([
                    reader.read(),
                    new Promise<{
                        readonly done: true
                        readonly value?: undefined
                    }>((resolve) => {
                        timer = setTimeout(() => {
                            resolve({ done: true })
                        }, remaining)
                    }),
                ])
            } finally {
                if (timer !== undefined) clearTimeout(timer)
            }
            if (read.done) break
            const chunk = decoder.decode(read.value, { stream: true })
            text += chunk
            frames.push(...parser.feed(chunk))
        }
        const tail = decoder.decode()
        if (tail !== '') text += tail
        frames.push(...parser.end())
    } finally {
        await reader.cancel().catch(() => undefined)
    }
    return { text, frames, comments: parser.comments }
}

function evaluateVector(
    vector: RuntimeVector,
    outcome: {
        readonly status: number
        readonly headers: Headers
        readonly text: string
        readonly frames?: readonly SseMessage[]
        readonly comments?: readonly string[]
    }
): string | undefined {
    const expectation = vector.expect
    if (
        expectation.status !== undefined &&
        outcome.status !== expectation.status
    ) {
        return `expected status ${String(expectation.status)}, got ${String(outcome.status)}`
    }
    if (expectation.headers !== undefined) {
        for (const [name, expectedValue] of Object.entries(
            expectation.headers
        )) {
            const actual = headerValue(outcome.headers, name.toLowerCase())
            if (actual === undefined || !headerMatches(expectedValue, actual)) {
                return `expected header "${name}: ${expectedValue}", got ${JSON.stringify(actual)}`
            }
        }
    }
    if (expectation.bodyContains !== undefined) {
        if (!outcome.text.includes(expectation.bodyContains)) {
            return `response body does not contain ${JSON.stringify(expectation.bodyContains)}`
        }
    }
    let parsedBody: unknown
    const parsedAvailable = (() => {
        try {
            parsedBody = JSON.parse(outcome.text) as unknown
            return true
        } catch {
            return false
        }
    })()
    if (expectation.json !== undefined) {
        if (!parsedAvailable) {
            return 'expected a JSON response body, got non-JSON text'
        }
        if (!matchesJsonSubset(expectation.json, parsedBody)) {
            return `response JSON did not match expectation`
        }
    }
    if (expectation.errorCode !== undefined) {
        const fromBody = isRecord(parsedBody)
            ? typeof parsedBody.code === 'string'
                ? parsedBody.code
                : isRecord(parsedBody.data) &&
                    typeof parsedBody.data.code === 'string'
                  ? parsedBody.data.code
                  : undefined
            : undefined
        if (fromBody !== expectation.errorCode) {
            return `expected error code ${expectation.errorCode}, got ${String(fromBody)}`
        }
    }
    if (expectation.sse !== undefined) {
        const actualFrames = outcome.frames ?? []
        if (actualFrames.length !== expectation.sse.frames.length) {
            return `expected ${String(expectation.sse.frames.length)} SSE frames, got ${String(actualFrames.length)}`
        }
        for (let index = 0; index < expectation.sse.frames.length; index++) {
            const expected = expectation.sse.frames[index]
            const actual = actualFrames[index]
            if (
                expected === undefined ||
                actual === undefined ||
                !messageMatches(actual, expected)
            ) {
                return `SSE frame ${String(index)} did not match expectation`
            }
        }
        const minComments = expectation.sse.minComments ?? 0
        if ((outcome.comments ?? []).length < minComments) {
            return `expected at least ${String(minComments)} SSE comments, got ${String((outcome.comments ?? []).length)}`
        }
    }
    return undefined
}

/**
 * Execute one vector against the fake agent using raw HTTP over the socket.
 * Unsupported/conformance-only paths return a typed `skip`, never a pass.
 */
export async function runVector(
    vector: RuntimeVector,
    agent: FakeRuntimeAgent,
    options: { readonly timeoutMs?: number } = {}
): Promise<VectorRunResult> {
    const requiresList: readonly unknown[] =
        vector.requires === undefined
            ? []
            : Array.isArray(vector.requires)
              ? vector.requires
              : [vector.requires]
    const knownRequires: ReadonlySet<string> = new Set([
        'live-socket',
        'fake-agent',
        'none',
    ])
    const unknownRequires = requiresList.filter(
        (item: unknown): boolean =>
            typeof item !== 'string' || !knownRequires.has(item)
    )
    if (unknownRequires.length > 0) {
        return {
            status: 'skip',
            vector,
            reason: 'unsupported-requires',
            message: `Vector requires fixture support not provided by the fake agent: ${unknownRequires.join(', ')}`,
        }
    }
    const socketMode = vector.request.socket ?? 'live'
    if (
        !servedByFakeAgent(vector.request) &&
        socketMode !== 'missing' &&
        socketMode !== 'refused'
    ) {
        return {
            status: 'skip',
            vector,
            reason: 'unsupported-path',
            message: `Path ${vector.request.method} ${vector.request.path} is not served by the fake agent.`,
        }
    }
    if (socketMode === 'half-close') {
        return {
            status: 'skip',
            vector,
            reason: 'unsupported-socket',
            message: `Socket mode "${socketMode}" is conformance-runner specific.`,
        }
    }
    let body: string | undefined
    try {
        body =
            vector.request.body === undefined
                ? undefined
                : expandBody(vector.request.body)
    } catch (error) {
        return {
            status: 'skip',
            vector,
            reason: 'unsupported-body',
            message: error instanceof Error ? error.message : String(error),
        }
    }

    const execute = async (socketPath: string): Promise<VectorRunResult> => {
        const transport = unixSocketFetch({
            socketPath,
            timeoutMs: options.timeoutMs ?? 5_000,
        })
        try {
            const response = await transport(
                `http://deployer${vector.request.path}`,
                {
                    method: vector.request.method,
                    headers: { ...vector.request.headers },
                    ...(body === undefined ? {} : { body }),
                }
            )
            const read = await readBodyForExpectation(response, vector.expect)
            const failure = evaluateVector(vector, {
                status: response.status,
                headers: response.headers,
                text: read.text,
                ...(read.frames === undefined ? {} : { frames: read.frames }),
                ...(read.comments === undefined
                    ? {}
                    : { comments: read.comments }),
            })
            if (failure !== undefined) {
                return { status: 'fail', vector, message: failure }
            }
            return { status: 'pass', vector }
        } catch (error) {
            if (
                (vector.expect.status === undefined ||
                    vector.expect.status === 0) &&
                vector.expect.errorCode !== undefined &&
                typeof error === 'object' &&
                error !== null
            ) {
                const errno = (error as { errno?: unknown }).errno
                const expected = vector.expect.errorCode
                const matches =
                    errno === expected ||
                    (expected === 'EPIPE' && errno === 'ECONNRESET')
                if (matches) return { status: 'pass', vector }
            }
            return {
                status: 'fail',
                vector,
                message: error instanceof Error ? error.message : String(error),
            }
        } finally {
            transport.close()
        }
    }

    if (socketMode === 'missing') {
        return await execute(
            join(
                tmpdir(),
                `runtime-sdk-missing-${String(Date.now())}-${Math.random().toString(16).slice(2)}.sock`
            )
        )
    }
    if (socketMode === 'refused') {
        const directory = mkdtempSync(join(tmpdir(), 'runtime-sdk-refused-'))
        const livePath = join(directory, 'live.sock')
        const stalePath = join(directory, 'stale.sock')
        const listener = createNetServer()
        try {
            await new Promise<void>((resolve, reject) => {
                listener.once('error', reject)
                listener.listen(livePath, () => {
                    resolve()
                })
            })
            linkSync(livePath, stalePath)
            await new Promise<void>((resolve) => {
                listener.close(() => {
                    resolve()
                })
            })
            return await execute(stalePath)
        } finally {
            listener.close()
            rmSync(directory, { recursive: true, force: true })
        }
    }
    return await execute(agent.socketPath)
}

export async function runVectorsAgainstAgent(
    vectors: readonly RuntimeVector[],
    agent: FakeRuntimeAgent,
    options: { readonly timeoutMs?: number } = {}
): Promise<VectorSummary> {
    const results: VectorRunResult[] = []
    for (const vector of vectors) {
        results.push(await runVector(vector, agent, options))
    }
    return summarizeVectorResults(results)
}

export function summarizeVectorResults(
    results: readonly VectorRunResult[]
): VectorSummary {
    return {
        passed: results.filter((result) => result.status === 'pass').length,
        skipped: results.filter((result) => result.status === 'skip').length,
        failed: results.filter((result) => result.status === 'fail').length,
        results,
    }
}
