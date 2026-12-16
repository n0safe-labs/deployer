import { describe, expect, it } from 'vitest'

import { McpServer } from './server'

import type { FetchLike } from '../client/bff-client'
import type { JsonRpcResponse } from './server'

const CONFIG = {
    apiUrl: 'https://bff.example',
    token: 'dk_test_token_123456789',
}

type FetchCall = {
    readonly url: URL
    readonly init: RequestInit
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function recordingFetch(handler: (url: URL, init: RequestInit) => Response): {
    fetchImpl: FetchLike
    calls: FetchCall[]
} {
    const calls: FetchCall[] = []
    const fetchImpl: FetchLike = (input, init) => {
        const url = new URL(input)
        calls.push({ url, init })
        return Promise.resolve(handler(url, init))
    }
    return { fetchImpl, calls }
}

function createServer(fetchImpl: FetchLike): McpServer {
    return new McpServer({ config: CONFIG, fetchImpl })
}

async function request(
    server: McpServer,
    method: string,
    params?: unknown,
    id: number | string = 1
): Promise<JsonRpcResponse> {
    const response = await server.handle({
        jsonrpc: '2.0',
        id,
        method,
        ...(params === undefined ? {} : { params }),
    })
    if (response === null || Array.isArray(response)) {
        throw new Error('expected one JSON-RPC response')
    }
    return response as JsonRpcResponse
}

function resultOf(response: JsonRpcResponse): unknown {
    if ('error' in response) {
        throw new Error(
            `unexpected JSON-RPC error ${String(response.error.code)}: ${response.error.message}`
        )
    }
    return response.result
}

async function initialize(server: McpServer): Promise<void> {
    resultOf(
        await request(server, 'initialize', {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'spec', version: '1.0.0' },
        })
    )
}

type ToolResult = {
    readonly content: readonly {
        readonly type: string
        readonly text: string
    }[]
    readonly structuredContent?: Record<string, unknown>
    readonly isError?: boolean
}

async function callTool(
    server: McpServer,
    name: string,
    args: Record<string, unknown> = {}
): Promise<ToolResult> {
    return resultOf(
        await request(server, 'tools/call', { name, arguments: args })
    ) as ToolResult
}

describe('MCP handshake and tool listing', () => {
    it('negotiates the protocol, advertises tools and answers ping', async () => {
        const server = createServer(() => Promise.resolve(jsonResponse({})))
        const init = resultOf(
            await request(server, 'initialize', {
                protocolVersion: '2025-11-25',
                capabilities: {},
                clientInfo: { name: 'spec', version: '1.0.0' },
            })
        ) as Record<string, unknown>

        expect(init.protocolVersion).toBe('2025-11-25')
        expect(init.capabilities).toEqual({
            tools: { listChanged: false },
            resources: { listChanged: false, subscribe: false },
            prompts: { listChanged: false },
        })
        expect(init.serverInfo).toMatchObject({
            name: 'deployer-mcp',
            version: '0.3.0',
        })

        expect(
            await server.handle({
                jsonrpc: '2.0',
                method: 'notifications/initialized',
            })
        ).toBeNull()

        const listed = resultOf(await request(server, 'tools/list')) as {
            tools: { name: string; inputSchema: { type: string } }[]
        }
        expect(listed.tools.map((tool) => tool.name)).toEqual([
            'projects.list',
            'services.list',
            'deployments.list',
            'deployments.get',
            'deployments.logs',
            'deployments.diagnose',
            'fleet.nodes',
            'domains.list',
            'deployer.health',
            'metrics.summary',
            'deployer.version',
            'approvals.list',
            'releaseSets.list',
            'releaseSets.get',
            'previews.list',
            'environment.list',
            'groups.settings',
            'groups.domains',
            'audit.list',
            'audit.verify',
            'audit.retention',
            'access.audit',
            'databases.list',
            'databases.get',
            'databases.backups',
            'backups.list',
            'deployments.trigger',
            'deployments.rollback',
            'deployments.scale',
            'deployments.cancel',
            'deployments.retry',
            'deployments.promote',
            'releaseSets.create',
            'releaseSets.rollback',
            'runtime.info',
            'runtime.whoami',
            'runtime.call',
        ])
        expect(
            listed.tools.every((tool) => tool.inputSchema.type === 'object')
        ).toBe(true)

        expect(resultOf(await request(server, 'ping'))).toEqual({})
    })

    it('answers an unsupported version with the latest supported one', async () => {
        const server = createServer(() => Promise.resolve(jsonResponse({})))
        const init = resultOf(
            await request(server, 'initialize', {
                protocolVersion: '2099-01-01',
            })
        ) as Record<string, unknown>
        expect(init.protocolVersion).toBe('2025-11-25')
    })

    it('rejects tools before initialize and unknown methods safely', async () => {
        const server = createServer(() => Promise.resolve(jsonResponse({})))
        const early = await request(server, 'tools/list')
        expect('error' in early && early.error.code).toBe(-32600)

        await initialize(server)
        const unknown = await request(server, 'not/a/method')
        expect('error' in unknown && unknown.error.code).toBe(-32601)
        expect('error' in unknown && unknown.error.message).toContain(
            'not/a/method'
        )
    })

    it('reports parse errors and invalid JSON-RPC requests', async () => {
        const server = createServer(() => Promise.resolve(jsonResponse({})))
        const parsed = JSON.parse((await server.handleLine('{')) ?? '{}') as {
            error: { code: number }
        }
        expect(parsed.error.code).toBe(-32700)

        const invalid = await server.handle([])
        expect(Array.isArray(invalid)).toBe(false)
        expect(
            invalid !== null &&
                !Array.isArray(invalid) &&
                'error' in invalid &&
                invalid.error.code
        ).toBe(-32600)
    })
})

