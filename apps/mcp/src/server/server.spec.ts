import { readFileSync } from 'node:fs'

import {
    InMemoryTransport,
    LATEST_PROTOCOL_VERSION,
    type JSONRPCMessage,
} from '@modelcontextprotocol/server'
import { afterEach, describe, expect, it } from 'vitest'

import { agentContract } from '@deployer/agent-contracts'

import { createMcpServer } from './server'

import type { FetchLikeCall } from '../client/agent-client'
import type { McpServer } from '@modelcontextprotocol/server'

const TOKEN = 'dk_spec_secret_token_1234567890'
const AGENT_URL = 'http://127.0.0.1:3114'
const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const PLAN_HASH = 'plan_hash_1234567890abcdef'

type CanonicalGatewayTool = {
    readonly name: string
    readonly procedure: 'search' | 'describe' | 'invoke'
    readonly title: string
    readonly annotations: {
        readonly readOnlyHint: boolean
        readonly destructiveHint: boolean
        readonly idempotentHint: boolean
        readonly openWorldHint: boolean
    }
}

const CANONICAL_GATEWAY_TOOLS: readonly CanonicalGatewayTool[] = [
    {
        name: 'deployer.search_capabilities',
        procedure: 'search',
        title: 'Search Deployer agent capabilities',
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
        },
    },
    {
        name: 'deployer.describe_capability',
        procedure: 'describe',
        title: 'Describe one Deployer agent capability',
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
        },
    },
    {
        name: 'deployer.invoke',
        procedure: 'invoke',
        title: 'Invoke one Deployer agent capability',
        annotations: {
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: false,
        },
    },
]

const DEPRECATED_TOOL_NAMES = [
    'metrics.summary',
    'deployer.version',
    'previews.list',
    'groups.schema',
    'groups.settings',
    'group.domains',
    'groups.domains',
    'access.audit',
    'audit.verify',
    'audit.retention',
    'databases.backups',
    'releaseSets.rollback',
] as const

const APPROVAL_DECISION_TOOL_NAMES = [
    'deployer.approve',
    'deployer.reject',
    'approve',
    'reject',
] as const

const DEPRECATED_RESOURCE_URIS = ['deployer://platform/metrics'] as const

const RESOURCE_CAPABILITY_IDS = [
    'projects.list',
    'platform.health',
    'approvals.list',
    'deployments.get',
    'releaseSets.get',
    'databases.get',
] as const

const PROMPT_CAPABILITY_IDS = [
    'deployments.trigger',
    'services.get',
    'deployments.diagnose',
    'approvals.list',
] as const

type RecordedCall = {
    readonly url: string
    readonly method: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: unknown
    readonly redirect: string | undefined
    readonly signal: AbortSignal | null
}

type FakeHandler = (
    body: unknown,
    call: RecordedCall
) => Response | Promise<Response> | undefined | Promise<Response | undefined>

type AgentFixture = {
    readonly calls: RecordedCall[]
    readonly fetchImpl: FetchLikeCall
}

function asRecord(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`Expected object, received ${typeof value}`)
    }
    return value as Record<string, unknown>
}

function asRecordOrNull(value: unknown): Record<string, unknown> | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return null
    }
    return value as Record<string, unknown>
}

function asArray(value: unknown): readonly unknown[] {
    if (!Array.isArray(value)) {
        throw new Error(`Expected array, received ${typeof value}`)
    }
    return value
}

function expectString(value: unknown): string {
    if (typeof value !== 'string') {
        throw new Error(`Expected string, received ${typeof value}`)
    }
    return value
}

function contractOpenApiMeta(route: unknown): {
    readonly operationId: string
    readonly summary: string
    readonly description: string
} {
    const orpc = asRecord(asRecord(route)['~orpc'])
    const meta = asRecord(asRecord(orpc.meta)['~openapi'])
    return {
        operationId: expectString(meta.operationId),
        summary: expectString(meta.summary),
        description: expectString(meta.description),
    }
}

function capabilityContractMeta(
    procedure: CanonicalGatewayTool['procedure']
): ReturnType<typeof contractOpenApiMeta> {
    const routes: Record<string, unknown> = asRecord(agentContract.capabilities)
    return contractOpenApiMeta(routes[procedure])
}

function agentRegistryCapabilityIds(): ReadonlySet<string> {
    const sourcePath = new URL(
        '../../../api/tier/agent/src/modules/capabilities/registry/builtin-capabilities.ts',
        import.meta.url
    )
    const source = readFileSync(sourcePath, 'utf8')
    const start = source.indexOf('export const builtinCapabilities')
    expect(start).toBeGreaterThanOrEqual(0)
    const ids = [
        ...source
            .slice(start)
            .matchAll(/^\s+id: '([a-zA-Z0-9]+\.[a-zA-Z0-9.]+)',$/gmu),
    ].map((match) => expectString(match[1]))
    expect(ids.length).toBeGreaterThan(0)
    return new Set(ids)
}

