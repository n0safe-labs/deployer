import { describe, expect, it } from 'vitest'

import { parseSecretRef, resolveSecretRefs } from '../secret-ref/secret-ref'

import {
    GCP_ACCESS_TOKEN_ENV,
    gcpAccessTokenFromEnv,
    gcpSecretProvider,
} from './gcp-secret-provider'

import type { GcpFetch, GcpFetchResponse } from './gcp-secret-provider'
import type { SecretProvider } from '../secret-ref/secret-ref'

const PROJECT = 'regulated-prod'
const TOKEN = 'test-access-token'
const SECRET_VALUE = 'p@ssw0rd-ünïcode'

function base64Utf8(value: string): string {
    const bytes = new TextEncoder().encode(value)
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary)
}

function response(
    status: number,
    body: string,
    ok = status >= 200 && status < 300
): GcpFetchResponse {
    return { status, ok, text: () => Promise.resolve(body) }
}

function accessBody(value: string): string {
    return JSON.stringify({
        name: 'projects/p/secrets/s/versions/1',
        payload: { data: base64Utf8(value) },
    })
}

type Call = { readonly url: string; readonly headers: Record<string, string> }

function recordingFetch(
    handler: (call: Call) => GcpFetchResponse | Promise<GcpFetchResponse>
): { readonly fetch: GcpFetch; readonly calls: Call[] } {
    const calls: Call[] = []
    const fetch: GcpFetch = async (url, init) => {
        const call = { url, headers: init.headers }
        calls.push(call)
        return handler(call)
    }
    return { fetch, calls }
}

function providerWith(
    fetch: GcpFetch,
    extra: Partial<Parameters<typeof gcpSecretProvider>[0]> = {}
): SecretProvider {
    return gcpSecretProvider({
        project: PROJECT,
        getAccessToken: () => Promise.resolve(TOKEN),
        fetch,
        ...extra,
    })
}

