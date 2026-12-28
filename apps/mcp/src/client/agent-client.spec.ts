import { describe, expect, it } from 'vitest'

import {
    DEFAULT_AGENT_TIMEOUT_MS,
    buildAgentHeaders,
    createAgentClient,
    resolveAgentTimeoutMs,
    splitAgentApiUrl,
} from './agent-client'

import type { FetchLikeCall } from './agent-client'

const TOKEN = 'dk_spec_secret_token_1234567890'
const PLAIN_TOKEN = 'plain-spec-token-1234567890'

type RecordedCall = {
    readonly url: string
    readonly method: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: unknown
    readonly redirect: string | undefined
    readonly signal: AbortSignal | null | undefined
}

function asRecord(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`Expected object, received ${typeof value}`)
    }
    return value as Record<string, unknown>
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

function recordFetch(
    handler: (url: string, init: RequestInit) => Response | Promise<Response>
): { readonly calls: RecordedCall[]; readonly fetchImpl: FetchLikeCall } {
    const calls: RecordedCall[] = []
    const fetchImpl: FetchLikeCall = async (url, init) => {
        const call: RecordedCall = {
            url,
            method: init.method ?? 'GET',
            headers: Object.fromEntries(new Headers(init.headers).entries()),
            body: parseBody(init.body),
            redirect: init.redirect,
            signal: init.signal,
        }
        calls.push(call)
        return handler(url, init)
    }
    return { calls, fetchImpl }
}

const SEARCH_OUTPUT = { items: [], total: 0, limit: 20 }