function parseBody(body: unknown): unknown {
    if (typeof body !== 'string') return body ?? null
    try {
        return JSON.parse(body) as unknown
    } catch {
        return body
    }
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function orpcErrorBody(
    code: string,
    message: string,
    statusCode: number
): unknown {
    return {
        defined: false,
        code,
        message,
        data: { statusCode, code, message, orpcCode: code },
    }
}

const CAPABILITY_SUMMARY = {
    id: 'projects.list',
    name: 'List projects',
    description: 'List the projects visible to the token',
    domain: 'project',
    category: 'inspection',
    risk: 'read',
    requiresConfirmation: false,
} as const

function capabilityDefinition(capabilityId: string): Record<string, unknown> {
    return {
        id: capabilityId,
        name: `Capability ${capabilityId}`,
        description: `Describe ${capabilityId}`,
        domain: 'deployment',
        category: 'mutation',
        keywords: ['deploy'],
        inputSchema: { type: 'object', properties: {} },
        outputSchema: null,
        requiredPermissions: ['deployments:write'],
        scope: 'project',
        risk: 'write',
        sideEffects: 'Creates a release',
        constraints: ['Requires confirmation'],
        requiresConfirmation: true,
        confirmationTtlSeconds: 300,
    }
}

function completedOutput(
    capabilityId: string,
    result: Record<string, unknown>,
    auditId = 'audit-1'
): Record<string, unknown> {
    return { status: 'completed', capabilityId, result, auditId }
}

function planOutput(capabilityId: string): Record<string, unknown> {
    return {
        status: 'plan',
        capabilityId,
        planHash: PLAN_HASH,
        expiresAt: '2026-12-21T00:05:00.000Z',
        summary: 'Deploy service-1 to production',
        risk: 'write',
        requiredPermissions: ['deployments:trigger'],
        next: 'Call deployer.invoke again with approve: true and the same planHash.',
        auditId: 'audit-plan-1',
    }
}

function defaultAgentResponse(body: unknown, call: RecordedCall): Response {
    const path = new URL(call.url).pathname
    if (call.method !== 'POST') {
        return jsonResponse(
            orpcErrorBody('METHOD_NOT_ALLOWED', 'POST required', 405),
            405
        )
    }
    const record = asRecordOrNull(body)

    if (path.endsWith('/agent/capabilities/search')) {
        const limit =
            record !== null && typeof record.limit === 'number'
                ? record.limit
                : 20
        return jsonResponse({ items: [CAPABILITY_SUMMARY], total: 1, limit })
    }

    if (path.endsWith('/agent/capabilities/describe')) {
        const capabilityId = record?.capabilityId
        if (typeof capabilityId !== 'string') {
            return jsonResponse(
                orpcErrorBody('BAD_REQUEST', 'capabilityId is required', 400),
                400
            )
        }
        return jsonResponse({
            capability: capabilityDefinition(capabilityId),
        })
    }

    if (path.endsWith('/agent/capabilities/invoke')) {
        const capabilityId = record?.capabilityId
        if (typeof capabilityId !== 'string') {
            return jsonResponse(
                orpcErrorBody('BAD_REQUEST', 'capabilityId is required', 400),
                400
            )
        }
        const args = asRecordOrNull(record?.arguments) ?? {}
        switch (capabilityId) {
            case 'projects.list':
                return jsonResponse(
                    completedOutput('projects.list', {
                        items: [{ id: 'project-1', name: 'Project One' }],
                    })
                )
            case 'platform.health':
                return jsonResponse(
                    completedOutput('platform.health', {
                        status: 'ok',
                        checks: [],
                    })
                )
            case 'approvals.list':
                return jsonResponse(
                    completedOutput('approvals.list', {
                        total: 2,
                        items: [
                            { id: 'approval-1', status: 'pending' },
                            { id: 'approval-2', status: 'pending' },
                        ],
                    })
                )
            case 'services.get': {
                const serviceId =
                    typeof args.serviceId === 'string'
                        ? args.serviceId
                        : 'service-unknown'
                return jsonResponse(
                    completedOutput('services.get', {
                        id: serviceId,
                        name: 'api',
                    })
                )
            }
            case 'deployments.get': {
                const deploymentId =
                    typeof args.deploymentId === 'string'
                        ? args.deploymentId
                        : 'deployment-unknown'
                return jsonResponse(
                    completedOutput('deployments.get', {
                        id: deploymentId,
                        status: 'deployed',
                    })
                )
            }
            case 'releaseSets.get': {
                const releaseSetId =
                    typeof args.releaseSetId === 'string'
                        ? args.releaseSetId
                        : 'release-set-unknown'
                return jsonResponse(
                    completedOutput('releaseSets.get', {
                        id: releaseSetId,
                        status: 'active',
                    })
                )
            }
            case 'databases.get': {
                const databaseId =
                    typeof args.databaseId === 'string'
                        ? args.databaseId
                        : 'database-unknown'
                return jsonResponse(
                    completedOutput('databases.get', {
                        id: databaseId,
                        status: 'ready',
                    })
                )
            }
            case 'deployments.trigger': {
                if (record?.approve === true) {
                    return jsonResponse(
                        completedOutput(
                            'deployments.trigger',
                            {
                                releaseId: 'release-1',
                                status: 'awaiting_approval',
                            },
                            'audit-complete-1'
                        )
                    )
                }
                return jsonResponse(planOutput('deployments.trigger'))
            }
            default:
                return jsonResponse(
                    orpcErrorBody(
                        'BAD_REQUEST',
                        `Unknown capability ${capabilityId}`,
                        400
                    ),
                    400
                )
        }
    }

    if (path.endsWith('/agent/workflows/inspect-project')) {
        const projectId = record?.projectId
        if (typeof projectId !== 'string') {
            return jsonResponse(
                orpcErrorBody('BAD_REQUEST', 'projectId is required', 400),
                400
            )
        }
        return jsonResponse({
            project: { id: projectId, name: 'Project One' },
            services: [],
            environments: [],
            recentDeployments: [],
            generatedAt: '2026-12-21T00:00:00.000Z',
        })
    }

    return new Response('not found', { status: 404 })
}

function createAgentFixture(handler?: FakeHandler): AgentFixture {
    const calls: RecordedCall[] = []
    const fetchImpl: FetchLikeCall = async (url, init) => {
        const body = parseBody(init.body)
        const call: RecordedCall = {
            url,
            method: init.method ?? 'GET',
            headers: Object.fromEntries(new Headers(init.headers).entries()),
            body,
            redirect: init.redirect,
            signal: init.signal ?? null,
        }
        calls.push(call)
        if (handler !== undefined) {
            const custom = await handler(body, call)
            if (custom !== undefined) return custom
        }
        return defaultAgentResponse(body, call)
    }
    return { calls, fetchImpl }
}

type RpcId = number | string

class JsonRpcCallError extends Error {
    readonly code: number
    readonly data: unknown

    constructor(code: number, message: string, data: unknown) {
        super(message)
        this.name = 'JsonRpcCallError'
        this.code = code
        this.data = data
    }
}

type PendingRequest = {
    readonly resolve: (result: unknown) => void
    readonly reject: (error: Error) => void
    readonly timer: ReturnType<typeof setTimeout>
}

type McpSession = {
    readonly initializeResult: unknown
    readonly notifications: readonly Record<string, unknown>[]
    readonly request: (
        method: string,
        params?: Record<string, unknown>
    ) => Promise<unknown>
    readonly notify: (
        method: string,
        params?: Record<string, unknown>
    ) => Promise<void>
    readonly close: () => Promise<void>
}

async function openMcpSession(
    fetchImpl: FetchLikeCall,
    options?: { readonly timeoutMs?: number }
): Promise<McpSession> {
    const server: McpServer = await createMcpServer({
        config: { agentApiUrl: AGENT_URL, token: TOKEN },
        fetchImpl,
        ...(options?.timeoutMs === undefined
            ? {}
            : { timeoutMs: options.timeoutMs }),
    })
    const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)

    const pending = new Map<RpcId, PendingRequest>()
    const notifications: Record<string, unknown>[] = []
    let closed = false

    clientTransport.onmessage = (message: JSONRPCMessage) => {
        const value = message as unknown
        if (typeof value !== 'object' || value === null) return
        const record = value as Record<string, unknown>
        if (typeof record.method === 'string' && !('id' in record)) {
            notifications.push(record)
            return
        }
        const id = record.id
        if (typeof id !== 'number' && typeof id !== 'string') return
        const entry = pending.get(id)
        if (entry === undefined) return
        pending.delete(id)
        clearTimeout(entry.timer)
        const error = asRecordOrNull(record.error)
        if (
            error !== null &&
            typeof error.code === 'number' &&
            typeof error.message === 'string'
        ) {
            entry.reject(
                new JsonRpcCallError(error.code, error.message, error.data)
            )
            return
        }
        entry.resolve(record.result)
    }
    await clientTransport.start()

    let nextId = 1
    const send = async (message: Record<string, unknown>): Promise<void> => {
        await clientTransport.send(message as unknown as JSONRPCMessage)
    }
    const request = (
        method: string,
        params?: Record<string, unknown>
    ): Promise<unknown> => {
        const id = nextId++
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                pending.delete(id)
                reject(new Error(`MCP request timed out: ${method}`))
            }, 5000)
            pending.set(id, { resolve, reject, timer })
            void send({
                jsonrpc: '2.0',
                id,
                method,
                ...(params === undefined ? {} : { params }),
            }).catch((error: unknown) => {
                clearTimeout(timer)
                pending.delete(id)
                reject(
                    error instanceof Error ? error : new Error(String(error))
                )
            })
        })
    }
    const notify = async (
        method: string,
        params?: Record<string, unknown>
    ): Promise<void> => {
        await send({
            jsonrpc: '2.0',
            method,
            ...(params === undefined ? {} : { params }),
        })
    }

    const initializeResult = await request('initialize', {
        protocolVersion: LATEST_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'spec', version: '1.0.0' },
    })
    await notify('notifications/initialized')

    const close = async (): Promise<void> => {
        if (closed) return
        closed = true
        for (const [id, entry] of pending) {
            clearTimeout(entry.timer)
            pending.delete(id)
            entry.reject(new Error('MCP session closed'))
        }
        await clientTransport.close().catch(() => undefined)
        await server.close().catch(() => undefined)
    }

    return {
        initializeResult,
        notifications,
        request,
        notify,
        close,
    }
}

