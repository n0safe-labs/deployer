import { describe, expect, it, vi } from 'vitest'

import {
    infisicalSecretsProviderConfigSchema,
    type InfisicalSecretsProviderConfig,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import { createInfisicalClient } from './infisical.client'

import type { ProviderHttpRequest, ProviderHttpResponse } from './provider-http'

function response(status: number, body: unknown): ProviderHttpResponse {
    const text = JSON.stringify(body)
    return {
        ok: status >= 200 && status < 300,
        status,
        text: () => Promise.resolve(text),
    }
}

function config(
    overrides: Partial<InfisicalSecretsProviderConfig> = {}
): InfisicalSecretsProviderConfig {
    return infisicalSecretsProviderConfigSchema.parse({
        type: 'infisical',
        enabled: true,
        name: 'infisical',
        siteUrl: 'https://infisical.test',
        projectId: 'project-1',
        environment: 'prod',
        authMethod: 'universal-auth',
        clientId: 'client-1',
        clientSecret: 'client-secret',
        ...overrides,
    })
}

function fakeTransport(
    handler: (request: ProviderHttpRequest) => ProviderHttpResponse
) {
    const calls: ProviderHttpRequest[] = []
    const transport = vi.fn((request: ProviderHttpRequest) => {
        calls.push(request)
        return Promise.resolve(handler(request))
    })
    return { transport, calls }
}

describe('Infisical client', () => {
    it('logs in, then reads one raw secret with the project, environment and path', async () => {
        const { transport, calls } = fakeTransport((request) => {
            if (request.url.endsWith('/api/v1/auth/universal-auth/login')) {
                return response(200, {
                    accessToken: 'access-token',
                    expiresIn: 300,
                })
            }
            return response(200, {
                secret: {
                    secretKey: 'DATABASE_PASSWORD',
                    secretValue: 's3cret',
                },
            })
        })
        const client = createInfisicalClient(config(), transport)

        await expect(
            client.resolve({
                provider: 'infisical',
                path: '/prod/database',
                key: 'DATABASE_PASSWORD',
            })
        ).resolves.toBe('s3cret')

        expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
            clientId: 'client-1',
            clientSecret: 'client-secret',
        })
        const read = calls[1]
        expect(read?.url).toContain('/api/v3/secrets/raw/DATABASE_PASSWORD?')
        const query = new URL(read?.url ?? 'https://x').searchParams
        expect(query.get('workspaceId')).toBe('project-1')
        expect(query.get('environment')).toBe('prod')
        expect(query.get('secretPath')).toBe('/prod/database')
        expect(read?.headers.authorization).toBe('Bearer access-token')
    })

    it('caches the universal-auth token across reads', async () => {
        const { transport, calls } = fakeTransport((request) =>
            request.url.endsWith('/login')
                ? response(200, {
                      accessToken: 'access-token',
                      expiresIn: 300,
                  })
                : response(200, { secret: { secretValue: 'v' } })
        )
        const client = createInfisicalClient(config(), transport)
        await client.resolve({
            provider: 'infisical',
            path: '/',
            key: 'A',
        })
        await client.resolve({
            provider: 'infisical',
            path: '/',
            key: 'B',
        })
        expect(
            calls.filter((call) => call.url.endsWith('/login'))
        ).toHaveLength(1)
    })

    it('uses a service token directly and never calls the login endpoint', async () => {
        const { transport, calls } = fakeTransport(() =>
            response(200, { secret: { secretValue: 'v' } })
        )
        const client = createInfisicalClient(
            config({
                authMethod: 'service-token',
                clientId: null,
                clientSecret: null,
                serviceToken: 'service-token',
            }),
            transport
        )
        await expect(
            client.resolve({ provider: 'infisical', path: '/', key: 'A' })
        ).resolves.toBe('v')
        expect(calls).toHaveLength(1)
        expect(calls[0]?.headers.authorization).toBe('Bearer service-token')
        expect(calls.some((call) => call.url.endsWith('/login'))).toBe(false)
    })

    it('caches a resolved value within the bounded TTL and refetches after it', async () => {
        let now = 1_000
        const { transport, calls } = fakeTransport((request) =>
            request.url.endsWith('/login')
                ? response(200, { accessToken: 't', expiresIn: 300 })
                : response(200, { secret: { secretValue: 's3cret' } })
        )
        const client = createInfisicalClient(config(), transport, {
            ttlMs: 5_000,
            now: () => now,
        })
        const reference = {
            provider: 'infisical' as const,
            path: '/prod',
            key: 'DATABASE_PASSWORD',
        }

        await expect(client.resolve(reference)).resolves.toBe('s3cret')
        await expect(client.resolve(reference)).resolves.toBe('s3cret')
        expect(calls).toHaveLength(2)

        now = 7_000
        await expect(client.resolve(reference)).resolves.toBe('s3cret')
        expect(calls).toHaveLength(3)
    })

    it('maps 404 to a missing key', async () => {
        const { transport } = fakeTransport((request) =>
            request.url.endsWith('/login')
                ? response(200, { accessToken: 't', expiresIn: 300 })
                : response(404, {})
        )
        const client = createInfisicalClient(config(), transport)
        await expect(
            client.resolve({ provider: 'infisical', path: '/', key: 'MISSING' })
        ).resolves.toBeNull()
    })

    it('previews key names only', async () => {
        const { transport, calls } = fakeTransport((request) =>
            request.url.endsWith('/login')
                ? response(200, { accessToken: 't', expiresIn: 300 })
                : response(200, {
                      secrets: [
                          { secretKey: 'B', secretValue: 'value-b' },
                          { secretKey: 'A', secretValue: 'value-a' },
                      ],
                  })
        )
        const client = createInfisicalClient(config(), transport)
        await expect(client.keys('/prod')).resolves.toEqual(['A', 'B'])
        expect(
            calls.some((call) => call.url.includes('/api/v3/secrets/raw?'))
        ).toBe(true)
    })

    it('reports a refused login with the status only', async () => {
        const { transport } = fakeTransport(() => response(401, {}))
        const client = createInfisicalClient(config(), transport)
        await expect(client.test()).rejects.toThrow(
            /universal-auth login was refused \(HTTP 401\)/
        )
        await expect(client.test()).rejects.not.toThrow(/client-secret/)
    })

    it('distinguishes a token that cannot list the root path', async () => {
        const { transport } = fakeTransport((request) =>
            request.url.endsWith('/login')
                ? response(200, { accessToken: 't', expiresIn: 300 })
                : response(403, {})
        )
        const client = createInfisicalClient(config(), transport)
        await expect(client.test()).rejects.toThrow(
            /accepted but cannot list secrets at \//
        )
    })
    it('updates a raw secret with PATCH and returns version metadata', async () => {
        const { transport, calls } = fakeTransport((request) => {
            if (request.url.endsWith('/login')) {
                return response(200, { accessToken: 't', expiresIn: 300 })
            }
            expect(request.method).toBe('PATCH')
            return response(200, { secret: { id: 'sec-1', version: 3 } })
        })
        const client = createInfisicalClient(config(), transport)
        await expect(
            client.writeSecret(
                {
                    provider: 'infisical',
                    path: '/prod',
                    key: 'DATABASE_PASSWORD',
                },
                'new-value'
            )
        ).resolves.toEqual({
            path: '/prod',
            key: 'DATABASE_PASSWORD',
            id: 'sec-1',
            version: '3',
        })
        const patch = calls.find((call) => call.method === 'PATCH')
        expect(patch?.url).toContain('/api/v3/secrets/raw/DATABASE_PASSWORD?')
        expect(JSON.parse(patch?.body ?? '{}')).toEqual({
            workspaceId: 'project-1',
            environment: 'prod',
            secretPath: '/prod',
            secretValue: 'new-value',
        })
    })

    it('creates a missing raw secret with POST after a 404 PATCH and names write refusals', async () => {
        const { transport, calls } = fakeTransport((request) => {
            if (request.url.endsWith('/login'))
                return response(200, { accessToken: 't', expiresIn: 300 })
            if (request.method === 'PATCH') return response(404, {})
            if (request.method === 'POST')
                return response(200, { secret: { id: 'sec-2', version: 1 } })
            return response(403, {})
        })
        const client = createInfisicalClient(config(), transport)
        await expect(
            client.writeSecret(
                { provider: 'infisical', path: '/prod', key: 'NEW_KEY' },
                'value'
            )
        ).resolves.toMatchObject({ id: 'sec-2', version: '1' })
        expect(calls.map((call) => call.method)).toContain('PATCH')
        expect(calls.map((call) => call.method)).toContain('POST')

        const refused = fakeTransport(() => response(403, {}))
        const denied = createInfisicalClient(
            config({
                authMethod: 'service-token',
                clientId: null,
                clientSecret: null,
                serviceToken: 'svc',
            }),
            refused.transport
        )
        await expect(
            denied.writeSecret(
                { provider: 'infisical', path: '/prod', key: 'K' },
                'value'
            )
        ).rejects.toThrow(/write API refused key 'K'/)
        await expect(
            denied.writeSecret(
                { provider: 'infisical', path: '/prod', key: 'K' },
                'value'
            )
        ).rejects.toThrow(/rotate it manually in Infisical/)
    })
})
