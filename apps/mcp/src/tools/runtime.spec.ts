import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { BffClient, type FetchLike } from '../client/bff-client'
import { approvalBindingFor } from '../lib/approval-binding'
import { PlanStore } from '../lib/plans'

import { resolveRuntimeTarget } from './runtime'

import { tools, toolsByName } from './index'

import type { ToolContext } from './types'
import type { McpConfig } from '../config/config'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function buildConfig(overrides: Partial<McpConfig> = {}): McpConfig {
    return {
        apiUrl: 'https://bff.example',
        token: 'dk_test_token_123456789',
        ...overrides,
    }
}

type BffCall = {
    readonly url: URL
    readonly init: RequestInit
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function bodyOf(init: RequestInit): Record<string, unknown> {
    if (typeof init.body !== 'string') {
        throw new Error('expected a JSON string body')
    }
    return JSON.parse(init.body) as Record<string, unknown>
}

function fakeBff(
    options: {
        readonly requireAction?: (body: Record<string, unknown>) => Response
    } = {}
): { readonly fetchImpl: FetchLike; readonly calls: BffCall[] } {
    const calls: BffCall[] = []
    const fetchImpl: FetchLike = (input, init) => {
        const url = new URL(input)
        calls.push({ url, init })
        if (init.method === 'POST' && url.pathname === '/approvals/action') {
            return Promise.resolve(
                jsonResponse(
                    {
                        id: 'appr-runtime-1',
                        status: 'pending',
                        ...bodyOf(init),
                    },
                    201
                )
            )
        }
        if (
            init.method === 'POST' &&
            url.pathname === '/approvals/require-action'
        ) {
            return Promise.resolve(
                options.requireAction?.(bodyOf(init)) ??
                    jsonResponse({ allowed: true })
            )
        }
        return Promise.resolve(jsonResponse({ message: 'not found' }, 404))
    }
    return { fetchImpl, calls }
}

function contextFor(config: McpConfig, fetchImpl?: FetchLike): ToolContext {
    return {
        config,
        bff: new BffClient({
            apiUrl: config.apiUrl,
            token: config.token,
            ...(fetchImpl === undefined ? {} : { fetchImpl }),
        }),
        sdk: {} as ToolContext['sdk'],
        plans: new PlanStore(),
    }
}

async function invokeOn(
    context: ToolContext,
    name: string,
    args: Record<string, unknown>
): Promise<unknown> {
    const tool = toolsByName.get(name)
    if (tool === undefined) throw new Error(`missing tool ${name}`)
    return await tool.handler(args, context)
}

async function invoke(
    name: string,
    args: Record<string, unknown>,
    config: McpConfig
): Promise<unknown> {
    return await invokeOn(contextFor(config), name, args)
}

async function invokeError(
    name: string,
    args: Record<string, unknown>,
    config: McpConfig
): Promise<string> {
    try {
        await invoke(name, args, config)
    } catch (error) {
        return error instanceof Error ? error.message : String(error)
    }
    throw new Error(`expected ${name} to fail`)
}

async function invokeErrorOn(
    context: ToolContext,
    name: string,
    args: Record<string, unknown>
): Promise<string> {
    try {
        await invokeOn(context, name, args)
    } catch (error) {
        return error instanceof Error ? error.message : String(error)
    }
    throw new Error(`expected ${name} to fail`)
}

function respond(url: string, body: string, response: ServerResponse): void {
    response.setHeader('content-type', 'application/json')
    if (url === '/api/v1/meta') {
        response.end(
            JSON.stringify({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: ['identity', 'logs'],
            })
        )
        return
    }
    if (url === '/api/v1/meta/whoami') {
        response.end(
            JSON.stringify({
                workloadId: 'wl_mcp',
                serviceId: 'svc_mcp',
                deploymentId: 'dep_mcp',
                projectId: 'prj_mcp',
                environment: 'test',
                node: 'node_mcp',
                scopes: ['identity'],
                protocolVersion: 1,
            })
        )
        return
    }
    if (url === '/api/v1/logs/emit') {
        response.end(JSON.stringify({ accepted: 1, echo: JSON.parse(body) }))
        return
    }
    if (url === '/api/v1/denied') {
        response.statusCode = 403
        response.end(
            JSON.stringify({
                code: 'PERMISSION_DENIED',
                message: 'token test-token lacks scope',
            })
        )
        return
    }
    response.statusCode = 404
    response.end(JSON.stringify({ code: 'NOT_FOUND', message: 'nope' }))
}

async function startRuntimeServer(): Promise<{
    socketPath: string
    requests: {
        url: string
        headers: IncomingMessage['headers']
        body: string
    }[]
}> {
    const dir = mkdtempSync(join(tmpdir(), 'deployer-mcp-runtime-'))
    cleanups.push(() => {
        rmSync(dir, { recursive: true, force: true })
    })
    const socketPath = join(dir, 'runtime.sock')
    const requests: {
        url: string
        headers: IncomingMessage['headers']
        body: string
    }[] = []
    const server = createServer((request, response) => {
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8')
            requests.push({
                url: request.url ?? '',
                headers: request.headers,
                body,
            })
            respond(request.url ?? '', body, response)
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

describe('resolveRuntimeTarget', () => {
    it('prefers the explicit token, then the token file, then the env token fallback', () => {
        const dir = mkdtempSync(join(tmpdir(), 'deployer-mcp-runtime-target-'))
        cleanups.push(() => {
            rmSync(dir, { recursive: true, force: true })
        })
        const tokenFile = join(dir, 'token')
        writeFileSync(tokenFile, 'file-token\n', 'utf8')

        const env = {
            DEPLOYER_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            DEPLOYER_RUNTIME_TOKEN: 'env-token',
        }
        expect(
            resolveRuntimeTarget(
                buildConfig({
                    runtimeToken: 'config-token',
                    runtimeTokenFile: tokenFile,
                }),
                env
            ).token
        ).toBe('config-token')
        expect(
            resolveRuntimeTarget(
                buildConfig({ runtimeTokenFile: tokenFile }),
                env
            ).token
        ).toBe('file-token')
        expect(
            resolveRuntimeTarget(
                buildConfig({
                    runtimeToken: 'env-token',
                    runtimeTokenFile: tokenFile,
                }),
                env
            ).token
        ).toBe('file-token')
        expect(
            resolveRuntimeTarget(
                buildConfig({
                    runtimeTokenFile: join(dir, 'missing-token'),
                }),
                env
            ).token
        ).toBe('env-token')
        expect(resolveRuntimeTarget(buildConfig(), {}).tokenFile).toBe(
            '/run/deployer-runtime-token/token'
        )
    })
})

describe('runtime debug tools', () => {
    it('registers runtime.info, runtime.whoami and runtime.call', () => {
        const names = tools.map((tool) => tool.name)
        expect(names).toContain('runtime.info')
        expect(names).toContain('runtime.whoami')
        expect(names).toContain('runtime.call')
        const callTool = toolsByName.get('runtime.call')
        expect(callTool?.annotations.readOnlyHint).toBe(false)
        expect(callTool?.annotations.destructiveHint).toBe(true)
        expect(callTool?.inputSchema.properties?.approve?.type).toBe('boolean')
        expect(callTool?.inputSchema.properties?.planHash?.type).toBe('string')
        expect(toolsByName.get('runtime.info')?.annotations.readOnlyHint).toBe(
            true
        )
    })

    it('calls info/whoami directly and plans then executes a POST with approval', async () => {
        const runtime = await startRuntimeServer()
        const config = buildConfig({
            runtimeSocketPath: runtime.socketPath,
            runtimeToken: 'test-token',
        })
        const info = await invoke('runtime.info', {}, config)
        expect(info).toMatchObject({
            protocolVersion: 1,
            features: ['identity', 'logs'],
        })
        const whoami = await invoke('runtime.whoami', {}, config)
        expect(whoami).toMatchObject({
            workloadId: 'wl_mcp',
            serviceId: 'svc_mcp',
        })
        const bff = fakeBff()
        const context = contextFor(config, bff.fetchImpl)
        const plan = (await invokeOn(context, 'runtime.call', {
            method: 'POST',
            path: '/v1/logs/emit',
            body: { message: 'hola' },
        })) as Record<string, unknown>
        const binding = approvalBindingFor('runtime.call', {
            method: 'POST',
            path: '/api/v1/logs/emit',
            body: { message: 'hola' },
        })
        expect(plan).toMatchObject({
            mode: 'plan',
            tool: 'runtime.call',
            approval: {
                actionType: 'mcp.runtime.call',
                actionId: 'runtime',
                resourceHash: binding.resourceHash,
                actionHash: binding.actionHash,
                requestId: 'appr-runtime-1',
                status: 'pending',
                approvalPath: '/inbox/approvals',
            },
        })
        expect(plan.planHash).toMatch(/^[a-f0-9]{64}$/u)
        expect(runtime.requests).toHaveLength(2)
        expect(bff.calls[0]?.url.pathname).toBe('/approvals/action')
        expect(bodyOf(bff.calls[0]?.init ?? {})).toEqual({
            actionType: 'mcp.runtime.call',
            actionId: 'runtime',
            resourceHash: binding.resourceHash,
            scope: { tool: 'runtime.call' },
            reason: expect.stringContaining('MCP write plan: runtime.call — '),
        })

        const emit = await invokeOn(context, 'runtime.call', {
            method: 'POST',
            path: '/v1/logs/emit',
            body: { message: 'hola' },
            approve: true,
            planHash: plan.planHash,
        })
        expect(emit).toMatchObject({
            mode: 'executed',
            tool: 'runtime.call',
            result: {
                accepted: 1,
                echo: { message: 'hola' },
            },
        })
        expect(runtime.requests).toHaveLength(3)
        expect(runtime.requests[0]?.headers.authorization).toBe(
            'Bearer test-token'
        )
        expect(runtime.requests[0]?.headers['x-deployer-runtime-version']).toBe(
            '1'
        )
        expect(runtime.requests[2]?.url).toBe('/api/v1/logs/emit')
        expect(runtime.requests[2]?.headers.authorization).toBe(
            'Bearer test-token'
        )
        expect(bff.calls[1]?.url.pathname).toBe('/approvals/require-action')
        expect(bodyOf(bff.calls[1]?.init ?? {})).toEqual(binding)
    })

    it('refuses runtime POST/DELETE until a different human approves', async () => {
        const runtime = await startRuntimeServer()
        const config = buildConfig({
            runtimeSocketPath: runtime.socketPath,
            runtimeToken: 'test-token',
        })
        let allow = false
        const bff = fakeBff({
            requireAction: () =>
                allow
                    ? jsonResponse({ allowed: true })
                    : jsonResponse(
                          {
                              code: 'approval_required',
                              message:
                                  'approval_required: Authorization: Bearer leaked-token',
                          },
                          403
                      ),
        })
        const context = contextFor(config, bff.fetchImpl)
        const plan = (await invokeOn(context, 'runtime.call', {
            method: 'DELETE',
            path: '/v1/logs/emit',
            body: { message: 'bye' },
        })) as Record<string, unknown>
        expect(plan.mode).toBe('plan')
        expect(runtime.requests).toHaveLength(0)
        const binding = approvalBindingFor('runtime.call', {
            method: 'DELETE',
            path: '/api/v1/logs/emit',
            body: { message: 'bye' },
        })
        expect(plan.approval).toMatchObject(binding)

        const approveOnly = await invokeErrorOn(context, 'runtime.call', {
            method: 'DELETE',
            path: '/v1/logs/emit',
            body: { message: 'bye' },
            approve: true,
        })
        expect(approveOnly).toContain('requires the planHash')
        expect(runtime.requests).toHaveLength(0)

        const refused = await invokeErrorOn(context, 'runtime.call', {
            method: 'DELETE',
            path: '/v1/logs/emit',
            body: { message: 'bye' },
            approve: true,
            planHash: plan.planHash,
        })
        expect(refused).toContain('approval_required')
        expect(refused).toContain('different human')
        expect(refused).toContain('No write was made')
        expect(refused).not.toContain('leaked-token')
        expect(refused).not.toContain('test-token')
        expect(runtime.requests).toHaveLength(0)

        allow = true
        const executed = await invokeOn(context, 'runtime.call', {
            method: 'DELETE',
            path: '/v1/logs/emit',
            body: { message: 'bye' },
            approve: true,
            planHash: plan.planHash,
        })
        expect(executed).toMatchObject({
            mode: 'executed',
            tool: 'runtime.call',
            result: {
                accepted: 1,
                echo: { message: 'bye' },
            },
        })
        expect(runtime.requests).toHaveLength(1)
        expect(runtime.requests[0]?.url).toBe('/api/v1/logs/emit')
        expect(bff.calls).toHaveLength(3)
        expect(bff.calls[2]?.url.pathname).toBe('/approvals/require-action')
        expect(bodyOf(bff.calls[2]?.init ?? {})).toEqual(binding)

        const replay = await invokeErrorOn(context, 'runtime.call', {
            method: 'DELETE',
            path: '/v1/logs/emit',
            body: { message: 'bye' },
            approve: true,
            planHash: plan.planHash,
        })
        expect(replay).toContain('No active runtime call plan')
        expect(runtime.requests).toHaveLength(1)
    })

    it('returns typed unavailable errors for absent socket and token', async () => {
        const noSocket = await invokeError(
            'runtime.info',
            {},
            buildConfig({
                runtimeSocketPath: join(tmpdir(), 'missing-runtime-g05.sock'),
                runtimeToken: 'test-token',
            })
        )
        expect(noSocket).toContain('RUNTIME_UNAVAILABLE')
        expect(noSocket).toContain('missing-socket')

        const runtime = await startRuntimeServer()
        const noToken = await invokeError(
            'runtime.whoami',
            {},
            buildConfig({
                runtimeSocketPath: runtime.socketPath,
                runtimeTokenFile: join(tmpdir(), 'missing-runtime-token-g05'),
            })
        )
        expect(noToken).toContain('RUNTIME_UNAVAILABLE')
        expect(noToken).toContain('missing-token')
    })

    it('redacts tokens and surfaces canonical HTTP errors', async () => {
        const runtime = await startRuntimeServer()
        const denied = await invokeError(
            'runtime.call',
            { method: 'GET', path: '/api/v1/denied' },
            buildConfig({
                runtimeSocketPath: runtime.socketPath,
                runtimeToken: 'test-token',
            })
        )
        expect(denied).toContain('RUNTIME_ERROR')
        expect(denied).toContain('PERMISSION_DENIED')
        expect(denied).not.toContain('test-token')
        expect(denied).toContain('[REDACTED]')
    })

    it('reads a token file per call (rotation)', async () => {
        const runtime = await startRuntimeServer()
        const dir = mkdtempSync(join(tmpdir(), 'deployer-mcp-token-'))
        cleanups.push(() => {
            rmSync(dir, { recursive: true, force: true })
        })
        const tokenFile = join(dir, 'token')
        writeFileSync(tokenFile, 'first-token\n', 'utf8')
        const config = buildConfig({
            runtimeSocketPath: runtime.socketPath,
            runtimeTokenFile: tokenFile,
        })
        await invoke('runtime.info', {}, config)
        expect(runtime.requests[0]?.headers.authorization).toBe(
            'Bearer first-token'
        )
        writeFileSync(tokenFile, 'rotated-token\n', 'utf8')
        await invoke('runtime.info', {}, config)
        expect(runtime.requests[1]?.headers.authorization).toBe(
            'Bearer rotated-token'
        )
    })

    it('rejects invalid method/path input', async () => {
        const config = buildConfig({
            runtimeSocketPath: join(tmpdir(), 'missing-runtime-g05.sock'),
            runtimeToken: 'test-token',
        })
        const badMethod = await invokeError(
            'runtime.call',
            { method: 'PATCH', path: '/api/v1/meta' },
            config
        )
        expect(badMethod).toContain('method must be GET, POST or DELETE')
        const badPath = await invokeError(
            'runtime.call',
            { method: 'GET', path: '/health' },
            config
        )
        expect(badPath).toContain('path must start with /api/v1/ or /v1/')
    })
})
