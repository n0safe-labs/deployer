import { describe, expect, it } from 'vitest'

import { McpServer } from '../server/server'

import type { FetchLike } from '../client/bff-client'
import type { JsonRpcResponse } from '../server/server'

const CONFIG = {
    apiUrl: 'https://bff.example',
    token: 'dk_test_token_123456789',
}

const SERVICE_VIEW = {
    project: { id: 'p1', name: 'Shop' },
    service: {
        id: 's1',
        name: 'api',
        image: 'ghcr.io/acme/api:1.2.3',
        replicas: 2,
    },
}

const ENVIRONMENTS = {
    environments: [
        {
            id: 'env-prod',
            name: 'production',
            slug: 'production',
            requireApproval: true,
        },
        {
            id: 'env-dev',
            name: 'development',
            slug: 'development',
            requireApproval: false,
        },
    ],
}

type FetchCall = {
    readonly url: URL
    readonly init: RequestInit
}

type ToolResult = {
    readonly content: readonly {
        readonly type: string
        readonly text: string
    }[]
    readonly structuredContent?: Record<string, unknown>
    readonly isError?: boolean
}

type BffOptions = {
    readonly service?: unknown
    readonly environments?: unknown
    readonly releases?: Readonly<Record<string, unknown>>
    readonly post?: (body: Record<string, unknown>) => Response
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

function release(
    id: string,
    overrides: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        id,
        name: `api-${id}`,
        serviceId: 's1',
        serviceName: 'api',
        projectId: 'p1',
        projectName: 'Shop',
        environment: 'production',
        status: 'success',
        image: 'ghcr.io/acme/api:1.2.3',
        commit: 'abc123',
        createdAt: '2026-12-01T00:00:00.000Z',
        ...overrides,
    }
}

function bffHandler(options: BffOptions = {}) {
    return (url: URL, init: RequestInit): Response => {
        if (init.method === 'POST') {
            return options.post?.(bodyOf(init)) ?? jsonResponse({}, 500)
        }
        const path = url.pathname
        if (path.endsWith('/environments')) {
            return jsonResponse(options.environments ?? { environments: [] })
        }
        if (path.startsWith('/services/')) {
            return jsonResponse(options.service ?? SERVICE_VIEW)
        }
        const match = /^\/releases\/run\/([^/]+)$/u.exec(path)
        if (match !== null) {
            const id = decodeURIComponent(match[1] ?? '')
            const found = options.releases?.[id]
            return found === undefined
                ? jsonResponse({ message: 'not found' }, 404)
                : jsonResponse(found)
        }
        return jsonResponse({ message: 'not found' }, 404)
    }
}

function recordingFetch(handler: (url: URL, init: RequestInit) => Response): {
    fetchImpl: FetchLike
    calls: FetchCall[]
} {
    const calls: FetchCall[] = []
    return {
        calls,
        fetchImpl: (input, init) => {
            const url = new URL(input)
            calls.push({ url, init })
            return Promise.resolve(handler(url, init))
        },
    }
}

function createServer(
    fetchImpl: FetchLike,
    options: { readonly planTtlMs?: number; readonly now?: () => number } = {}
): McpServer {
    return new McpServer({ config: CONFIG, fetchImpl, ...options })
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
            clientInfo: { name: 'writes-spec', version: '1.0.0' },
        })
    )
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

function structured(result: ToolResult): Record<string, unknown> {
    if (result.structuredContent === undefined) {
        throw new Error(
            `tool did not return structured content: ${result.content.map((part) => part.text).join(' ')}`
        )
    }
    return result.structuredContent
}

function errorText(result: ToolResult): string {
    return result.content.map((part) => part.text).join('\n')
}

function postCalls(calls: readonly FetchCall[]): readonly FetchCall[] {
    return calls.filter((call) => call.init.method === 'POST')
}

