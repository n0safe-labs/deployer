import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeUpgradeReleaseSource } from './upgrade.source'

const originalFetch = globalThis.fetch

afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
})

describe('the release document source', () => {
    it('prefers the comma-separated channel indexes and deduplicates them', () => {
        const source = makeUpgradeReleaseSource({
            indexUrls:
                ' https://releases.example/stable.json , https://releases.example/canary.json ',
            manifestUrl: 'https://releases.example/release-manifest.json',
        })

        expect(source.urls).toEqual([
            'https://releases.example/stable.json',
            'https://releases.example/canary.json',
        ])
    })

    it('falls back to the single manifest URL', () => {
        const source = makeUpgradeReleaseSource({
            manifestUrl: 'https://releases.example/release-manifest.json',
        })

        expect(source.urls).toEqual([
            'https://releases.example/release-manifest.json',
        ])
    })

    it('returns the body of a 2xx response', async () => {
        globalThis.fetch = vi.fn(() =>
            Promise.resolve(
                new Response('{"channel":"stable"}', { status: 200 })
            )
        ) as unknown as typeof fetch
        const source = makeUpgradeReleaseSource({
            manifestUrl: 'https://releases.example/stable.json',
        })

        await expect(
            source.read('https://releases.example/stable.json')
        ).resolves.toEqual({ ok: true, text: '{"channel":"stable"}' })
    })

    it('reports an HTTP failure and a network failure as not read', async () => {
        globalThis.fetch = vi.fn(() =>
            Promise.resolve(new Response('', { status: 503 }))
        ) as unknown as typeof fetch
        const source = makeUpgradeReleaseSource({
            manifestUrl: 'https://releases.example/stable.json',
        })

        await expect(
            source.read('https://releases.example/stable.json')
        ).resolves.toEqual({ ok: false, reason: 'HTTP 503' })

        globalThis.fetch = vi.fn(() =>
            Promise.reject(new Error('connection refused'))
        ) as unknown as typeof fetch

        await expect(
            source.read('https://releases.example/stable.json')
        ).resolves.toEqual({ ok: false, reason: 'connection refused' })
    })
})