const sessions: McpSession[] = []

afterEach(async () => {
    await Promise.all(sessions.splice(0).map((session) => session.close()))
})

async function startSession(
    fixture: AgentFixture,
    options?: { readonly timeoutMs?: number }
): Promise<McpSession> {
    const session = await openMcpSession(fixture.fetchImpl, options)
    sessions.push(session)
    return session
}

function callTool(
    session: McpSession,
    name: string,
    args: Record<string, unknown>
): Promise<unknown> {
    return session.request('tools/call', { name, arguments: args })
}

function toolText(result: unknown): string {
    const content = asArray(asRecord(result).content)
    const first = asRecord(content[0])
    expect(first.type).toBe('text')
    return expectString(first.text)
}

function expectToolError(
    result: unknown,
    expectedMessage: string,
    forbidden: readonly string[]
): string {
    const record = asRecord(result)
    expect(record.isError).toBe(true)
    expect(record.structuredContent).toBeUndefined()
    const text = toolText(result)
    expect(text).toContain(expectedMessage)
    for (const value of forbidden) {
        expect(text).not.toContain(value)
    }
    return text
}

function expectStructuredResult(result: unknown): Record<string, unknown> {
    const record = asRecord(result)
    expect(record.isError).not.toBe(true)
    const structured = asRecord(record.structuredContent)
    const parsed: unknown = JSON.parse(toolText(result))
    expect(parsed).toEqual(structured)
    return structured
}

async function readResource(
    session: McpSession,
    uri: string
): Promise<{ readonly text: string }> {
    const value = await session.request('resources/read', { uri })
    const contents = asArray(asRecord(value).contents)
    expect(contents).toHaveLength(1)
    const first = asRecord(contents[0])
    expect(first.uri).toBe(uri)
    expect(first.mimeType).toBe('application/json')
    return { text: expectString(first.text) }
}

function promptText(value: unknown): string {
    const messages = asArray(asRecord(value).messages)
    expect(messages).toHaveLength(1)
    const message = asRecord(messages[0])
    expect(message.role).toBe('user')
    const content = asRecord(message.content)
    expect(content.type).toBe('text')
    return expectString(content.text)
}

async function expectJsonRpcError(
    action: () => Promise<unknown>
): Promise<JsonRpcCallError> {
    let caught: unknown
    try {
        await action()
    } catch (error) {
        caught = error
    }
    expect(caught).toBeInstanceOf(JsonRpcCallError)
    if (!(caught instanceof JsonRpcCallError)) {
        throw new Error('Expected JsonRpcCallError')
    }
    return caught
}