describe('read tools over a fake BFF', () => {
    it('lists projects with search and pagination', async () => {
        const { fetchImpl, calls } = recordingFetch(() =>
            jsonResponse({ items: [{ id: 'p1', name: 'Shop' }], total: 1 })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const result = await callTool(server, 'projects.list', {
            search: 'Shop',
            limit: 10,
            offset: 5,
        })
        expect(result.isError).toBe(false)
        expect(calls[0]?.url.pathname).toBe('/projects')
        expect(calls[0]?.url.searchParams.get('search')).toBe('Shop')
        expect(calls[0]?.url.searchParams.get('limit')).toBe('10')
        expect(calls[0]?.url.searchParams.get('offset')).toBe('5')
        expect(result.structuredContent).toEqual({
            items: [{ id: 'p1', name: 'Shop' }],
            total: 1,
        })
    })

    it('lists services unscoped and scoped through the real routes', async () => {
        const { fetchImpl, calls } = recordingFetch((url) => {
            if (url.pathname === '/services') {
                return jsonResponse({
                    data: [{ id: 's1', name: 'api' }],
                    meta: { total: 1 },
                })
            }
            return jsonResponse({
                project: { id: 'p1', name: 'Shop' },
                services: [
                    { id: 's1', name: 'api' },
                    { id: 's2', name: 'web' },
                ],
                notChecked: [],
            })
        })
        const server = createServer(fetchImpl)
        await initialize(server)

        const unscoped = await callTool(server, 'services.list', {
            limit: 20,
            offset: 0,
        })
        expect(unscoped.structuredContent).toMatchObject({
            total: 1,
            limit: 20,
            offset: 0,
        })
        expect(calls[0]?.url.pathname).toBe('/services')

        const scoped = await callTool(server, 'services.list', {
            projectId: 'p1',
            limit: 1,
            offset: 1,
        })
        expect(calls[1]?.url.pathname).toBe('/projects/p1')
        expect(scoped.structuredContent).toMatchObject({
            projectId: 'p1',
            total: 2,
            services: [{ id: 's2', name: 'web' }],
        })
    })

    it('lists deployments (releases) with filters and a next cursor', async () => {
        const { fetchImpl, calls } = recordingFetch(() =>
            jsonResponse({
                items: [{ id: 'd1', status: 'success' }],
                total: 2,
                service: { id: 's1', name: 'api' },
                notChecked: [],
                generatedAt: '2026-12-03T00:00:00.000Z',
            })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const result = await callTool(server, 'deployments.list', {
            serviceId: 's1',
            environment: 'production',
            status: 'success',
            limit: 1,
        })
        expect(calls[0]?.url.pathname).toBe('/releases')
        expect(calls[0]?.url.searchParams.get('serviceId')).toBe('s1')
        expect(calls[0]?.url.searchParams.get('environment')).toBe('production')
        expect(calls[0]?.url.searchParams.get('status')).toBe('success')
        expect(calls[0]?.url.searchParams.get('limit')).toBe('1')
        expect(result.structuredContent).toMatchObject({
            total: 2,
            offset: 0,
            nextCursor: '1',
        })
    })

    it('reads one deployment and its bounded, redacted logs', async () => {
        const { fetchImpl, calls } = recordingFetch((url) => {
            if (url.pathname.endsWith('/logs')) {
                return jsonResponse({
                    lines: [
                        {
                            id: 'l1',
                            at: '2026-12-03T00:00:00.000Z',
                            level: 'info',
                            phase: 'deploy',
                            step: 'pull',
                            text: 'token=super-secret-value Authorization: Bearer abcdefghijk',
                        },
                    ],
                    total: 1,
                    hasOlder: false,
                    phases: ['deploy'],
                    generatedAt: '2026-12-03T00:00:00.000Z',
                })
            }
            return jsonResponse({ id: 'd1', status: 'success' })
        })
        const server = createServer(fetchImpl)
        await initialize(server)

        const detail = await callTool(server, 'deployments.get', { id: 'd1' })
        expect(calls[0]?.url.pathname).toBe('/releases/run/d1')
        expect(detail.structuredContent).toEqual({
            id: 'd1',
            status: 'success',
        })

        const logs = await callTool(server, 'deployments.logs', {
            id: 'd1',
            limit: 10,
            level: 'info',
        })
        expect(calls[1]?.url.pathname).toBe('/releases/run/d1/logs')
        expect(calls[1]?.url.searchParams.get('limit')).toBe('10')
        const text = JSON.stringify(logs)
        expect(text).not.toContain('super-secret-value')
        expect(text).not.toContain('abcdefghijk')
        expect(text).toContain('[REDACTED]')
        expect(logs.structuredContent).toMatchObject({
            redacted: true,
            total: 1,
        })
    })

    it('lists fleet nodes from the fleet overview', async () => {
        const { fetchImpl, calls } = recordingFetch(() =>
            jsonResponse({
                nodes: [{ id: 'n1', name: 'node-1' }],
                cluster: { state: 'writable' },
                pendingAdmissions: 0,
                notChecked: [],
                generatedAt: '2026-12-03T00:00:00.000Z',
            })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const result = await callTool(server, 'fleet.nodes')
        expect(calls[0]?.url.pathname).toBe('/fleet/overview')
        expect(result.structuredContent).toMatchObject({
            nodes: [{ id: 'n1', name: 'node-1' }],
            pendingAdmissions: 0,
        })
    })

    it('lists domains through project detail, because no standalone route exists', async () => {
        const { fetchImpl, calls } = recordingFetch(() =>
            jsonResponse({
                project: { id: 'p1', name: 'Shop' },
                domains: [{ id: 'dom1', domain: 'shop.example.com' }],
                notChecked: [],
            })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const result = await callTool(server, 'domains.list', {
            projectId: 'p1',
        })
        expect(calls[0]?.url.pathname).toBe('/projects/p1')
        expect(result.structuredContent).toMatchObject({
            domains: [
                {
                    id: 'dom1',
                    domain: 'shop.example.com',
                    projectId: 'p1',
                    projectName: null,
                },
            ],
        })
    })

    it('reads pending approvals through the shared SDK', async () => {
        const { fetchImpl, calls } = recordingFetch(() =>
            jsonResponse({
                items: [
                    {
                        id: 'a1',
                        releaseId: 'r1',
                        serviceName: 'api',
                        environment: 'production',
                        requestedByName: 'Ada',
                        requestedByYou: false,
                        requiredRole: 'admin',
                        requiredApprovals: 2,
                        approvals: 1,
                        createdAt: '2026-12-04T00:00:00.000Z',
                        expiresAt: '2026-12-05T00:00:00.000Z',
                    },
                ],
                notChecked: [],
                generatedAt: '2026-12-04T00:00:00.000Z',
            })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const result = await callTool(server, 'approvals.list')
        expect(result.isError).toBe(false)
        expect(calls[0]?.url.pathname).toBe('/releases/approvals')
        expect(result.structuredContent).toMatchObject({
            approvals: [{ releaseId: 'r1', approvals: 1 }],
            notChecked: [],
        })
    })

    it('reads platform health and reports local version facts without a fetch', async () => {
        const { fetchImpl, calls } = recordingFetch(() =>
            jsonResponse({ state: 'healthy', services: [] })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const health = await callTool(server, 'deployer.health')
        expect(calls[0]?.url.pathname).toBe('/health/platform')
        expect(health.structuredContent).toEqual({
            state: 'healthy',
            services: [],
        })

        const version = await callTool(server, 'deployer.version')
        expect(calls).toHaveLength(1)
        expect(version.structuredContent).toMatchObject({
            name: 'deployer-mcp',
            version: '0.3.0',
            protocolVersion: '2025-11-25',
            apiUrl: 'https://bff.example',
            projectId: null,
        })
    })

    it('falls back to the public status when the authenticated roll-up is rejected', async () => {
        const publicStatus = {
            status: 'healthy',
            version: '1.2.3',
            commit: 'abc123',
            checkedAt: '2026-12-14T00:00:00.000Z',
        }
        const { fetchImpl, calls } = recordingFetch((url) =>
            url.pathname === '/health/platform'
                ? jsonResponse({ message: 'unauthorized' }, 401)
                : jsonResponse(publicStatus)
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const health = await callTool(server, 'deployer.health')
        expect(health.isError).toBe(false)
        expect(calls[0]?.url.pathname).toBe('/health/platform')
        expect(calls[1]?.url.pathname).toBe('/health/status')
        expect(health.structuredContent).toEqual(publicStatus)
    })
})

describe('resources and prompts', () => {
    it('advertises resources, templates and prompts', async () => {
        const server = createServer(() => Promise.resolve(jsonResponse({})))
        await initialize(server)

        const listed = resultOf(await request(server, 'resources/list')) as {
            resources: { uri: string; mimeType: string }[]
        }
        expect(listed.resources.map((resource) => resource.uri)).toEqual([
            'deployer://projects',
            'deployer://platform/health',
            'deployer://platform/metrics',
            'deployer://approvals',
            'deployer://tools',
        ])
        expect(
            listed.resources.every(
                (resource) => resource.mimeType === 'application/json'
            )
        ).toBe(true)

        const templates = resultOf(
            await request(server, 'resources/templates/list')
        ) as { resourceTemplates: { uriTemplate: string }[] }
        expect(
            templates.resourceTemplates.map((template) => template.uriTemplate)
        ).toContain('deployer://projects/{projectId}')

        const prompts = resultOf(await request(server, 'prompts/list')) as {
            prompts: { name: string; arguments: unknown[] }[]
        }
        expect(prompts.prompts.map((prompt) => prompt.name)).toEqual([
            'deploy-service',
            'diagnose-release',
            'review-approvals',
        ])
    })

    it('reads a local resource without an upstream call', async () => {
        const { fetchImpl, calls } = recordingFetch(() => jsonResponse({}))
        const server = createServer(fetchImpl)
        await initialize(server)

        const read = resultOf(
            await request(server, 'resources/read', {
                uri: 'deployer://tools',
            })
        ) as { contents: { uri: string; text: string }[] }
        expect(read.contents[0]?.uri).toBe('deployer://tools')
        expect(read.contents[0]?.text).toContain('deployments.trigger')
        expect(calls).toHaveLength(0)

        const unknown = await request(server, 'resources/read', {
            uri: 'deployer://not-a-resource',
        })
        expect('error' in unknown && unknown.error.code).toBe(-32602)
    })

    it('renders a local prompt', async () => {
        const { fetchImpl, calls } = recordingFetch(() => jsonResponse({}))
        const server = createServer(fetchImpl)
        await initialize(server)

        const prompt = resultOf(
            await request(server, 'prompts/get', {
                name: 'diagnose-release',
                arguments: { releaseId: 'r1' },
            })
        ) as {
            description: string
            messages: {
                role: string
                content: { type: string; text: string }
            }[]
        }
        expect(prompt.description).toContain('diagnosis')
        expect(prompt.messages[0]?.content.text).toContain('r1')
        expect(prompt.messages[0]?.content.text).toContain(
            'deployments.diagnose'
        )
        expect(calls).toHaveLength(0)
    })

    it('declares an object schema for every tool', async () => {
        const server = createServer(() => Promise.resolve(jsonResponse({})))
        await initialize(server)
        const listed = resultOf(await request(server, 'tools/list')) as {
            tools: {
                name: string
                inputSchema: {
                    type: string
                    properties?: Record<string, unknown>
                    required?: string[]
                }
            }[]
        }
        for (const tool of listed.tools) {
            expect(tool.inputSchema.type).toBe('object')
            for (const required of tool.inputSchema.required ?? []) {
                expect(tool.inputSchema.properties).toHaveProperty(required)
            }
        }
    })
})

describe('argument and upstream failures', () => {
    it('rejects unknown tools and invalid arguments as JSON-RPC errors', async () => {
        const { fetchImpl, calls } = recordingFetch(() => jsonResponse({}))
        const server = createServer(fetchImpl)
        await initialize(server)

        const unknown = await request(server, 'tools/call', {
            name: 'projects.delete',
            arguments: {},
        })
        expect('error' in unknown && unknown.error.code).toBe(-32602)
        expect('error' in unknown && unknown.error.message).toContain(
            'Unknown tool'
        )

        const invalid = await request(server, 'tools/call', {
            name: 'deployments.get',
            arguments: { id: 'd1', limit: 10 },
        })
        expect('error' in invalid && invalid.error.code).toBe(-32602)
        expect('error' in invalid && invalid.error.message).toContain(
            'not an accepted field'
        )

        const range = await request(server, 'tools/call', {
            name: 'deployments.logs',
            arguments: { id: 'd1', limit: 0 },
        })
        expect('error' in range && range.error.code).toBe(-32602)
        expect('error' in range && range.error.message).toContain('at least 1')
        expect(calls).toHaveLength(0)
    })

    it('maps 401 and 500 without echoing the upstream body or token', async () => {
        const { fetchImpl } = recordingFetch((url) =>
            url.pathname === '/projects'
                ? jsonResponse(
                      { message: 'Authorization: Bearer leaked-token-value' },
                      401
                  )
                : jsonResponse({ message: 'secret=leaked-value' }, 500)
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const unauthorized = await callTool(server, 'projects.list')
        expect(unauthorized.isError).toBe(true)
        expect(unauthorized.content[0]?.text).toContain('401')
        expect(JSON.stringify(unauthorized)).not.toContain('leaked-token-value')

        const failed = await callTool(server, 'deployer.health')
        expect(failed.isError).toBe(true)
        expect(failed.content[0]?.text).toContain('500')
        expect(JSON.stringify(failed)).not.toContain('leaked-value')
    })

    it('maps a network failure to a safe tool error', async () => {
        const server = new McpServer({
            config: CONFIG,
            fetchImpl: () => Promise.reject(new Error('ECONNREFUSED')),
        })
        await initialize(server)
        const result = await callTool(server, 'fleet.nodes')
        expect(result.isError).toBe(true)
        expect(result.content[0]?.text).toContain('Could not reach')
        expect(JSON.stringify(result)).not.toContain('ECONNREFUSED')
    })
})
