/**
 * Executable raw-protocol check: no SDK, no @deployer package resolution.
 *
 * Starts the real Effect Unix transport (`TestUnixTransport`) on a temp socket
 * with the real runtime contracts and a simple auth stub, then talks to it
 * with raw `node:http` — plus `curl --unix-socket` when curl is present.
 *
 * Run: bun --bun examples/runtime-raw-protocol/raw-protocol.check.ts
 * Pass --allow-missing-curl to treat an absent curl binary as SKIP instead of
 * a strict non-zero UNAVAILABLE result. The node:http assertions always run
 * and must pass.
 */

import { spawn } from 'node:child_process'
import { request } from 'node:http'

import {
    implement,
    withEventMeta,
} from '../../packages/effect/unix/node_modules/@orpc/server/dist/index.mjs'
import { UnixAuthError } from '../../packages/effect/unix/src/auth/auth.errors'
import { TestUnixTransport } from '../../packages/effect/unix/src/testing/test-socket'
import {
    runtimeDiscoveryContract,
    runtimeLogsContract,
    runtimeMetaContract,
} from '../../packages/contracts/runtime-app/index'

const TOKEN = 'raw-protocol-token'
const PRINCIPAL = {
    workloadId: 'raw:test',
    serviceId: 'raw',
    deploymentId: 'dep_raw',
    projectId: 'prj_raw',
    environment: 'test',
    node: 'node_raw',
    scopes: ['identity', 'discovery', 'logs.read'],
    expiresAt: Date.now() + 60_000,
}

const LOG_LINES = [
    {
        id: 'raw_1',
        containerId: 'cid_raw',
        containerName: 'raw-web',
        at: '2026-01-01T00:00:01.000Z',
        stream: 'stdout',
        level: 'info',
        text: 'raw hello',
    },
    {
        id: 'raw_2',
        containerId: 'cid_raw',
        containerName: 'raw-web',
        at: '2026-01-01T00:00:02.000Z',
        stream: 'stdout',
        level: 'info',
        text: 'raw goodbye',
    },
] as const

const SERVICE = {
    name: 'worker',
    endpoint: 'http://worker:3000',
    healthy: true,
    replicas: 1,
    deploymentId: null,
}

function buildRouter() {
    return {
        meta: {
            info: implement(runtimeMetaContract.info).handler(() => ({
                protocolVersion: 1 as const,
                minProtocolVersion: 1 as const,
                maxProtocolVersion: 1 as const,
                features: ['identity', 'discovery', 'logs'] as const,
            })),
            whoami: implement(runtimeMetaContract.whoami).handler(() => ({
                workloadId: PRINCIPAL.workloadId,
                serviceId: PRINCIPAL.serviceId,
                deploymentId: PRINCIPAL.deploymentId,
                projectId: PRINCIPAL.projectId,
                environment: PRINCIPAL.environment,
                node: PRINCIPAL.node,
                scopes: [...PRINCIPAL.scopes],
                protocolVersion: 1 as const,
            })),
        },
        discovery: {
            resolve: implement(runtimeDiscoveryContract.resolve).handler(
                ({ input }) => ({ ...SERVICE, name: input.params.name })
            ),
            list: implement(runtimeDiscoveryContract.list).handler(() => ({
                services: [SERVICE],
            })),
        },
        logs: {
            query: implement(runtimeLogsContract.query).handler(() => ({
                lines: [...LOG_LINES],
                truncated: false,
            })),
            stream: implement(runtimeLogsContract.stream).handler(
                async function* () {
                    for (const line of LOG_LINES) {
                        yield withEventMeta(line, { id: line.id })
                    }
                }
            ),
        },
    }
}

const auth = {
    verify({ token }: { token: string | undefined }) {
        if (token !== TOKEN) {
            return Promise.reject(
                new UnixAuthError({
                    status: 401,
                    code: 'UNAUTHENTICATED',
                    message: 'A valid workload token is required.',
                })
            )
        }
        return Promise.resolve(PRINCIPAL)
    },
}

