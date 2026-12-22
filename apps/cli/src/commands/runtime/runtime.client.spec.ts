import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { CliError } from '../../runtime/output-errors/errors'

import {
    DEFAULT_RUNTIME_TOKEN_FILE,
    RuntimeUnavailableError,
    normalizeRuntimePath,
    resolveRuntimeTarget,
    runtimeRequest,
} from './runtime.client'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'deployer-cli-runtime-'))
    cleanups.push(() => {
        rmSync(dir, { recursive: true, force: true })
    })
    return dir
}

async function startServer(
    handler: (
        request: IncomingMessage,
        response: ServerResponse,
        body: string
    ) => void
): Promise<{
    socketPath: string
    requests: {
        method: string
        url: string
        headers: Record<string, string | string[] | undefined>
        body: string
    }[]
}> {
    const dir = tempDir()
    const socketPath = join(dir, 'runtime.sock')
    const requests: {
        method: string
        url: string
        headers: Record<string, string | string[] | undefined>
        body: string
    }[] = []
    const server = createServer((request, response) => {
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8')
            requests.push({
                method: request.method ?? '',
                url: request.url ?? '',
                headers: request.headers,
                body,
            })
            handler(request, response, body)
        })
    })
    await new Promise<void>((resolve) => server.listen(socketPath, resolve))
    cleanups.push(
        () =>
            new Promise<void>((resolve) => {
                server.close(() => {
                    resolve()
                })
            })
    )
    return { socketPath, requests }
}

