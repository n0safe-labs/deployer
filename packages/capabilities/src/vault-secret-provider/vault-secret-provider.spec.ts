import { describe, expect, it } from 'vitest'

import { parseSecretRef, resolveSecretRefs } from '../secret-ref/secret-ref'

import {
    DEFAULT_VAULT_FIELD,
    VAULT_ADDR_ENV,
    VAULT_TOKEN_ENV,
    vaultSecretProvider,
} from './vault-secret-provider'

import type { VaultFetch, VaultFetchResponse } from './vault-secret-provider'
import type { SecretProvider, SecretRef } from '../secret-ref/secret-ref'

const ADDRESS = 'https://vault.test'
const TOKEN = 'test-vault-token'
const SECRET_VALUE = 'p@ssw0rd-ünïcode'

function response(
    status: number,
    body: string,
    ok = status >= 200 && status < 300
): VaultFetchResponse {
    return { status, ok, text: () => Promise.resolve(body) }
}

function kvBody(fields: Record<string, unknown>): string {
    return JSON.stringify({
        request_id: 'req',
        data: {
            data: fields,
            metadata: { version: 3 },
        },
    })
}

type Call = { readonly url: string; readonly headers: Record<string, string> }

function recordingFetch(
    handler: (call: Call) => VaultFetchResponse | Promise<VaultFetchResponse>
): { readonly fetch: VaultFetch; readonly calls: Call[] } {
    const calls: Call[] = []
    const fetch: VaultFetch = async (url, init) => {
        const call = { url, headers: init.headers }
        calls.push(call)
        return handler(call)
    }
    return { fetch, calls }
}

function providerWith(
    fetch: VaultFetch,
    extra: Partial<Parameters<typeof vaultSecretProvider>[0]> = {}
): SecretProvider {
    return vaultSecretProvider({
        address: ADDRESS,
        token: TOKEN,
        fetch,
        ...extra,
    })
}

function ref(version: string | null = null, key = 'prod/db'): SecretRef {
    return { provider: 'vault', key, version }
}

