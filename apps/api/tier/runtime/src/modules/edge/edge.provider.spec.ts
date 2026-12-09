import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    EdgeFunctionProviderPort,
    type EdgeDeployInput,
    type EdgeFunctionProviderShape,
} from './edge.provider'

const input: EdgeDeployInput = {
    function: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'handler',
        slug: 'handler',
        organizationId: 'org-1',
        projectId: '22222222-2222-4222-8222-222222222222',
        serviceId: null,
        runtime: 'javascript',
        route: '/handler',
        domain: 'api.example.com',
        sourceKind: 'inline',
        source: 'export default {}',
        envRefs: [{ key: 'API_URL', secretRef: null }],
    },
    version: 3,
    action: 'deploy',
    target: {
        route: '/handler',
        domain: 'api.example.com',
        runtime: 'javascript',
    },
}

function providerWith(
    fetch: ReturnType<typeof vi.fn>,
    env: Readonly<Record<string, string | undefined>>
) {
    return new EdgeFunctionProviderPort.live({
        fetch: fetch as unknown as typeof globalThis.fetch,
        env,
    })
}

function run(
    provider: EdgeFunctionProviderShape,
    deployInput: EdgeDeployInput = input
) {
    return Effect.runPromise(provider.deploy(deployInput))
}

describe('EdgeFunctionProviderPort', () => {
    it('refuses without a fetch when neither credential exists', async () => {
        const fetch = vi.fn()
        const outcome = await run(providerWith(fetch, {}))
        expect(outcome).toMatchObject({
            status: 'refused',
            reasonCode: 'not_configured',
        })
        expect(fetch).not.toHaveBeenCalled()
    })

    it('refuses when only the token exists', async () => {
        const fetch = vi.fn()
        const outcome = await run(
            providerWith(fetch, { EDGE_FUNCTIONS_TOKEN: 'token' })
        )
        expect(outcome).toMatchObject({
            status: 'refused',
            reasonCode: 'not_configured',
        })
        expect(fetch).not.toHaveBeenCalled()
    })

    it('posts the snapshot and reports deployed only for 2xx with { ok: true }', async () => {
        const fetch = vi.fn(() => Response.json({ ok: true }, { status: 202 }))
        const outcome = await run(
            providerWith(fetch, {
                EDGE_FUNCTIONS_ENDPOINT: 'https://edge.example.com/deploy',
                EDGE_FUNCTIONS_TOKEN: 'secret-token',
            })
        )
        expect(outcome).toEqual({
            status: 'deployed',
            detail: { statusCode: 202 },
        })
        expect(fetch).toHaveBeenCalledTimes(1)
        const [url, init] = fetch.mock.calls[0] as unknown as [
            string,
            { headers: Record<string, string>; body: string },
        ]
        expect(url).toBe('https://edge.example.com/deploy')
        expect(init.headers.authorization).toBe('Bearer secret-token')
        const body = JSON.parse(init.body) as {
            version: number
            action: string
            target: { route: string; domain: string; runtime: string }
            function: { id: string; envRefs: unknown[] }
        }
        expect(body.version).toBe(3)
        expect(body.action).toBe('deploy')
        expect(body.target).toEqual({
            route: '/handler',
            domain: 'api.example.com',
            runtime: 'javascript',
        })
        expect(body.function.id).toBe(input.function.id)
        expect(body.function.envRefs).toEqual([
            { key: 'API_URL', secretRef: null },
        ])
    })

    it('treats a 2xx without { ok: true } as invalid_response', async () => {
        const fetch = vi.fn(() =>
            Response.json({ deployed: true }, { status: 200 })
        )
        const outcome = await run(
            providerWith(fetch, {
                EDGE_FUNCTIONS_ENDPOINT: 'https://edge.example.com/deploy',
                EDGE_FUNCTIONS_TOKEN: 'secret-token',
            })
        )
        expect(outcome).toMatchObject({
            status: 'failed',
            reasonCode: 'invalid_response',
            detail: { statusCode: 200 },
        })
    })

    it('treats a non-JSON 2xx body as invalid_response', async () => {
        const fetch = vi.fn(
            () => new Response('<html>ok</html>', { status: 200 })
        )
        const outcome = await run(
            providerWith(fetch, {
                EDGE_FUNCTIONS_ENDPOINT: 'https://edge.example.com/deploy',
                EDGE_FUNCTIONS_TOKEN: 'secret-token',
            })
        )
        expect(outcome).toMatchObject({
            status: 'failed',
            reasonCode: 'invalid_response',
        })
    })

    it('treats a non-2xx response as provider_rejected with the status', async () => {
        const fetch = vi.fn(() => new Response('nope', { status: 503 }))
        const outcome = await run(
            providerWith(fetch, {
                EDGE_FUNCTIONS_ENDPOINT: 'https://edge.example.com/deploy',
                EDGE_FUNCTIONS_TOKEN: 'secret-token',
            })
        )
        expect(outcome).toMatchObject({
            status: 'failed',
            reasonCode: 'provider_rejected',
            detail: { statusCode: 503 },
        })
    })

    it('treats a thrown fetch as provider_unreachable', async () => {
        const fetch = vi.fn(() => {
            throw new Error('connection refused')
        })
        const outcome = await run(
            providerWith(fetch, {
                EDGE_FUNCTIONS_ENDPOINT: 'https://edge.example.com/deploy',
                EDGE_FUNCTIONS_TOKEN: 'secret-token',
            })
        )
        expect(outcome).toMatchObject({
            status: 'failed',
            reasonCode: 'provider_unreachable',
        })
    })

    it('reads the environment per call, not at construction', async () => {
        const env: Record<string, string | undefined> = {}
        const fetch = vi.fn(() => Response.json({ ok: true }, { status: 200 }))
        const provider = providerWith(fetch, env)
        const first = await run(provider)
        expect(first).toMatchObject({ status: 'refused' })
        expect(fetch).not.toHaveBeenCalled()

        env.EDGE_FUNCTIONS_ENDPOINT = 'https://edge.example.com/deploy'
        env.EDGE_FUNCTIONS_TOKEN = 'secret-token'
        const second = await run(provider)
        expect(second).toMatchObject({ status: 'deployed' })
        expect(fetch).toHaveBeenCalledTimes(1)
    })
})