describe('gcpSecretProvider', () => {
    it('reads latest by default and decodes payload.data as UTF-8', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(200, accessBody(SECRET_VALUE))
        )
        const provider = providerWith(fetch)

        await expect(
            provider.resolve({
                provider: 'gcp',
                key: 'payments-token',
                version: null,
            })
        ).resolves.toBe(SECRET_VALUE)

        expect(calls).toHaveLength(1)
        expect(calls[0]?.url).toBe(
            `https://secretmanager.googleapis.com/v1/projects/${PROJECT}/secrets/payments-token/versions/latest:access`
        )
        expect(calls[0]?.headers).toEqual({ authorization: `Bearer ${TOKEN}` })
    })

    it('honours an explicit version', async () => {
        const { fetch, calls } = recordingFetch(() =>
            response(200, accessBody('v3-value'))
        )
        const provider = providerWith(fetch)

        await provider.resolve({
            provider: 'gcp',
            key: 'db-password',
            version: '3',
        })
        expect(calls[0]?.url).toContain(
            '/secrets/db-password/versions/3:access'
        )
    })

    it('returns null for a 404 and for a key GCP cannot name', async () => {
        const { fetch } = recordingFetch(() =>
            response(404, '{"error":{"code":404}}')
        )
        const provider = providerWith(fetch)

        await expect(
            provider.resolve({ provider: 'gcp', key: 'absent', version: null })
        ).resolves.toBeNull()
        await expect(
            provider.resolve({
                provider: 'gcp',
                key: 'nested/key',
                version: null,
            })
        ).resolves.toBeNull()
    })

    it('throws a 403 that names provider, secret and version but not the value', async () => {
        const { fetch } = recordingFetch(() =>
            response(
                403,
                '{"error":{"code":403,"message":"Permission denied on secret"}}'
            )
        )
        const provider = providerWith(fetch)

        const error = await Promise.resolve(
            provider.resolve({
                provider: 'gcp',
                key: 'payments-token',
                version: '7',
            })
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(Error)
        const message = (error as Error).message
        expect(message).toContain('gcp:')
        expect(message).toContain("'payments-token'")
        expect(message).toContain("'7'")
        expect(message).toContain('403')
        expect(message).not.toContain(SECRET_VALUE)
        expect(message).not.toContain(TOKEN)
    })

    it('answers exists from the version resource (200 true, 404 false)', async () => {
        const { fetch, calls } = recordingFetch((call) =>
            call.url.includes('/versions/9')
                ? response(200, '{}')
                : response(404, '{}')
        )
        const provider = providerWith(fetch)

        await expect(
            provider.exists?.({
                provider: 'gcp',
                key: 'payments-token',
                version: '9',
            })
        ).resolves.toBe(true)
        await expect(
            provider.exists?.({
                provider: 'gcp',
                key: 'payments-token',
                version: null,
            })
        ).resolves.toBe(false)
        expect(calls[0]?.url).toBe(
            `https://secretmanager.googleapis.com/v1/projects/${PROJECT}/secrets/payments-token/versions/9`
        )
    })

    it('refuses when no credentials are configured', async () => {
        let fetched = false
        const { fetch } = recordingFetch(() => {
            fetched = true
            return response(200, accessBody('never'))
        })
        const provider = gcpSecretProvider({
            project: PROJECT,
            getAccessToken: gcpAccessTokenFromEnv({}),
            fetch,
        })

        await expect(
            provider.resolve({
                provider: 'gcp',
                key: 'payments-token',
                version: null,
            })
        ).rejects.toThrow(GCP_ACCESS_TOKEN_ENV)
        expect(fetched).toBe(false)
    })

    it('caches a token until its JWT exp', async () => {
        const expSeconds = Math.floor(Date.now() / 1000) + 3600
        const payload = Buffer.from(
            JSON.stringify({ exp: expSeconds })
        ).toString('base64url')
        const token = `header.${payload}.signature`
        let tokenReads = 0
        const { fetch } = recordingFetch(() =>
            response(200, accessBody('value'))
        )
        const provider = gcpSecretProvider({
            project: PROJECT,
            getAccessToken: () => {
                tokenReads += 1
                return Promise.resolve(token)
            },
            fetch,
        })

        await provider.resolve({ provider: 'gcp', key: 'a', version: null })
        await provider.resolve({ provider: 'gcp', key: 'b', version: null })
        expect(tokenReads).toBe(1)
    })

    it('does not cache a token that is not a JWT with an exp', async () => {
        let tokenReads = 0
        const { fetch } = recordingFetch(() =>
            response(200, accessBody('value'))
        )
        const provider = gcpSecretProvider({
            project: PROJECT,
            getAccessToken: () => {
                tokenReads += 1
                return Promise.resolve('opaque-token')
            },
            fetch,
        })

        await provider.resolve({ provider: 'gcp', key: 'a', version: null })
        await provider.resolve({ provider: 'gcp', key: 'b', version: null })
        expect(tokenReads).toBe(2)
    })

    it('resolves through resolveSecretRefs like any other provider', async () => {
        const { fetch } = recordingFetch(() =>
            response(200, accessBody('gsm-value'))
        )
        const resolved = await resolveSecretRefs(
            { API_TOKEN: 'secret://gcp/payments-token#2' },
            [providerWith(fetch)]
        )

        expect(resolved.issues).toEqual([])
        expect(resolved.values).toEqual({ API_TOKEN: 'gsm-value' })
    })
})

describe('gcp secret reference format', () => {
    it.each([
        [
            'secret://gcp/payments-token',
            { key: 'payments-token', version: null },
        ],
        ['secret://gcp/db-password#3', { key: 'db-password', version: '3' }],
    ])('parses %p', (value, expected) => {
        expect(parseSecretRef(value)).toMatchObject({
            provider: 'gcp',
            ...expected,
        })
    })
})