type RawResponse = {
    status: number
    headers: Record<string, string | string[] | undefined>
    body: string
}

function rawRequest(
    socketPath: string,
    path: string,
    options: {
        method?: string
        headers?: Record<string, string>
        body?: string
    } = {}
): Promise<RawResponse> {
    return new Promise<RawResponse>((resolve, reject) => {
        const req = request(
            {
                socketPath,
                path,
                method: options.method ?? 'GET',
                headers: options.headers,
                agent: false,
            },
            (res) => {
                const chunks: Buffer[] = []
                res.on('data', (chunk: Buffer) => chunks.push(chunk))
                res.on('end', () => {
                    resolve({
                        status: res.statusCode ?? 0,
                        headers: res.headers,
                        body: Buffer.concat(chunks).toString('utf8'),
                    })
                })
                res.on('error', reject)
            }
        )
        req.on('error', reject)
        if (options.body !== undefined) req.end(options.body)
        else req.end()
    })
}

const AUTH_HEADERS = {
    authorization: `Bearer ${TOKEN}`,
    'x-deployer-runtime-version': '1',
    accept: 'application/json',
}

function header(
    headers: Record<string, string | string[] | undefined>,
    name: string
): string | undefined {
    const value = headers[name.toLowerCase()]
    return Array.isArray(value) ? value[0] : value
}

function parseJson(response: RawResponse): Record<string, unknown> {
    return JSON.parse(response.body) as Record<string, unknown>
}

function assert(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(`raw-protocol check failed: ${message}`)
}

type ParsedFrame = {
    event: string
    id?: string
    data?: string
}

function parseSseFrames(text: string): ParsedFrame[] {
    const frames: ParsedFrame[] = []
    let event = 'message'
    let id: string | undefined
    let dataLines: string[] = []
    const lines = text
        .replaceAll('\r\n', '\n')
        .replaceAll('\r', '\n')
        .split('\n')
    const dispatch = (): void => {
        if (dataLines.length > 0 || id !== undefined || event !== 'message') {
            frames.push({
                event,
                ...(id === undefined ? {} : { id }),
                ...(dataLines.length === 0
                    ? {}
                    : { data: dataLines.join('\n') }),
            })
        }
        event = 'message'
        id = undefined
        dataLines = []
    }
    for (const line of lines) {
        if (line === '') {
            dispatch()
            continue
        }
        if (line.startsWith(':')) continue
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        let value = colon === -1 ? '' : line.slice(colon + 1)
        if (value.startsWith(' ')) value = value.slice(1)
        if (field === 'event') event = value
        else if (field === 'id') id = value
        else if (field === 'data') dataLines.push(value)
    }
    if (dataLines.length > 0) dispatch()
    return frames
}