describe('MCP server integration', () => {
    it('initializes, answers ping and advertises exactly the three gateway tools', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const init = asRecord(session.initializeResult)
        expect(init.protocolVersion).toBe(LATEST_PROTOCOL_VERSION)
        expect(init.serverInfo).toEqual({
            name: 'deployer-mcp',
            version: '0.3.0',
        })
        const capabilities = asRecord(init.capabilities)
        expect(capabilities.tools).toBeTruthy()
        expect(capabilities.resources).toBeTruthy()
        expect(capabilities.prompts).toBeTruthy()

        expect(await session.request('ping')).toEqual({})

        const tools = asArray(
            asRecord(await session.request('tools/list')).tools
        ).map((tool) => asRecord(tool))
        expect(tools).toHaveLength(CANONICAL_GATEWAY_TOOLS.length)
        const toolsByName = new Map(
            tools.map((tool) => [expectString(tool.name), tool])
        )
        expect([...toolsByName.keys()].sort()).toEqual(
            CANONICAL_GATEWAY_TOOLS.map((tool) => tool.name).sort()
        )

        const expectedProperties: Record<string, readonly string[]> = {
            'deployer.search_capabilities': [
                'query',
                'domain',
                'category',
                'keywords',
                'limit',
            ],
            'deployer.describe_capability': ['capabilityId'],
            'deployer.invoke': [
                'capabilityId',
                'arguments',
                'approve',
                'planHash',
            ],
        }

        for (const expected of CANONICAL_GATEWAY_TOOLS) {
            const tool = toolsByName.get(expected.name)
            expect(tool).toBeDefined()
            if (tool === undefined) continue
            const meta = capabilityContractMeta(expected.procedure)
            expect(meta.operationId).toBe(expected.name)
            expect(tool.title).toBe(expected.title)
            expect(tool.title).toBe(meta.summary)
            expect(tool.description).toBe(meta.description)
            expect(tool.annotations).toEqual(expected.annotations)
            const inputSchema = asRecord(tool.inputSchema)
            expect(inputSchema.type).toBe('object')
            const properties = asRecord(inputSchema.properties)
            expect(Object.keys(properties).sort()).toEqual(
                [...(expectedProperties[expected.name] ?? [])].sort()
            )
        }

        const invokeProperties = asRecord(
            asRecord(
                asRecord(toolsByName.get('deployer.invoke')?.inputSchema)
                    .properties
            )
        )
        expect(asRecord(invokeProperties.approve).type).toBe('boolean')
        const planHashSchema = asRecord(invokeProperties.planHash)
        expect(planHashSchema.type).toBe('string')
        expect(planHashSchema.minLength).toBe(16)
        expect(planHashSchema.maxLength).toBe(128)

        for (const name of [
            'runtime.call',
            'runtime.info',
            'deployer.diagnose_deployment',
            'deployer.inspect_project',
        ]) {
            expect(tools.map((tool) => expectString(tool.name))).not.toContain(
                name
            )
        }
        expect(fixture.calls).toHaveLength(0)
    })

    it('searches capabilities through the fake Agent API with safe headers and structured output', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const result = await callTool(session, 'deployer.search_capabilities', {
            query: 'deploy',
            domain: 'deployment',
            category: 'mutation',
            keywords: ['api'],
            limit: 5,
        })
        const output = expectStructuredResult(result)
        expect(output.items).toHaveLength(1)
        expect(output.total).toBe(1)
        expect(output.limit).toBe(5)

        expect(fixture.calls).toHaveLength(1)
        const call = fixture.calls[0]
        expect(call).toBeDefined()
        if (call === undefined) return
        expect(call.url).toBe(`${AGENT_URL}/agent/capabilities/search`)
        expect(call.method).toBe('POST')
        expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`)
        expect(call.headers['x-api-key']).toBe(TOKEN)
        expect(call.headers['user-agent']).toBe('deployer-mcp/0.3.0')
        expect(call.redirect).toBe('error')
        expect(call.signal).toBeInstanceOf(AbortSignal)
        expect(call.body).toEqual({
            query: 'deploy',
            domain: 'deployment',
            category: 'mutation',
            keywords: ['api'],
            limit: 5,
        })
        expect(JSON.stringify(result)).not.toContain(TOKEN)
    })

    it('describes one capability and invokes a read capability with matching text and structured output', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const described = await callTool(
            session,
            'deployer.describe_capability',
            {
                capabilityId: 'deployments.trigger',
            }
        )
        const describeOutput = expectStructuredResult(described)
        const capability = asRecord(describeOutput.capability)
        expect(capability.id).toBe('deployments.trigger')
        expect(capability.requiresConfirmation).toBe(true)
        expect(fixture.calls).toHaveLength(1)
        expect(fixture.calls[0]?.url).toBe(
            `${AGENT_URL}/agent/capabilities/describe`
        )
        expect(fixture.calls[0]?.body).toEqual({
            capabilityId: 'deployments.trigger',
        })

        const invoked = await callTool(session, 'deployer.invoke', {
            capabilityId: 'projects.list',
            arguments: {},
        })
        const invokeOutput = expectStructuredResult(invoked)
        expect(invokeOutput).toEqual({
            status: 'completed',
            capabilityId: 'projects.list',
            result: {
                items: [{ id: 'project-1', name: 'Project One' }],
            },
            auditId: 'audit-1',
        })
        expect(fixture.calls).toHaveLength(2)
        expect(fixture.calls[1]?.url).toBe(
            `${AGENT_URL}/agent/capabilities/invoke`
        )
        expect(fixture.calls[1]?.body).toEqual({
            capabilityId: 'projects.list',
            arguments: {},
        })
        expect(JSON.stringify([described, invoked])).not.toContain(TOKEN)
    })

    it('passes two-phase plan and approve arguments through unchanged without a local plan store', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)
        const args = { serviceId: 'service-1', environmentId: 'production' }

        const first = await callTool(session, 'deployer.invoke', {
            capabilityId: 'deployments.trigger',
            arguments: args,
        })
        const plan = expectStructuredResult(first)
        expect(plan.status).toBe('plan')
        expect(plan.capabilityId).toBe('deployments.trigger')
        expect(plan.planHash).toBe(PLAN_HASH)
        expect(plan.summary).toContain('Deploy')
        expect(plan.next).toContain('approve: true')
        expect(plan.risk).toBe('write')
        expect(plan.requiredPermissions).toEqual(['deployments:trigger'])
        expect(fixture.calls[0]?.body).toEqual({
            capabilityId: 'deployments.trigger',
            arguments: args,
        })

        const second = await callTool(session, 'deployer.invoke', {
            capabilityId: 'deployments.trigger',
            arguments: args,
            approve: true,
            planHash: PLAN_HASH,
        })
        const completed = expectStructuredResult(second)
        expect(completed.status).toBe('completed')
        expect(completed.capabilityId).toBe('deployments.trigger')
        expect(completed.result).toEqual({
            releaseId: 'release-1',
            status: 'awaiting_approval',
        })
        expect(completed.auditId).toBe('audit-complete-1')
        expect(fixture.calls).toHaveLength(2)
        expect(fixture.calls[1]?.body).toEqual({
            capabilityId: 'deployments.trigger',
            arguments: args,
            approve: true,
            planHash: PLAN_HASH,
        })

        const third = await callTool(session, 'deployer.invoke', {
            capabilityId: 'deployments.trigger',
            arguments: args,
            planHash: PLAN_HASH,
        })
        const thirdOutput = expectStructuredResult(third)
        expect(thirdOutput.status).toBe('plan')
        expect(fixture.calls[2]?.body).toEqual({
            capabilityId: 'deployments.trigger',
            arguments: args,
            planHash: PLAN_HASH,
        })

        const arbitraryHash = 'arbitrary_plan_hash_1234567890'
        const fourth = await callTool(session, 'deployer.invoke', {
            capabilityId: 'deployments.trigger',
            arguments: args,
            approve: true,
            planHash: arbitraryHash,
        })
        const fourthOutput = expectStructuredResult(fourth)
        expect(fourthOutput.status).toBe('completed')
        expect(fixture.calls[3]?.body).toEqual({
            capabilityId: 'deployments.trigger',
            arguments: args,
            approve: true,
            planHash: arbitraryHash,
        })
        expect(JSON.stringify([first, second, third, fourth])).not.toContain(
            TOKEN
        )
    })

    it('surfaces invalid arguments as safe tool errors and unknown tools as JSON-RPC errors', async () => {
        const upstreamMessage = `Invalid capability arguments; Authorization: Bearer ${TOKEN}; secret=upstream-secret-value`
        const fixture = createAgentFixture((_body, call) => {
            if (call.url.endsWith('/agent/capabilities/invoke')) {
                return jsonResponse(
                    orpcErrorBody('BAD_REQUEST', upstreamMessage, 400),
                    400
                )
            }
            return undefined
        })
        const session = await startSession(fixture)

        const missingId = await callTool(session, 'deployer.invoke', {
            arguments: {},
        })
        expectToolError(
            missingId,
            'The Deployer Agent API refused the request (400).',
            [
                TOKEN,
                'upstream-secret-value',
                'Invalid capability arguments',
                'Authorization',
            ]
        )
        expect(JSON.stringify(missingId)).not.toContain(TOKEN)

        const wrongType = await callTool(session, 'deployer.invoke', {
            capabilityId: 123,
            arguments: {},
        })
        expectToolError(
            wrongType,
            'The Deployer Agent API refused the request (400).',
            [TOKEN, 'upstream-secret-value', 'Invalid capability arguments']
        )
        expect(fixture.calls).toHaveLength(2)

        const unknownTool = await expectJsonRpcError(() =>
            callTool(session, 'deployer.approve', {
                capabilityId: 'projects.list',
            })
        )
        expect(unknownTool.code).toBe(-32602)
        expect(unknownTool.message).toContain('Tool deployer.approve not found')
        expect(unknownTool.message).not.toContain(TOKEN)
        expect(fixture.calls).toHaveLength(2)
        expect(await session.request('ping')).toEqual({})
    })

    it('maps upstream 401 responses to a fixed safe tool error without echoing the body or token', async () => {
        const fixture = createAgentFixture((_body, call) => {
            if (call.url.endsWith('/agent/capabilities/invoke')) {
                return new Response(
                    `Unauthorized: token ${TOKEN} x-api-key: ${TOKEN} upstream-secret-body`,
                    { status: 401 }
                )
            }
            return undefined
        })
        const session = await startSession(fixture)

        const result = await callTool(session, 'deployer.invoke', {
            capabilityId: 'projects.list',
            arguments: {},
        })
        expectToolError(
            result,
            'The Deployer Agent API rejected the credential (401). Check DEPLOYER_API_TOKEN.',
            [TOKEN, 'upstream-secret-body', 'Unauthorized', 'x-api-key']
        )
        expect(JSON.stringify(result)).not.toContain(TOKEN)
    })

    it('maps network failures and timeouts to fixed safe tool errors', async () => {
        const networkFixture = createAgentFixture((_body, call) => {
            if (call.url.endsWith('/agent/capabilities/invoke')) {
                throw new Error(`ECONNREFUSED ${TOKEN} upstream-secret`)
            }
            return undefined
        })
        const networkSession = await startSession(networkFixture)
        const networkResult = await callTool(
            networkSession,
            'deployer.invoke',
            {
                capabilityId: 'projects.list',
                arguments: {},
            }
        )
        expectToolError(
            networkResult,
            'Could not reach the Deployer Agent API. Check DEPLOYER_AGENT_API_URL and that the Agent API is running.',
            [TOKEN, 'ECONNREFUSED', 'upstream-secret']
        )
        expect(JSON.stringify(networkResult)).not.toContain(TOKEN)

        const timeoutFixture = createAgentFixture((_body, call) => {
            if (call.url.endsWith('/agent/capabilities/invoke')) {
                return new Promise<Response>((_resolve, reject) => {
                    const signal = call.signal
                    if (signal === null) {
                        reject(new Error('missing abort signal'))
                        return
                    }
                    const fail = (): void => {
                        reject(new Error(`timed out ${TOKEN}`))
                    }
                    if (signal.aborted) {
                        fail()
                        return
                    }
                    signal.addEventListener('abort', fail, { once: true })
                })
            }
            return undefined
        })
        const timeoutSession = await startSession(timeoutFixture, {
            timeoutMs: 25,
        })
        const timeoutResult = await callTool(
            timeoutSession,
            'deployer.invoke',
            {
                capabilityId: 'projects.list',
                arguments: {},
            }
        )
        expectToolError(
            timeoutResult,
            'The Deployer Agent API did not answer before the timeout.',
            [TOKEN, 'timed out', 'missing abort signal']
        )
        expect(JSON.stringify(timeoutResult)).not.toContain(TOKEN)
    })

    it('lists only the four static resources and four resource templates', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const resources = asArray(
            asRecord(await session.request('resources/list')).resources
        ).map((resource) => asRecord(resource))
        expect(resources).toHaveLength(4)
        expect(
            resources.map((resource) => expectString(resource.uri)).sort()
        ).toEqual(
            [
                'deployer://approvals',
                'deployer://platform/health',
                'deployer://projects',
                'deployer://tools',
            ].sort()
        )
        expect(
            resources.some((resource) =>
                expectString(resource.uri).includes('metrics')
            )
        ).toBe(false)
        for (const resource of resources) {
            expect(resource.mimeType).toBe('application/json')
        }

        const templates = asArray(
            asRecord(await session.request('resources/templates/list'))
                .resourceTemplates
        ).map((template) => asRecord(template))
        expect(templates).toHaveLength(4)
        expect(
            templates
                .map((template) => expectString(template.uriTemplate))
                .sort()
        ).toEqual(
            [
                'deployer://projects/{projectId}',
                'deployer://releases/{releaseId}',
                'deployer://release-sets/{releaseSetId}',
                'deployer://databases/{databaseId}',
            ].sort()
        )
        expect(fixture.calls).toHaveLength(0)
    })

    it('reads every resource through the expected Agent API request', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const projects = await readResource(session, 'deployer://projects')
        expect(fixture.calls).toHaveLength(1)
        expect(fixture.calls[0]?.url).toBe(
            `${AGENT_URL}/agent/capabilities/invoke`
        )
        expect(fixture.calls[0]?.body).toEqual({
            capabilityId: 'projects.list',
            arguments: {},
        })
        const projectsJson: unknown = JSON.parse(projects.text)
        expect(projectsJson).toEqual({
            items: [{ id: 'project-1', name: 'Project One' }],
        })

        const health = await readResource(session, 'deployer://platform/health')
        expect(fixture.calls[1]?.body).toEqual({
            capabilityId: 'platform.health',
            arguments: {},
        })
        const healthJson: unknown = JSON.parse(health.text)
        expect(healthJson).toEqual({ status: 'ok', checks: [] })

        const approvals = await readResource(session, 'deployer://approvals')
        expect(fixture.calls[2]?.body).toEqual({
            capabilityId: 'approvals.list',
            arguments: {},
        })
        const approvalsJson: unknown = JSON.parse(approvals.text)
        expect(approvalsJson).toEqual({
            total: 2,
            items: [
                { id: 'approval-1', status: 'pending' },
                { id: 'approval-2', status: 'pending' },
            ],
        })

        const callsBeforeTools = fixture.calls.length
        const toolsResource = await readResource(session, 'deployer://tools')
        expect(fixture.calls).toHaveLength(callsBeforeTools)
        const toolsJson = asArray(JSON.parse(toolsResource.text)).map((tool) =>
            asRecord(tool)
        )
        expect(toolsJson).toHaveLength(CANONICAL_GATEWAY_TOOLS.length)
        for (const expected of CANONICAL_GATEWAY_TOOLS) {
            const entry = toolsJson.find((tool) => tool.name === expected.name)
            expect(entry).toBeDefined()
            if (entry === undefined) continue
            const meta = capabilityContractMeta(expected.procedure)
            expect(entry.title).toBe(expected.title)
            expect(entry.description).toBe(meta.description)
            expect(entry.annotations).toEqual(expected.annotations)
        }

        const project = await readResource(
            session,
            `deployer://projects/${PROJECT_ID}`
        )
        expect(fixture.calls[3]?.url).toBe(
            `${AGENT_URL}/agent/workflows/inspect-project`
        )
        expect(fixture.calls[3]?.body).toEqual({ projectId: PROJECT_ID })
        const projectJson: unknown = JSON.parse(project.text)
        expect(projectJson).toEqual({
            project: { id: PROJECT_ID, name: 'Project One' },
            services: [],
            environments: [],
            recentDeployments: [],
            generatedAt: '2026-12-21T00:00:00.000Z',
        })

        const release = await readResource(
            session,
            'deployer://releases/release-42'
        )
        expect(fixture.calls[4]?.body).toEqual({
            capabilityId: 'deployments.get',
            arguments: { deploymentId: 'release-42' },
        })
        const releaseJson: unknown = JSON.parse(release.text)
        expect(releaseJson).toEqual({ id: 'release-42', status: 'deployed' })

        const releaseSet = await readResource(
            session,
            'deployer://release-sets/release-set-9'
        )
        expect(fixture.calls[5]?.body).toEqual({
            capabilityId: 'releaseSets.get',
            arguments: { releaseSetId: 'release-set-9' },
        })
        const releaseSetJson: unknown = JSON.parse(releaseSet.text)
        expect(releaseSetJson).toEqual({
            id: 'release-set-9',
            status: 'active',
        })

        const database = await readResource(
            session,
            'deployer://databases/db-7'
        )
        expect(fixture.calls[6]?.body).toEqual({
            capabilityId: 'databases.get',
            arguments: { databaseId: 'db-7' },
        })
        const databaseJson: unknown = JSON.parse(database.text)
        expect(databaseJson).toEqual({ id: 'db-7', status: 'ready' })

        expect(
            JSON.stringify([
                projects,
                health,
                approvals,
                toolsResource,
                project,
                release,
                releaseSet,
                database,
            ])
        ).not.toContain(TOKEN)
    })

    it('returns a safe MCP error when a resource read fails upstream', async () => {
        const fixture = createAgentFixture((_body, call) => {
            if (call.url.endsWith('/agent/capabilities/invoke')) {
                return new Response(
                    `Forbidden: ${TOKEN} Authorization: Bearer ${TOKEN} upstream-secret`,
                    { status: 403 }
                )
            }
            return undefined
        })
        const session = await startSession(fixture)

        const error = await expectJsonRpcError(() =>
            session.request('resources/read', { uri: 'deployer://projects' })
        )
        expect(error.message).toContain(
            'The Deployer Agent API refused this request (403)'
        )
        expect(error.message).not.toContain(TOKEN)
        expect(error.message).not.toContain('upstream-secret')
        expect(JSON.stringify(error)).not.toContain(TOKEN)
        expect(JSON.stringify(error.data)).not.toContain(TOKEN)
    })

    it('backs every resource and prompt capability id with the real Agent capability registry', () => {
        const registryIds = agentRegistryCapabilityIds()
        for (const capabilityId of [
            ...RESOURCE_CAPABILITY_IDS,
            ...PROMPT_CAPABILITY_IDS,
        ]) {
            expect(
                registryIds.has(capabilityId),
                `${capabilityId} must be an allowlisted Agent capability`
            ).toBe(true)
        }
        expect(
            contractOpenApiMeta(agentContract.workflows.inspectProject)
                .operationId
        ).toBe('deployer.inspect_project')
    })

    it('rejects every deprecated tool and resource name, including the deprecated metrics resource', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const toolNames = asArray(
            asRecord(await session.request('tools/list')).tools
        ).map((tool) => expectString(asRecord(tool).name))
        const resourceUris = asArray(
            asRecord(await session.request('resources/list')).resources
        ).map((resource) => expectString(asRecord(resource).uri))
        const templateUris = asArray(
            asRecord(await session.request('resources/templates/list'))
                .resourceTemplates
        ).map((template) => expectString(asRecord(template).uriTemplate))
        const promptNames = asArray(
            asRecord(await session.request('prompts/list')).prompts
        ).map((prompt) => expectString(asRecord(prompt).name))
        const toolsResource = await readResource(session, 'deployer://tools')

        for (const forbidden of [
            ...DEPRECATED_TOOL_NAMES,
            ...APPROVAL_DECISION_TOOL_NAMES,
        ]) {
            expect(toolNames).not.toContain(forbidden)
            expect(toolsResource.text).not.toContain(`"${forbidden}"`)
            const error = await expectJsonRpcError(() =>
                callTool(session, forbidden, {})
            )
            expect(error.code).toBe(-32602)
        }
        for (const resourceUri of DEPRECATED_RESOURCE_URIS) {
            expect(resourceUris).not.toContain(resourceUri)
            expect(templateUris).not.toContain(resourceUri)
            expect(
                [...resourceUris, ...templateUris, ...promptNames].some(
                    (name) => name.includes('metrics')
                )
            ).toBe(false)
            const error = await expectJsonRpcError(() =>
                session.request('resources/read', { uri: resourceUri })
            )
            expect(error.code).toBeLessThan(0)
        }
        expect(fixture.calls).toHaveLength(0)
    })

    it('lists the three guided prompts with their argument schemas', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const prompts = asArray(
            asRecord(await session.request('prompts/list')).prompts
        ).map((prompt) => asRecord(prompt))
        expect(
            prompts.map((prompt) => expectString(prompt.name)).sort()
        ).toEqual(
            ['deploy-service', 'diagnose-release', 'review-approvals'].sort()
        )
        expect(prompts).toHaveLength(3)
        expect(
            prompts.some((prompt) =>
                expectString(prompt.name).includes('runtime')
            )
        ).toBe(false)

        const deploy = prompts.find(
            (prompt) => prompt.name === 'deploy-service'
        )
        expect(deploy).toBeDefined()
        if (deploy !== undefined) {
            const args = asArray(deploy.arguments).map((arg) => asRecord(arg))
            expect(args).toHaveLength(2)
            const serviceId = args.find((arg) => arg.name === 'serviceId')
            const environment = args.find((arg) => arg.name === 'environment')
            expect(serviceId?.required).toBe(true)
            expect(environment?.required).toBe(false)
        }

        const diagnose = prompts.find(
            (prompt) => prompt.name === 'diagnose-release'
        )
        expect(diagnose).toBeDefined()
        if (diagnose !== undefined) {
            const args = asArray(diagnose.arguments).map((arg) => asRecord(arg))
            expect(args).toHaveLength(1)
            expect(args[0]?.name).toBe('releaseId')
            expect(args[0]?.required).toBe(true)
        }

        const review = prompts.find(
            (prompt) => prompt.name === 'review-approvals'
        )
        expect(review).toBeDefined()
        if (review !== undefined) {
            expect(asArray(review.arguments)).toHaveLength(0)
        }
        expect(fixture.calls).toHaveLength(0)
    })

    it('renders deploy-service with the plan and approval guidance', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const result = await session.request('prompts/get', {
            name: 'deploy-service',
            arguments: { serviceId: 'service-1', environment: 'staging' },
        })
        const text = promptText(result)
        for (const expected of [
            'describe_capability',
            'deployments.trigger',
            'deployer.invoke',
            'approve',
            'planHash',
            'operator',
            'confirm',
            'awaiting_approval',
            'domain/runtime approval',
            'never be auto-approved',
            'dashboard',
            'api',
            'staging',
        ]) {
            expect(text).toContain(expected)
        }
        expect(text).not.toContain(TOKEN)
        expect(fixture.calls).toHaveLength(1)
        expect(fixture.calls[0]?.url).toBe(
            `${AGENT_URL}/agent/capabilities/invoke`
        )
        expect(fixture.calls[0]?.body).toEqual({
            capabilityId: 'services.get',
            arguments: { serviceId: 'service-1' },
        })

        const defaultEnv = await session.request('prompts/get', {
            name: 'deploy-service',
            arguments: { serviceId: 'service-1' },
        })
        const defaultText = promptText(defaultEnv)
        expect(defaultText).toContain('default production environment')
        expect(defaultText).not.toContain(TOKEN)
    })

    it('renders diagnose-release as a read-only deployment diagnosis prompt', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const result = await session.request('prompts/get', {
            name: 'diagnose-release',
            arguments: { releaseId: 'release-42' },
        })
        const text = promptText(result)
        expect(text).toContain('deployments.diagnose')
        expect(text).toContain('deploymentId')
        expect(text).toContain('release-42')
        expect(text).toContain('deterministic diagnosis rules')
        expect(text.toLowerCase()).toContain('read-only')
        expect(text).not.toContain('workflows.diagnoseDeployment')
        expect(text).not.toContain('diagnosis workflow')
        expect(text).not.toContain(TOKEN)
        expect(fixture.calls).toHaveLength(0)
    })

    it('renders review-approvals from approvals.list without approving or rejecting', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const result = await session.request('prompts/get', {
            name: 'review-approvals',
            arguments: {},
        })
        const text = promptText(result)
        expect(text).toContain('2 pending approval(s)')
        expect(text).toContain('approval-1')
        expect(text).toContain('approval-2')
        expect(text).toMatch(/do not approve or reject/iu)
        expect(text).toContain('no approve or reject tool')
        expect(text).not.toContain(TOKEN)
        expect(fixture.calls).toHaveLength(1)
        expect(fixture.calls[0]?.body).toEqual({
            capabilityId: 'approvals.list',
            arguments: {},
        })
    })

    it('redacts upstream failures raised while rendering review-approvals', async () => {
        const fixture = createAgentFixture((_body, call) => {
            if (call.url.endsWith('/agent/capabilities/invoke')) {
                return new Response(
                    `Failed: ${TOKEN} Authorization: Bearer ${TOKEN} upstream-secret`,
                    { status: 500 }
                )
            }
            return undefined
        })
        const session = await startSession(fixture)

        const error = await expectJsonRpcError(() =>
            session.request('prompts/get', {
                name: 'review-approvals',
                arguments: {},
            })
        )
        expect(error.message).toContain('The Deployer Agent API failed (500)')
        expect(error.message).not.toContain(TOKEN)
        expect(error.message).not.toContain('upstream-secret')
        expect(JSON.stringify(error)).not.toContain(TOKEN)
        expect(fixture.calls).toHaveLength(1)
    })

    it('never exposes the configured token in any tool, resource or prompt response', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const responses: unknown[] = [
            await callTool(session, 'deployer.search_capabilities', {
                query: 'deploy',
            }),
            await callTool(session, 'deployer.describe_capability', {
                capabilityId: 'deployments.trigger',
            }),
            await callTool(session, 'deployer.invoke', {
                capabilityId: 'projects.list',
                arguments: {},
            }),
            await session.request('resources/read', {
                uri: 'deployer://projects',
            }),
            await session.request('resources/read', {
                uri: 'deployer://tools',
            }),
            await session.request('prompts/get', {
                name: 'deploy-service',
                arguments: { serviceId: 'service-1' },
            }),
            await session.request('prompts/get', {
                name: 'review-approvals',
                arguments: {},
            }),
        ]
        for (const response of responses) {
            expect(JSON.stringify(response)).not.toContain(TOKEN)
        }
    })

    it('does not expose runtime or workflow tools, resources or prompts', async () => {
        const fixture = createAgentFixture()
        const session = await startSession(fixture)

        const toolNames = asArray(
            asRecord(await session.request('tools/list')).tools
        ).map((tool) => expectString(asRecord(tool).name))
        expect(toolNames).toHaveLength(3)
        for (const forbidden of [
            'runtime.call',
            'runtime.info',
            'deployer.diagnose_deployment',
            'deployer.inspect_project',
        ]) {
            expect(toolNames).not.toContain(forbidden)
        }

        const resourceUris = asArray(
            asRecord(await session.request('resources/list')).resources
        ).map((resource) => expectString(asRecord(resource).uri))
        const templateUris = asArray(
            asRecord(await session.request('resources/templates/list'))
                .resourceTemplates
        ).map((template) => expectString(asRecord(template).uriTemplate))
        const promptNames = asArray(
            asRecord(await session.request('prompts/list')).prompts
        ).map((prompt) => expectString(asRecord(prompt).name))

        expect(
            [...resourceUris, ...templateUris, ...promptNames].some((name) =>
                /runtime/iu.test(name)
            )
        ).toBe(false)

        const toolsResource = await readResource(session, 'deployer://tools')
        expect(toolsResource.text).not.toContain('runtime.call')
        expect(toolsResource.text).not.toContain('runtime.info')

        for (const name of ['runtime.call', 'runtime.info']) {
            const error = await expectJsonRpcError(() =>
                callTool(session, name, {})
            )
            expect(error.code).toBe(-32602)
        }
        const resourceError = await expectJsonRpcError(() =>
            session.request('resources/read', {
                uri: 'deployer://runtime/info',
            })
        )
        expect(resourceError.code).toBeLessThan(0)
        const promptError = await expectJsonRpcError(() =>
            session.request('prompts/get', {
                name: 'runtime-info',
                arguments: {},
            })
        )
        expect(promptError.code).toBeLessThan(0)
        expect(fixture.calls).toHaveLength(0)
    })
})
