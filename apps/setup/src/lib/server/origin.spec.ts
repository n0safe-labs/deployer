import { describe, expect, it } from 'vitest'

import { absoluteOnOrigin, publicOrigin } from './origin'

const headers = (entries: Record<string, string>) => ({
    get: (name: string) => entries[name.toLowerCase()] ?? null,
})
const FALLBACK = 'http://127.0.0.1:3016'

describe('publicOrigin', () => {
    it('uses the host the browser used, behind the ingress', () => {
        expect(
            publicOrigin(
                headers({ host: 'setup.deployer.localhost' }),
                FALLBACK
            )
        ).toBe('http://setup.deployer.localhost')
    })

    it('prefers the forwarded host and scheme, first entry of a chain', () => {
        expect(
            publicOrigin(
                headers({
                    host: 'container:3016',
                    'x-forwarded-host': 'setup.acme.example, proxy.internal',
                    'x-forwarded-proto': 'https, http',
                }),
                FALLBACK
            )
        ).toBe('https://setup.acme.example')
    })

    it('keeps a port', () => {
        expect(
            publicOrigin(headers({ host: '127.0.0.1:3016' }), FALLBACK)
        ).toBe('http://127.0.0.1:3016')
    })

    it('falls back when there is no usable host', () => {
        expect(publicOrigin(headers({}), FALLBACK)).toBe(FALLBACK)
        expect(publicOrigin(headers({ host: '' }), FALLBACK)).toBe(FALLBACK)
    })

    it('ignores a header that smuggles a URL or a path into the host', () => {
        for (const evil of [
            'evil.example/path',
            'a b',
            'https://evil.example',
            'evil.example@x',
        ]) {
            expect(
                publicOrigin(headers({ 'x-forwarded-host': evil }), FALLBACK)
            ).toBe(FALLBACK)
        }
    })

    it('ignores an unknown scheme', () => {
        expect(
            publicOrigin(
                headers({
                    host: 'setup.deployer.localhost',
                    'x-forwarded-proto': 'javascript',
                }),
                FALLBACK
            )
        ).toBe('http://setup.deployer.localhost')
    })
})

describe('absoluteOnOrigin', () => {
    it('resolves a path on the public origin, so a redirect is never relative', () => {
        const url = absoluteOnOrigin(
            '/',
            headers({ host: 'setup.deployer.localhost' }),
            FALLBACK
        )
        expect(url.toString()).toBe('http://setup.deployer.localhost/')
        expect(
            absoluteOnOrigin(
                '/?tab=2',
                headers({ host: 'setup.deployer.localhost' }),
                FALLBACK
            ).search
        ).toBe('?tab=2')
    })
})
