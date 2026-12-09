import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    CdnPurgeProviderPort,
    type CdnPurgeInput,
    type CdnPurgeProviderShape,
} from './cdn.provider'

const input: CdnPurgeInput = {
    host: 'www.example.com',
    kind: 'path',
    targets: ['/assets/*'],
}

function providerWith(
    fetch: ReturnType<typeof vi.fn>,
    env: Readonly<Record<string, string | undefined>>
) {
    return new CdnPurgeProviderPort.live({
        fetch: fetch as unknown as typeof globalThis.fetch,
        env,
    })
}

function run(
    provider: CdnPurgeProviderShape,
    purgeInput: CdnPurgeInput = input
) {
    return Effect.runPromise(provider.purge(purgeInput))
}

describe('CdnPurgeProviderPort', () => {
    it('refuses without a fetch when the credentials are absent', async () => {
        const fetch = vi.fn()
        const provider = providerWith(fetch, {})
        const outcome = await run(provider)
        expect(outcome).toMatchObject({
            status: 'refused',
            reasonCode: 'not_configured',
        })
        expect(provider.configured()).toBe(false)
        expect(fetch).not.toHaveBeenCalled()
    })

    it('sends the host, kind and targets and reports purged only on 2xx', async () => {
        const fetch = vi.fn(() =>
            Response.json({ accepted: true }, { status: 200 })
        )
        const provider = providerWith(fetch, {
            CDN_PURGE_ENDPOINT: 'https://cdn.example.com/purge',
            CDN_PURGE_TOKEN: 'secret-token',
        })
        const outcome = await run(provider)
        expect(outcome).toEqual({
            status: 'purged',
            detail: { statusCode: 200 },
        })
        expect(provider.configured()).toBe(true)
        const [url, init] = fetch.mock.calls[0] as unknown as [
            string,
            { headers: Record<string, string>; body: string },
        ]
        expect(url).toBe('https://cdn.example.com/purge')
        expect(init.headers.authorization).toBe('Bearer secret-token')
        expect(JSON.parse(init.body)).toEqual({
            host: 'www.example.com',
            kind: 'path',
            targets: ['/assets/*'],
        })
    })

    it('treats a non-2xx response as provider_rejected with the status', async () => {
        const fetch = vi.fn(() => new Response('nope', { status: 403 }))
        const outcome = await run(
            providerWith(fetch, {
                CDN_PURGE_ENDPOINT: 'https://cdn.example.com/purge',
                CDN_PURGE_TOKEN: 'secret-token',
            })
        )
        expect(outcome).toMatchObject({
            status: 'failed',
            reasonCode: 'provider_rejected',
            detail: { statusCode: 403 },
        })
    })

    it('treats a thrown fetch as provider_unreachable', async () => {
        const fetch = vi.fn(() => {
            throw new Error('dns lookup failed')
        })
        const outcome = await run(
            providerWith(fetch, {
                CDN_PURGE_ENDPOINT: 'https://cdn.example.com/purge',
                CDN_PURGE_TOKEN: 'secret-token',
            })
        )
        expect(outcome).toMatchObject({
            status: 'failed',
            reasonCode: 'provider_unreachable',
        })
    })

    it('reads the environment per call, not at construction', async () => {
        const env: Record<string, string | undefined> = {}
        const fetch = vi.fn(() => new Response('ok', { status: 204 }))
        const provider = providerWith(fetch, env)
        expect(await run(provider)).toMatchObject({ status: 'refused' })
        expect(fetch).not.toHaveBeenCalled()

        env.CDN_PURGE_ENDPOINT = 'https://cdn.example.com/purge'
        env.CDN_PURGE_TOKEN = 'secret-token'
        expect(await run(provider)).toMatchObject({ status: 'purged' })
        expect(fetch).toHaveBeenCalledTimes(1)
    })
})