async function runNodeHttpAssertions(socketPath: string): Promise<void> {
    const meta = await rawRequest(socketPath, '/api/v1/meta', {
        headers: AUTH_HEADERS,
    })
    assert(
        meta.status === 200,
        `meta status ${String(meta.status)}: ${meta.body}`
    )
    assert(
        header(meta.headers, 'x-deployer-runtime-version') === '1',
        'meta response missing version header'
    )
    assert(
        typeof header(meta.headers, 'x-request-id') === 'string' &&
            header(meta.headers, 'x-request-id') !== '',
        'meta response missing request id'
    )
    const metaJson = parseJson(meta)
    assert(metaJson.protocolVersion === 1, 'meta.protocolVersion')
    assert(
        Array.isArray(metaJson.features) &&
            ['identity', 'discovery', 'logs'].every((feature) =>
                (metaJson.features as unknown[]).includes(feature)
            ),
        'meta.features'
    )

    const me = await rawRequest(socketPath, '/api/v1/meta/whoami', {
        headers: AUTH_HEADERS,
    })
    assert(me.status === 200, `whoami status ${String(me.status)}`)
    const meJson = parseJson(me)
    assert(meJson.workloadId === 'raw:test', 'whoami.workloadId')
    assert(meJson.deploymentId === 'dep_raw', 'whoami.deploymentId')
    assert(
        Array.isArray(meJson.scopes) &&
            (meJson.scopes as unknown[]).includes('logs.read'),
        'whoami.scopes'
    )
    assert(meJson.protocolVersion === 1, 'whoami.protocolVersion')

    const missingVersion = await rawRequest(socketPath, '/api/v1/meta', {
        headers: { authorization: `Bearer ${TOKEN}` },
    })
    assert(
        missingVersion.status === 426,
        `missing version status ${String(missingVersion.status)}`
    )
    assert(
        header(missingVersion.headers, 'x-deployer-runtime-version-min') ===
            '1',
        'missing version min header'
    )
    assert(
        header(missingVersion.headers, 'x-deployer-runtime-version-max') ===
            '1',
        'missing version max header'
    )
    const missingVersionJson = parseJson(missingVersion)
    assert(
        missingVersionJson.code === 'FAILED_PRECONDITION' &&
            missingVersionJson.minVersion === 1 &&
            missingVersionJson.maxVersion === 1,
        'missing version 426 body'
    )
    assert(
        typeof missingVersionJson.requestId === 'string',
        'missing version requestId'
    )

    const unsupportedVersion = await rawRequest(socketPath, '/api/v1/meta', {
        headers: {
            authorization: `Bearer ${TOKEN}`,
            'x-deployer-runtime-version': '2',
        },
    })
    assert(
        unsupportedVersion.status === 426,
        `unsupported version status ${String(unsupportedVersion.status)}`
    )
    const unsupportedJson = parseJson(unsupportedVersion)
    assert(
        unsupportedJson.code === 'FAILED_PRECONDITION' &&
            unsupportedJson.actualVersion === '2' &&
            unsupportedJson.minVersion === 1 &&
            unsupportedJson.maxVersion === 1,
        'unsupported version 426 body'
    )

    const unauth = await rawRequest(socketPath, '/api/v1/meta', {
        headers: { 'x-deployer-runtime-version': '1' },
    })
    assert(
        unauth.status === 401,
        `missing auth status ${String(unauth.status)}`
    )
    assert(parseJson(unauth).code === 'UNAUTHENTICATED', 'missing auth code')
    assert(
        header(unauth.headers, 'x-deployer-runtime-version') === '1',
        '401 response version header'
    )

    const wrongToken = await rawRequest(socketPath, '/api/v1/meta', {
        headers: {
            authorization: 'Bearer wrong-token',
            'x-deployer-runtime-version': '1',
        },
    })
    assert(
        wrongToken.status === 401,
        `wrong token status ${String(wrongToken.status)}`
    )
    assert(parseJson(wrongToken).code === 'UNAUTHENTICATED', 'wrong token code')

    const sse = await rawRequest(
        socketPath,
        '/api/v1/logs/stream?follow=false',
        {
            headers: {
                authorization: `Bearer ${TOKEN}`,
                'x-deployer-runtime-version': '1',
                accept: 'text/event-stream',
            },
        }
    )
    assert(sse.status === 200, `SSE status ${String(sse.status)}`)
    assert(
        (header(sse.headers, 'content-type') ?? '').includes(
            'text/event-stream'
        ),
        'SSE content-type'
    )
    const frames = parseSseFrames(sse.body)
    const messages = frames.filter((frame) => frame.event === 'message')
    assert(
        messages.length === 2,
        `SSE message frame count ${String(messages.length)}`
    )
    assert(messages[0]?.id === 'raw_1', 'SSE first frame id')
    assert(messages[1]?.id === 'raw_2', 'SSE second frame id')
    assert(
        JSON.parse(messages[0]?.data ?? '{}').text === 'raw hello',
        'SSE first frame data'
    )
    assert(
        JSON.parse(messages[1]?.data ?? '{}').text === 'raw goodbye',
        'SSE second frame data'
    )
    assert(
        frames.some((frame) => frame.event === 'close'),
        'SSE close frame'
    )

    console.log(
        'PASS raw node:http: meta, whoami, 426 min/max, 401, SSE frames'
    )
}