describe('vaultSecretProvider', () => {
    it('reads the default field at the latest version', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(200, kvBody({ value: SECRET_VALUE }))
        )

        await expect(providerWith(fetch).resolve(ref())).resolves.toBe(
            SECRET_VALUE
        )

        expect(calls).toHaveLength(1)
        expect(calls[0]?.url).toBe(`${ADDRESS}/v1/secret/data/prod/db`)
        expect(calls[0]?.headers).toEqual({ 'X-Vault-Token': TOKEN })
    })

    it('reads an explicit field and KV version from #<field>@<version>', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(200, kvBody({ password: 'v3-value' }))
        )
        const provider = providerWith(fetch)

        await expect(provider.resolve(ref('password@3'))).resolves.toBe(
            'v3-value'
        )
        expect(calls[0]?.url).toBe(
            `${ADDRESS}/v1/secret/data/prod/db?version=3`
        )
    })

    it('uses a configured mount and percent-encodes each path segment', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(200, kvBody({ value: 'mounted' }))
        )
        const provider = providerWith(fetch, { mount: 'team-kv' })

        await expect(
            provider.resolve({ provider: 'vault', key: 'a b/c', version: null })
        ).resolves.toBe('mounted')
        expect(calls[0]?.url).toBe(`${ADDRESS}/v1/team-kv/data/a%20b/c`)
    })

    it('converts a primitive field value to a string', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, kvBody({ port: 5432 }))
        )

        await expect(providerWith(fetch).resolve(ref('port'))).resolves.toBe(
            '5432'
        )
    })

    it('throws a missing-field error that names the path and field', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, kvBody({ password: SECRET_VALUE }))
        )

        const error = await Promise.resolve(
            providerWith(fetch).resolve(ref('apiKey', 'prod/db'))
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(Error)
        const message = (error as Error).message
        expect(message).toContain("secret 'prod/db'")
        expect(message).toContain("has no field 'apiKey'")
        expect(message).not.toContain(SECRET_VALUE)
    })

    it('returns null for a 404', async () => {
        const { fetch } = recordingFetch(() => response(404, '{"errors":[]}'))

        await expect(
            providerWith(fetch).resolve(ref('password'))
        ).resolves.toBeNull()
    })

    it('throws a non-2xx error with the status and Vault detail but no token', async () => {
        const { fetch } = recordingFetch(() =>
            response(403, '{"errors":["permission denied"]}')
        )

        const error = await Promise.resolve(
            providerWith(fetch).resolve(ref('password@7'))
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(Error)
        const message = (error as Error).message
        expect(message).toContain("secret 'prod/db'")
        expect(message).toContain("version '7'")
        expect(message).toContain('HTTP 403')
        expect(message).toContain('permission denied')
        expect(message).not.toContain(TOKEN)
        expect(message).not.toContain(SECRET_VALUE)
    })

    it('throws an actionable network error without the token', async () => {
        const { fetch } = recordingFetch(() => {
            throw new TypeError('fetch failed')
        })

        const error = await Promise.resolve(
            providerWith(fetch).resolve(ref('password'))
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(Error)
        const message = (error as Error).message
        expect(message).toContain('could not reach Vault')
        expect(message).toContain(ADDRESS)
        expect(message).toContain('fetch failed')
        expect(message).not.toContain(TOKEN)
    })

    it.each(['password@latest', 'password@', '@3'])(
        'refuses the invalid version selector %p',
        async (selector) => {
            const { fetch, calls } = recordingFetch(() =>
                response(200, kvBody({ password: 'never' }))
            )

            await expect(
                providerWith(fetch).resolve(ref(selector))
            ).rejects.toThrow('positive integer version')
            expect(calls).toHaveLength(0)
        }
    )

    it('refuses a path with a . or .. segment instead of reading it', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(200, kvBody({ value: 'never' }))
        )
        const provider = providerWith(fetch)

        await expect(
            provider.resolve(ref(null, '../outside'))
        ).resolves.toBeNull()
        await expect(
            provider.resolve(ref(null, 'prod/../outside'))
        ).resolves.toBeNull()
        expect(calls).toHaveLength(0)
    })

    it('answers exists from the data endpoint (200 true, 404 false)', async () => {
        const { fetch } = recordingFetch((call) =>
            call.url.includes('/missing')
                ? response(404, '{"errors":[]}')
                : response(200, '{}')
        )
        const provider = providerWith(fetch)

        await expect(provider.exists?.(ref(null, 'present'))).resolves.toBe(
            true
        )
        await expect(provider.exists?.(ref(null, 'missing'))).resolves.toBe(
            false
        )
    })

    it('resolves through resolveSecretRefs like any other provider', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, kvBody({ password: 'vault-value' }))
        )
        const resolved = await resolveSecretRefs(
            { API_TOKEN: 'secret://vault/prod/db#password@3' },
            [providerWith(fetch)]
        )

        expect(resolved.issues).toEqual([])
        expect(resolved.values).toEqual({ API_TOKEN: 'vault-value' })
    })

    it('requires an address and a token', () => {
        expect(() =>
            vaultSecretProvider({ address: '', token: TOKEN })
        ).toThrow(VAULT_ADDR_ENV)
        expect(() =>
            vaultSecretProvider({ address: ADDRESS, token: '  ' })
        ).toThrow(VAULT_TOKEN_ENV)
        expect(() =>
            vaultSecretProvider({
                address: 'vault.test',
                token: TOKEN,
            })
        ).toThrow('http(s)')
    })
})

describe('vault secret reference format', () => {
    it('uses the provider-defined label as the field, with an optional @version', () => {
        expect(parseSecretRef('secret://vault/prod/db')).toEqual({
            provider: 'vault',
            key: 'prod/db',
            version: null,
        })
        expect(parseSecretRef('secret://vault/prod/db#password')).toEqual({
            provider: 'vault',
            key: 'prod/db',
            version: 'password',
        })
        expect(parseSecretRef('secret://vault/prod/db#password@3')).toEqual({
            provider: 'vault',
            key: 'prod/db',
            version: 'password@3',
        })
        expect(DEFAULT_VAULT_FIELD).toBe('value')
    })
})