async function captureError(action: () => Promise<unknown>): Promise<Error> {
    let caught: unknown
    try {
        await action()
    } catch (error) {
        caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    if (!(caught instanceof Error)) throw new Error('Expected rejection')
    return caught
}

function errorDetails(error: Error): {
    readonly code: unknown
    readonly data: Record<string, unknown>
} {
    const candidate = error as Error & {
        readonly code?: unknown
        readonly data?: unknown
    }
    return { code: candidate.code, data: asRecord(candidate.data) }
}

describe('agent client helpers', () => {
    it('builds bearer, user-agent and x-api-key headers only for dk_ tokens', () => {
        const apiKeyHeaders = buildAgentHeaders(TOKEN)
        expect(apiKeyHeaders).toEqual({
            accept: 'application/json',
            authorization: `Bearer ${TOKEN}`,
            'user-agent': 'deployer-mcp/0.3.0',
            'x-api-key': TOKEN,
        })

        const bearerHeaders = buildAgentHeaders(PLAIN_TOKEN)
        expect(bearerHeaders).toEqual({
            accept: 'application/json',
            authorization: `Bearer ${PLAIN_TOKEN}`,
            'user-agent': 'deployer-mcp/0.3.0',
        })
        expect(bearerHeaders['x-api-key']).toBeUndefined()
    })

    it('splits origin and base path without duplicating agent', () => {
        expect(splitAgentApiUrl('https://agent.example.com/base/')).toEqual({
            origin: 'https://agent.example.com',
            basePath: '/base',
        })
        expect(splitAgentApiUrl('https://agent.example.com')).toEqual({
            origin: 'https://agent.example.com',
            basePath: '/',
        })
        expect(splitAgentApiUrl('http://127.0.0.1:3114/')).toEqual({
            origin: 'http://127.0.0.1:3114',
            basePath: '/',
        })
    })

    it('resolves bounded timeouts', () => {
        expect(DEFAULT_AGENT_TIMEOUT_MS).toBe(30_000)
        expect(resolveAgentTimeoutMs()).toBe(DEFAULT_AGENT_TIMEOUT_MS)
        expect(resolveAgentTimeoutMs(-1)).toBe(DEFAULT_AGENT_TIMEOUT_MS)
        expect(resolveAgentTimeoutMs(Number.NaN)).toBe(DEFAULT_AGENT_TIMEOUT_MS)
        expect(resolveAgentTimeoutMs(50)).toBe(50)
        expect(resolveAgentTimeoutMs(1_000_000)).toBe(300_000)
    })
})

describe('createAgentClient', () => {
    it('calls the base-path Agent API with bearer, x-api-key, redirect error and an abort signal', async () => {
        const { calls, fetchImpl } = recordFetch(() =>
            jsonResponse(SEARCH_OUTPUT)
        )
        const client = createAgentClient({
            agentApiUrl: 'https://agent.example.com/base/',
            token: TOKEN,
            fetchImpl,
        })

        const output = await client.capabilities.search({ query: 'deploy' })
        expect(output).toEqual(SEARCH_OUTPUT)
        expect(calls).toHaveLength(1)
        const call = calls[0]
        expect(call).toBeDefined()
        if (call === undefined) return
        expect(call.url).toBe(
            'https://agent.example.com/base/agent/capabilities/search'
        )
        expect(call.url).not.toContain('/agent/agent')
        expect(call.method).toBe('POST')
        expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`)
        expect(call.headers['x-api-key']).toBe(TOKEN)
        expect(call.headers.accept).toBe('application/json')
        expect(call.headers['user-agent']).toBe('deployer-mcp/0.3.0')
        expect(call.redirect).toBe('error')
        expect(call.signal).toBeInstanceOf(AbortSignal)
        expect(call.body).toEqual({ query: 'deploy' })
    })

    it('omits x-api-key for non-dk tokens and uses the root API path', async () => {
        const { calls, fetchImpl } = recordFetch(() =>
            jsonResponse(SEARCH_OUTPUT)
        )
        const client = createAgentClient({
            agentApiUrl: 'https://agent.example.com',
            token: PLAIN_TOKEN,
            fetchImpl,
        })

        await client.capabilities.search({ query: 'x' })
        expect(calls).toHaveLength(1)
        const call = calls[0]
        expect(call?.url).toBe(
            'https://agent.example.com/agent/capabilities/search'
        )
        expect(call?.url).not.toContain('/agent/agent')
        expect(call?.headers.authorization).toBe(`Bearer ${PLAIN_TOKEN}`)
        expect(call?.headers['x-api-key']).toBeUndefined()
        expect(call?.redirect).toBe('error')
        expect(call?.signal).toBeInstanceOf(AbortSignal)
    })

    const statusCases = [
        {
            status: 401,
            code: 'UNAUTHORIZED',
            message:
                'The Deployer Agent API rejected the credential (401). Check DEPLOYER_API_TOKEN.',
        },
        {
            status: 403,
            code: 'FORBIDDEN',
            message:
                'The Deployer Agent API refused this request (403): the token lacks access to that resource or action.',
        },
        {
            status: 404,
            code: 'NOT_FOUND',
            message:
                'The Deployer Agent API has no such resource (404). The id may be wrong, or the token may not be allowed to see it.',
        },
        {
            status: 409,
            code: 'CONFLICT',
            message:
                'The Deployer Agent API reported a conflict (409): the resource changed or the action is not allowed in its current state. Re-read it and try again.',
        },
        {
            status: 429,
            code: 'TOO_MANY_REQUESTS',
            message:
                'The Deployer Agent API is rate-limiting requests (429). Wait and try again.',
        },
        {
            status: 500,
            code: 'INTERNAL_SERVER_ERROR',
            message:
                "The Deployer Agent API failed (500). Try again; if it persists, check the Agent API's logs.",
        },
        {
            status: 503,
            code: 'SERVICE_UNAVAILABLE',
            message:
                "The Deployer Agent API failed (503). Try again; if it persists, check the Agent API's logs.",
        },
    ] as const

    for (const testCase of statusCases) {
        it(`maps ${String(testCase.status)} to ${testCase.code} without echoing the upstream body`, async () => {
            const { fetchImpl } = recordFetch(
                () =>
                    new Response(
                        `upstream body token ${TOKEN} Authorization: Bearer ${TOKEN} upstream-secret-value`,
                        { status: testCase.status }
                    )
            )
            const client = createAgentClient({
                agentApiUrl: 'https://agent.example.com',
                token: TOKEN,
                fetchImpl,
            })

            const error = await captureError(() =>
                client.capabilities.search({ query: 'x' })
            )
            expect(error.name).toBe('ORPCError')
            expect(error.message).toBe(testCase.message)
            expect(error.message).not.toContain(TOKEN)
            expect(error.message).not.toContain('upstream body')
            const serialized = JSON.stringify(error)
            expect(serialized).not.toContain(TOKEN)
            expect(serialized).not.toContain('upstream body')
            expect(serialized).not.toContain('upstream-secret-value')
            expect(serialized).not.toContain('Authorization')
            const details = errorDetails(error)
            expect(details.code).toBe(testCase.code)
            expect(details.data.statusCode).toBe(testCase.status)
            expect(details.data.code).toBe(testCase.code)
        })
    }

    it('maps network failures to a safe network message without leaking the cause', async () => {
        const { fetchImpl } = recordFetch(() => {
            throw new Error(`connect ECONNREFUSED ${TOKEN} upstream-secret`)
        })
        const client = createAgentClient({
            agentApiUrl: 'https://agent.example.com',
            token: TOKEN,
            fetchImpl,
        })

        const error = await captureError(() =>
            client.capabilities.search({ query: 'x' })
        )
        expect(error.name).toBe('ORPCError')
        expect(error.message).toBe(
            'Could not reach the Deployer Agent API. Check DEPLOYER_AGENT_API_URL and that the Agent API is running.'
        )
        expect(error.message).not.toContain(TOKEN)
        expect(error.message).not.toContain('ECONNREFUSED')
        expect(JSON.stringify(error)).not.toContain(TOKEN)
        const details = errorDetails(error)
        expect(details.code).toBe('SERVICE_UNAVAILABLE')
        expect(details.data.statusCode).toBe(503)
    })

    it('maps a timed-out call to a safe timeout message', async () => {
        let observedSignal: AbortSignal | null | undefined
        const fetchImpl: FetchLikeCall = (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
                observedSignal = init.signal
                const signal = init.signal
                if (signal === undefined || signal === null) {
                    reject(new Error('missing abort signal'))
                    return
                }
                const fail = (): void => {
                    reject(new Error(`aborted ${TOKEN} upstream-secret`))
                }
                if (signal.aborted) {
                    fail()
                    return
                }
                signal.addEventListener('abort', fail, { once: true })
            })
        const client = createAgentClient({
            agentApiUrl: 'https://agent.example.com',
            token: TOKEN,
            fetchImpl,
            timeoutMs: 25,
        })

        const error = await captureError(() =>
            client.capabilities.search({ query: 'x' })
        )
        expect(observedSignal).toBeInstanceOf(AbortSignal)
        expect(error.name).toBe('ORPCError')
        expect(error.message).toBe(
            'The Deployer Agent API did not answer before the timeout.'
        )
        expect(error.message).not.toContain(TOKEN)
        expect(JSON.stringify(error)).not.toContain(TOKEN)
        expect(JSON.stringify(error)).not.toContain('upstream-secret')
        const details = errorDetails(error)
        expect(details.code).toBe('SERVICE_UNAVAILABLE')
        expect(details.data.statusCode).toBe(503)
    })
})