type CurlOutcome =
    | { kind: 'exit'; status: number; stdout: string; stderr: string }
    | { kind: 'missing'; message: string }
    | { kind: 'error'; message: string }

function runCurlProcess(socketPath: string): Promise<CurlOutcome> {
    return new Promise<CurlOutcome>((resolve) => {
        // Async spawn, not spawnSync: the real transport runs in this process,
        // so blocking the event loop would deadlock curl's request.
        const child = spawn(
            'curl',
            [
                '--silent',
                '--show-error',
                '--fail-with-body',
                '--unix-socket',
                socketPath,
                '-H',
                `Authorization: Bearer ${TOKEN}`,
                '-H',
                'Accept: application/json',
                '-H',
                'X-Deployer-Runtime-Version: 1',
                'http://deployer/api/v1/meta',
            ],
            { stdio: ['ignore', 'pipe', 'pipe'] }
        )
        let stdout = ''
        let stderr = ''
        let settled = false
        child.stdout?.on('data', (chunk: Buffer) => {
            stdout += chunk.toString('utf8')
        })
        child.stderr?.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8')
        })
        child.on('error', (error: NodeJS.ErrnoException) => {
            if (settled) return
            settled = true
            if (error.code === 'ENOENT') {
                resolve({ kind: 'missing', message: error.message })
            } else {
                resolve({ kind: 'error', message: error.message })
            }
        })
        child.on('exit', (code) => {
            if (settled) return
            settled = true
            resolve({ kind: 'exit', status: code ?? 1, stdout, stderr })
        })
    })
}

async function runCurlCheck(
    socketPath: string,
    allowMissing: boolean
): Promise<number> {
    const result = await runCurlProcess(socketPath)
    if (result.kind === 'missing') {
        if (allowMissing) {
            console.log(
                'SKIP(curl-unavailable): curl binary not found; node:http assertions passed'
            )
            return 0
        }
        console.error(
            'UNAVAILABLE(curl-unavailable): curl binary not found; pass --allow-missing-curl to skip strict mode'
        )
        return 2
    }
    if (result.kind === 'error') {
        console.error(`UNAVAILABLE(curl-unavailable): ${result.message}`)
        return 2
    }
    if (result.status !== 0) {
        console.error(
            `FAIL(curl): exit ${String(result.status)}: ${result.stderr || result.stdout}`
        )
        return 1
    }
    let parsed: Record<string, unknown>
    try {
        parsed = JSON.parse(result.stdout) as Record<string, unknown>
    } catch {
        console.error(
            `FAIL(curl): non-JSON output ${result.stdout.slice(0, 200)}`
        )
        return 1
    }
    if (parsed.protocolVersion !== 1 || !Array.isArray(parsed.features)) {
        console.error('FAIL(curl): meta response did not match protocol v1')
        return 1
    }
    console.log('PASS curl --unix-socket: meta')
    return 0
}

const allowMissingCurl = process.argv.includes('--allow-missing-curl')
let transport: TestUnixTransport
try {
    transport = await TestUnixTransport.start({
        router: buildRouter() as never,
        auth,
    })
} catch (error) {
    console.error(
        `UNAVAILABLE(socket-unavailable): could not bind real runtime transport: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(2)
}

try {
    await runNodeHttpAssertions(transport.socketPath)
    const curlExit = await runCurlCheck(transport.socketPath, allowMissingCurl)
    if (curlExit !== 0) process.exitCode = curlExit
} catch (error) {
    console.error(
        `FAIL: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exitCode = 1
} finally {
    await transport.stop()
}