describe('write tools: plan and execute', () => {
    it('plans a trigger with reads only, then executes and reports approval parking', async () => {
        const { fetchImpl, calls } = recordingFetch(
            bffHandler({
                environments: ENVIRONMENTS,
                post: () =>
                    jsonResponse({
                        releaseId: 'r9',
                        status: 'awaiting_approval',
                        message: 'Waiting for a production approval.',
                    }),
            })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const plan = structured(
            await callTool(server, 'deployments.trigger', {
                serviceId: 's1',
                environmentId: 'env-prod',
                branch: 'main',
            })
        )

        expect(plan.mode).toBe('plan')
        expect(plan.planHash).toMatch(/^[a-f0-9]{64}$/u)
        expect(plan.summary).toContain('api')
        expect(plan.summary).toContain('requires approval')
        expect(plan.target).toMatchObject({
            service: {
                id: 's1',
                name: 'api',
                projectId: 'p1',
                projectName: 'Shop',
            },
            image: 'ghcr.io/acme/api:1.2.3',
            environment: {
                name: 'production',
                requireApproval: true,
            },
        })
        expect(plan.request).toEqual({
            procedure: 'releases.trigger',
            method: 'POST',
            path: '/releases',
            body: {
                serviceId: 's1',
                environmentId: 'env-prod',
                branch: 'main',
            },
        })
        expect(postCalls(calls)).toHaveLength(0)
        expect(calls.every((call) => call.init.method === 'GET')).toBe(true)
        expect(JSON.stringify(plan)).not.toContain(CONFIG.token)

        const planHash = plan.planHash
        expect(typeof planHash).toBe('string')
        const executed = structured(
            await callTool(server, 'deployments.trigger', {
                serviceId: 's1',
                environmentId: 'env-prod',
                branch: 'main',
                approve: true,
                planHash,
            })
        )

        expect(executed.mode).toBe('executed')
        expect(executed.result).toMatchObject({
            releaseId: 'r9',
            status: 'awaiting_approval',
            awaitingApproval: true,
            message: 'Waiting for a production approval.',
        })
        const posts = postCalls(calls)
        expect(posts).toHaveLength(1)
        expect(posts[0]?.url.pathname).toBe('/releases')
        expect(bodyOf(posts[0]?.init ?? {})).toEqual({
            serviceId: 's1',
            environmentId: 'env-prod',
            branch: 'main',
        })

        // A plan is single-use: replaying the consumed hash starts nothing.
        const replay = await callTool(server, 'deployments.trigger', {
            serviceId: 's1',
            environmentId: 'env-prod',
            branch: 'main',
            approve: true,
            planHash,
        })
        expect(replay.isError).toBe(true)
        expect(errorText(replay)).toContain('No active write plan')
        expect(postCalls(calls)).toHaveLength(1)
    })

    it('returns a stable hash for the same action but keeps plans in memory only', async () => {
        const { fetchImpl, calls } = recordingFetch(bffHandler())
        const server = createServer(fetchImpl)
        await initialize(server)

        const first = structured(
            await callTool(server, 'deployments.trigger', {
                serviceId: 's1',
                environmentId: 'env-prod',
                tag: 'v1.2.3',
            })
        )
        const second = structured(
            await callTool(server, 'deployments.trigger', {
                tag: 'v1.2.3',
                serviceId: 's1',
                environmentId: 'env-prod',
            })
        )
        expect(first.planHash).toBe(second.planHash)
        expect(first.planHash).not.toBe(
            structured(
                await callTool(server, 'deployments.trigger', {
                    serviceId: 's1',
                    environmentId: 'env-prod',
                    tag: 'v1.2.4',
                })
            ).planHash
        )

        const anotherServer = createServer(fetchImpl)
        await initialize(anotherServer)
        const refused = await callTool(anotherServer, 'deployments.trigger', {
            serviceId: 's1',
            environmentId: 'env-prod',
            tag: 'v1.2.3',
            approve: true,
            planHash: first.planHash,
        })
        expect(refused.isError).toBe(true)
        expect(errorText(refused)).toContain('No active write plan')
        expect(postCalls(calls)).toHaveLength(0)
    })

    it('refuses changed arguments with an old planHash before any write', async () => {
        const { fetchImpl, calls } = recordingFetch(bffHandler())
        const server = createServer(fetchImpl)
        await initialize(server)

        const plan = structured(
            await callTool(server, 'deployments.trigger', {
                serviceId: 's1',
                environmentId: 'env-prod',
                branch: 'main',
            })
        )
        const changed = await callTool(server, 'deployments.trigger', {
            serviceId: 's1',
            environmentId: 'env-prod',
            branch: 'release',
            approve: true,
            planHash: plan.planHash,
        })

        expect(changed.isError).toBe(true)
        expect(errorText(changed)).toContain('does not match')
        expect(postCalls(calls)).toHaveLength(0)
    })

    it('requires approve: true and a planHash to execute', async () => {
        const { fetchImpl, calls } = recordingFetch(bffHandler())
        const server = createServer(fetchImpl)
        await initialize(server)

        const plan = structured(
            await callTool(server, 'deployments.scale', {
                serviceId: 's1',
                replicas: 3,
            })
        )

        const hashOnly = await callTool(server, 'deployments.scale', {
            serviceId: 's1',
            replicas: 3,
            planHash: plan.planHash,
        })
        expect(hashOnly.isError).toBe(true)
        expect(errorText(hashOnly)).toContain('only accepted with approve')

        const approveOnly = await callTool(server, 'deployments.scale', {
            serviceId: 's1',
            replicas: 3,
            approve: true,
        })
        expect(approveOnly.isError).toBe(true)
        expect(errorText(approveOnly)).toContain('requires the planHash')

        const unknown = await callTool(server, 'deployments.scale', {
            serviceId: 's1',
            replicas: 3,
            approve: true,
            planHash: '0'.repeat(64),
        })
        expect(unknown.isError).toBe(true)
        expect(errorText(unknown)).toContain('No active write plan')

        expect(postCalls(calls)).toHaveLength(0)
    })

    it('refuses an expired plan without writing', async () => {
        let now = 1_000
        const { fetchImpl, calls } = recordingFetch(bffHandler())
        const server = createServer(fetchImpl, {
            planTtlMs: 1_000,
            now: () => now,
        })
        await initialize(server)

        const plan = structured(
            await callTool(server, 'deployments.scale', {
                serviceId: 's1',
                replicas: 4,
            })
        )
        now += 1_001

        const expired = await callTool(server, 'deployments.scale', {
            serviceId: 's1',
            replicas: 4,
            approve: true,
            planHash: plan.planHash,
        })
        expect(expired.isError).toBe(true)
        expect(errorText(expired)).toContain('expired')
        expect(postCalls(calls)).toHaveLength(0)
    })
})

describe('write tools: payloads', () => {
    it('maps an explicit environment and a commit into the trigger body', async () => {
        const { fetchImpl, calls } = recordingFetch(
            bffHandler({ environments: ENVIRONMENTS })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const plan = structured(
            await callTool(server, 'deployments.trigger', {
                serviceId: 's1',
                environmentId: 'env-dev',
                commit: 'abc1234',
            })
        )
        expect(plan.target).toMatchObject({
            environment: {
                id: 'env-dev',
                name: 'development',
                requireApproval: false,
                resolved: true,
            },
            source: { branch: null, commit: 'abc1234', tag: null },
        })
        expect(plan.request).toEqual({
            procedure: 'releases.trigger',
            method: 'POST',
            path: '/releases',
            body: {
                serviceId: 's1',
                environmentId: 'env-dev',
                commitSha: 'abc1234',
            },
        })
        expect(postCalls(calls)).toHaveLength(0)
    })

    it('plans and executes a scale with the exact runtime payload', async () => {
        const { fetchImpl, calls } = recordingFetch(
            bffHandler({
                post: () =>
                    jsonResponse({
                        serviceId: 's1',
                        serviceName: 'api',
                        replicas: 5,
                        runningReplicas: 4,
                        message: 'Scaled to 5 replicas.',
                    }),
            })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const plan = structured(
            await callTool(server, 'deployments.scale', {
                serviceId: 's1',
                replicas: 5,
            })
        )
        expect(plan.target).toMatchObject({
            service: { id: 's1', name: 'api' },
            replicas: { from: 2, to: 5 },
            environment: null,
            scope: 'service',
        })
        expect(plan.request).toEqual({
            procedure: 'serviceRuntime.scale',
            method: 'POST',
            path: '/services/s1/runtime/scale',
            body: { replicas: 5 },
        })
        expect(postCalls(calls)).toHaveLength(0)

        const executed = structured(
            await callTool(server, 'deployments.scale', {
                serviceId: 's1',
                replicas: 5,
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(executed.result).toMatchObject({
            serviceId: 's1',
            serviceName: 'api',
            replicas: 5,
            runningReplicas: 4,
        })
        const posts = postCalls(calls)
        expect(posts).toHaveLength(1)
        expect(posts[0]?.url.pathname).toBe('/services/s1/runtime/scale')
        expect(bodyOf(posts[0]?.init ?? {})).toEqual({ replicas: 5 })
    })

    it('plans and executes a rollback with the exact releases payload', async () => {
        const { fetchImpl, calls } = recordingFetch(
            bffHandler({
                releases: {
                    r2: release('r2', { commit: 'new-sha' }),
                    r1: release('r1', { commit: 'old-sha' }),
                },
                post: () =>
                    jsonResponse({
                        id: 'r3',
                        message: 'Rollback release queued.',
                    }),
            })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const plan = structured(
            await callTool(server, 'deployments.rollback', {
                releaseId: 'r2',
                targetId: 'r1',
                reason: 'bad release',
            })
        )
        expect(plan.target).toMatchObject({
            release: {
                id: 'r2',
                serviceId: 's1',
                serviceName: 'api',
                environment: 'production',
                image: 'ghcr.io/acme/api:1.2.3',
                commit: 'new-sha',
            },
            target: {
                id: 'r1',
                serviceId: 's1',
                environment: 'production',
                commit: 'old-sha',
            },
            reason: 'bad release',
            sameService: true,
            sameEnvironment: true,
        })
        expect(plan.request).toEqual({
            procedure: 'releases.rollback',
            method: 'POST',
            path: '/releases/run/r2/rollback',
            body: { targetId: 'r1', reason: 'bad release' },
        })
        expect(postCalls(calls)).toHaveLength(0)

        const executed = structured(
            await callTool(server, 'deployments.rollback', {
                releaseId: 'r2',
                targetId: 'r1',
                reason: 'bad release',
                approve: true,
                planHash: plan.planHash,
            })
        )
        expect(executed.result).toEqual({
            releaseId: 'r3',
            message: 'Rollback release queued.',
        })
        const posts = postCalls(calls)
        expect(posts).toHaveLength(1)
        expect(posts[0]?.url.pathname).toBe('/releases/run/r2/rollback')
        expect(bodyOf(posts[0]?.init ?? {})).toEqual({
            targetId: 'r1',
            reason: 'bad release',
        })
    })
})

describe('write tools: BFF failures and redaction', () => {
    it.each([401, 403, 409])(
        'propagates a %i from the BFF without echoing the upstream body',
        async (status) => {
            const { fetchImpl } = recordingFetch(
                bffHandler({
                    post: () =>
                        jsonResponse(
                            {
                                message:
                                    'Authorization: Bearer leaked-token-value; token=leaked-secret',
                            },
                            status
                        ),
                })
            )
            const server = createServer(fetchImpl)
            await initialize(server)

            const plan = structured(
                await callTool(server, 'deployments.scale', {
                    serviceId: 's1',
                    replicas: 1,
                })
            )
            const result = await callTool(server, 'deployments.scale', {
                serviceId: 's1',
                replicas: 1,
                approve: true,
                planHash: plan.planHash,
            })

            expect(result.isError).toBe(true)
            expect(errorText(result)).toContain(String(status))
            const text = JSON.stringify(result)
            expect(text).not.toContain('leaked-token-value')
            expect(text).not.toContain('leaked-secret')
            expect(text).not.toContain(CONFIG.token)
        }
    )

    it('refuses credential-shaped free text before reading or writing', async () => {
        const { fetchImpl, calls } = recordingFetch(bffHandler())
        const server = createServer(fetchImpl)
        await initialize(server)

        const result = await callTool(server, 'deployments.trigger', {
            serviceId: 's1',
            environmentId: 'env-prod',
            branch: 'release token=super-secret-value',
        })
        expect(result.isError).toBe(true)
        expect(JSON.stringify(result)).not.toContain('super-secret-value')
        expect(errorText(result)).toContain('must not contain')
        expect(calls).toHaveLength(0)
    })

    it('redacts credential-shaped target facts in a plan', async () => {
        const { fetchImpl } = recordingFetch(
            bffHandler({
                service: {
                    project: { id: 'p1', name: 'Shop' },
                    service: {
                        id: 's1',
                        name: 'api Authorization: Bearer abcdefghijk',
                        image: 'registry.example/api?token=super-secret',
                        replicas: 2,
                    },
                },
            })
        )
        const server = createServer(fetchImpl)
        await initialize(server)

        const plan = await callTool(server, 'deployments.trigger', {
            serviceId: 's1',
            environmentId: 'env-prod',
        })
        expect(plan.isError).toBe(false)
        const text = JSON.stringify(plan)
        expect(text).not.toContain('abcdefghijk')
        expect(text).not.toContain('super-secret')
        expect(text).toContain('[REDACTED]')
    })
})

describe('write tools: advertised schemas', () => {
    it('lists all three write tools with non-read-only annotations', async () => {
        const server = createServer(() => Promise.resolve(jsonResponse({})))
        await initialize(server)
        const listed = resultOf(await request(server, 'tools/list')) as {
            tools: {
                name: string
                inputSchema: {
                    required?: string[]
                    properties?: Record<string, { type?: string }>
                }
                annotations: {
                    readOnlyHint?: boolean
                    destructiveHint?: boolean
                }
            }[]
        }

        const names = listed.tools.map((tool) => tool.name)
        expect(names).toEqual(
            expect.arrayContaining([
                'deployments.trigger',
                'deployments.rollback',
                'deployments.scale',
            ])
        )
        expect(names).not.toContain('releases.approve')
        expect(names).not.toContain('releases.reject')

        const trigger = listed.tools.find(
            (tool) => tool.name === 'deployments.trigger'
        )
        const rollback = listed.tools.find(
            (tool) => tool.name === 'deployments.rollback'
        )
        const scale = listed.tools.find(
            (tool) => tool.name === 'deployments.scale'
        )

        expect(trigger?.inputSchema.required).toEqual([
            'serviceId',
            'environmentId',
        ])
        expect(trigger?.inputSchema.properties?.approve?.type).toBe('boolean')
        expect(trigger?.inputSchema.properties?.planHash?.type).toBe('string')
        expect(trigger?.annotations.readOnlyHint).toBe(false)
        expect(trigger?.annotations.destructiveHint).toBe(true)

        expect(rollback?.inputSchema.required).toEqual([
            'releaseId',
            'targetId',
        ])
        expect(scale?.inputSchema.required).toEqual(['serviceId', 'replicas'])
        expect(scale?.inputSchema.properties?.approve?.type).toBe('boolean')
    })
})