describe('runtime debug client', () => {
    it('fails typed exit 2 when the socket is absent', async () => {
        const socketPath = join(tempDir(), 'missing.sock')
        await expect(
            runtimeRequest(
                { socket: socketPath, token: 'test-token' },
                'GET',
                '/api/v1/meta'
            )
        ).rejects.toMatchObject({
            code: 'RUNTIME_UNAVAILABLE',
            exitCode: 2,
            details: { reason: 'missing-socket' },
        })
    })

    it('fails typed exit 2 when no token is available', async () => {
        const { socketPath } = await startServer((_request, response) => {
            response.writeHead(200, { 'content-type': 'application/json' })
            response.end('{}')
        })
        await expect(
            runtimeRequest(
                {
                    socket: socketPath,
                    tokenFile: join(tempDir(), 'absent-token'),
                },
                'GET',
                '/api/v1/meta',
                undefined,
                {}
            )
        ).rejects.toMatchObject({
            code: 'RUNTIME_UNAVAILABLE',
            exitCode: 2,
            details: { reason: 'missing-token' },
        })
    })

    it('sends bearer auth from tokenFile and normalizes /v1 paths', async () => {
        const whoami = {
            workloadId: 'wl_1',
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            projectId: 'prj_1',
            environment: 'prod',
            node: 'node_1',
            scopes: ['identity'],
            protocolVersion: 1,
        }
        const { socketPath, requests } = await startServer(
            (_request, response) => {
                response.writeHead(200, { 'content-type': 'application/json' })
                response.end(JSON.stringify(whoami))
            }
        )
        const tokenFile = join(tempDir(), 'token')
        writeFileSync(tokenFile, '  test-token\n', 'utf8')
        const result = await runtimeRequest(
            { socket: socketPath, tokenFile },
            'GET',
            '/v1/meta/whoami',
            undefined,
            {}
        )
        expect(result.status).toBe(200)
        expect(result.body).toEqual(whoami)
        expect(requests).toHaveLength(1)
        expect(requests[0]?.url).toBe('/api/v1/meta/whoami')
        expect(requests[0]?.headers.authorization).toBe('Bearer test-token')
        expect(requests[0]?.headers['x-deployer-runtime-version']).toBe('1')
    })

    it('sends JSON body on POST and surfaces canonical HTTP errors without leaking token', async () => {
        const { socketPath, requests } = await startServer(
            (request, response, body) => {
                if (request.url === '/api/v1/logs/emit') {
                    response.writeHead(201, {
                        'content-type': 'application/json',
                    })
                    response.end(
                        JSON.stringify({
                            accepted: 1,
                            echo: JSON.parse(body) as unknown,
                        })
                    )
                    return
                }
                response.writeHead(429, {
                    'content-type': 'application/json',
                    'x-request-id': 'req_1',
                })
                response.end(
                    JSON.stringify({
                        code: 'RESOURCE_EXHAUSTED',
                        message: 'quota hit for test-token',
                        reason: 'quota',
                        details: { limit: 1 },
                    })
                )
            }
        )
        const ok = await runtimeRequest(
            { socket: socketPath, token: 'test-token' },
            'POST',
            '/api/v1/logs/emit',
            { message: 'hola' }
        )
        expect(ok.status).toBe(201)
        expect(ok.body).toEqual({ accepted: 1, echo: { message: 'hola' } })
        expect(requests[0]?.body).toBe('{"message":"hola"}')
        expect(requests[0]?.headers['content-type']).toBe('application/json')

        await expect(
            runtimeRequest(
                { socket: socketPath, token: 'test-token' },
                'GET',
                '/api/v1/other'
            )
        ).rejects.toSatisfy((error: unknown) => {
            expect(error).toBeInstanceOf(CliError)
            const cliError = error as CliError
            expect(cliError.code).toBe('RUNTIME_HTTP_ERROR')
            expect(cliError.exitCode).toBe(1)
            expect(cliError.reason).toContain('RESOURCE_EXHAUSTED')
            expect(cliError.reason).not.toContain('test-token')
            expect(cliError.reason).toContain('[REDACTED]')
            return true
        })
    })

    it('uses env precedence and validates paths', () => {
        const tokenFile = join(tempDir(), 'token')
        writeFileSync(tokenFile, 'file-token\n', 'utf8')
        const target = resolveRuntimeTarget(
            {
                socket: '/explicit.sock',
                token: 'explicit-token',
                timeoutMs: 500,
            },
            {
                DEPLOYER_RUNTIME_SOCKET: '/env.sock',
                DEPLOYER_RUNTIME_TOKEN: 'env-token',
                DEPLOYER_RUNTIME_TOKEN_FILE: tokenFile,
            }
        )
        expect(target).toEqual({
            socketPath: '/explicit.sock',
            token: 'explicit-token',
            timeoutMs: 500,
        })
        const fromEnv = resolveRuntimeTarget(
            {},
            {
                DEPLOYER_RUNTIME_SOCKET: '/env.sock',
                DEPLOYER_RUNTIME_TOKEN: 'env-token',
                DEPLOYER_RUNTIME_TOKEN_FILE: tokenFile,
            }
        )
        expect(fromEnv.socketPath).toBe('/env.sock')
        expect(fromEnv.token).toBe('file-token')
        expect(fromEnv.timeoutMs).toBe(30_000)

        const missingFile = resolveRuntimeTarget(
            {},
            {
                DEPLOYER_RUNTIME_SOCKET: '/env.sock',
                DEPLOYER_RUNTIME_TOKEN: 'env-token',
                DEPLOYER_RUNTIME_TOKEN_FILE: join(tempDir(), 'missing-token'),
            }
        )
        expect(missingFile.token).toBe('env-token')
        expect(DEFAULT_RUNTIME_TOKEN_FILE).toBe(
            '/run/deployer-runtime-token/token'
        )

        expect(normalizeRuntimePath('/api/v1/meta')).toBe('/api/v1/meta')
        expect(normalizeRuntimePath('/v1/meta')).toBe('/api/v1/meta')
        expect(normalizeRuntimePath('/health')).toBeUndefined()
        expect(normalizeRuntimePath('/api/v2/meta')).toBeUndefined()
        expect(RuntimeUnavailableError.prototype).toBeInstanceOf(CliError)
    })
})
