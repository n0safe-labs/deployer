import { describe, expect, it, vi } from 'vitest'

import {
    vaultSecretsProviderConfigSchema,
    type VaultSecretsProviderConfig,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import { createVaultClient } from './vault.client'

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
    overrides: Partial<VaultSecretsProviderConfig> = {}
): VaultSecretsProviderConfig {
    return vaultSecretsProviderConfigSchema.parse({
        type: 'vault',
        enabled: true,
        name: 'vault',
        address: 'https://vault.test',
        namespace: 'platform',
        mount: 'secret',
        authMethod: 'token',
        token: 'vault-token',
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

describe('Vault KV v2 client', () => {
    it('reads a field with the token, namespace and encoded path', async () => {
        const { transport, calls } = fakeTransport(() =>
            response(200, { data: { data: { password: 's3cret' } } })
        )
        const client = createVaultClient(config(), transport)

        await expect(
            client.resolve({
                provider: 'vault',
                mount: 'secret',
                path: 'prod/database',
                key: 'password',
            })
        ).resolves.toBe('s3cret')

        expect(calls).toHaveLength(1)
        expect(calls[0]).toMatchObject({
            url: 'https://vault.test/v1/secret/data/prod/database',
            method: 'GET',
        })
        expect(calls[0]?.headers).toMatchObject({
            'x-vault-token': 'vault-token',
            'x-vault-namespace': 'platform',
        })
    })

    it('caches a resolved value within the bounded TTL and refetches after it', async () => {
        let now = 1_000
        const { transport, calls } = fakeTransport(() =>
            response(200, { data: { data: { password: 's3cret' } } })
        )
        const client = createVaultClient(config(), transport, {
            ttlMs: 5_000,
            now: () => now,
        })
        const reference = {
            provider: 'vault' as const,
            mount: 'secret',
            path: 'prod/db',
            key: 'password',
        }

        await expect(client.resolve(reference)).resolves.toBe('s3cret')
        await expect(client.resolve(reference)).resolves.toBe('s3cret')
        expect(calls).toHaveLength(1)

        now = 7_000
        await expect(client.resolve(reference)).resolves.toBe('s3cret')
        expect(calls).toHaveLength(2)
    })

    it('maps 404 to a missing key and never substitutes an empty value', async () => {
        const { transport } = fakeTransport(() => response(404, {}))
        const client = createVaultClient(config(), transport)
        await expect(
            client.resolve({
                provider: 'vault',
                mount: 'secret',
                path: 'prod/missing',
                key: 'password',
            })
        ).resolves.toBeNull()
    })

    it('refuses a mount that does not match the saved configuration', async () => {
        const { transport } = fakeTransport(() => response(200, {}))
        const client = createVaultClient(config(), transport)
        await expect(
            client.resolve({
                provider: 'vault',
                mount: 'other',
                path: 'prod/db',
                key: 'password',
            })
        ).rejects.toThrow(/configured for mount 'secret'/)
    })

    it('names the missing field and never echoes another field value', async () => {
        const { transport } = fakeTransport(() =>
            response(200, { data: { data: { user: 'admin' } } })
        )
        const client = createVaultClient(config(), transport)
        await expect(
            client.resolve({
                provider: 'vault',
                mount: 'secret',
                path: 'prod/db',
                key: 'password',
            })
        ).rejects.toThrow(/has no field 'password'/)
        await expect(
            client.resolve({
                provider: 'vault',
                mount: 'secret',
                path: 'prod/db',
                key: 'password',
            })
        ).rejects.not.toThrow(/admin/)
    })

    it('previews key names only, never the field values', async () => {
        const { transport } = fakeTransport(() =>
            response(200, {
                data: { data: { password: 's3cret', user: 'admin' } },
            })
        )
        const client = createVaultClient(config(), transport)
        await expect(client.keys('prod/db')).resolves.toEqual([
            'password',
            'user',
        ])
    })

    it('logs in with AppRole once and reuses the token across reads', async () => {
        const { transport, calls } = fakeTransport((request) => {
            if (request.url.endsWith('/v1/auth/approle/login')) {
                return response(200, {
                    auth: { client_token: 'approle-token', lease_duration: 60 },
                })
            }
            return response(200, { data: { data: { password: 's3cret' } } })
        })
        const client = createVaultClient(
            config({
                authMethod: 'approle',
                token: null,
                roleId: 'role-1',
                roleSecretId: 'secret-id',
            }),
            transport
        )

        await client.resolve({
            provider: 'vault',
            mount: 'secret',
            path: 'a',
            key: 'password',
        })
        await client.resolve({
            provider: 'vault',
            mount: 'secret',
            path: 'b',
            key: 'password',
        })

        const logins = calls.filter((call) =>
            call.url.endsWith('/v1/auth/approle/login')
        )
        expect(logins).toHaveLength(1)
        expect(logins[0]).toMatchObject({
            method: 'POST',
            headers: { 'x-vault-namespace': 'platform' },
        })
        expect(JSON.parse(logins[0]?.body ?? '{}')).toEqual({
            role_id: 'role-1',
            secret_id: 'secret-id',
        })
        expect(calls[1]?.headers['x-vault-token']).toBe('approle-token')
    })

    it('tests the saved token and reports the Vault version', async () => {
        const { transport, calls } = fakeTransport((request) =>
            request.url.endsWith('/v1/sys/health')
                ? response(200, { version: '1.18.2', sealed: false })
                : response(200, {})
        )
        const client = createVaultClient(config(), transport)
        await expect(client.test()).resolves.toEqual({ version: '1.18.2' })
        expect(
            calls.some((call) =>
                call.url.endsWith('/v1/auth/token/lookup-self')
            )
        ).toBe(true)
    })

    it('reports an AppRole refusal without leaking the secret id', async () => {
        const { transport } = fakeTransport(() => response(403, {}))
        const client = createVaultClient(
            config({
                authMethod: 'approle',
                token: null,
                roleId: 'role-1',
                roleSecretId: 'super-secret-id',
            }),
            transport
        )
        await expect(client.test()).rejects.toThrow(
            /AppRole login was refused \(HTTP 403\)/
        )
        await expect(client.test()).rejects.not.toThrow(/super-secret-id/)
    })
    it('writes a KV v2 secret with POST and returns the new version', async () => {
        const { transport, calls } = fakeTransport(() =>
            response(200, { data: { version: 7 } })
        )
        const client = createVaultClient(config(), transport)

        await expect(
            client.writeSecret('prod/database', { password: 'new-value' })
        ).resolves.toEqual({
            mount: 'secret',
            path: 'prod/database',
            version: 7,
        })

        expect(calls).toHaveLength(1)
        expect(calls[0]).toMatchObject({
            url: 'https://vault.test/v1/secret/data/prod/database',
            method: 'POST',
            headers: { 'x-vault-token': 'vault-token' },
        })
        expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
            data: { password: 'new-value' },
        })
    })

    it('reads KV v2 version metadata and reports write refusals with the manual path', async () => {
        const { transport } = fakeTransport((request) =>
            request.method === 'GET'
                ? response(200, {
                      data: {
                          current_version: 7,
                          versions: { '6': {}, '7': {} },
                      },
                  })
                : response(403, {})
        )
        const client = createVaultClient(config(), transport)
        await expect(client.versionMetadata('prod/database')).resolves.toEqual({
            currentVersion: 7,
            versions: [6, 7],
        })
        await expect(
            client.writeSecret('prod/database', { password: 'v' })
        ).rejects.toThrow(
            /write API refused secret 'prod\/database' \(HTTP 403\)/
        )
        await expect(
            client.writeSecret('prod/database', { password: 'v' })
        ).rejects.toThrow(/rotate it manually in Vault/)
    })
})
