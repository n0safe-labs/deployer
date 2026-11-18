import { describe, expect, it } from 'vitest'

import { setupOriginFromHost } from './setup-host'

describe('setupOriginFromHost', () => {
    it('maps the platform web host to the setup host', () => {
        expect(
            setupOriginFromHost('web.deployer.localhost', null)
        ).toBe('http://setup.deployer.localhost')
        expect(
            setupOriginFromHost('web.acme.deployer.localhost:3000', null)
        ).toBe('http://setup.acme.deployer.localhost')
    })

    it('keeps the forwarded scheme on a real domain', () => {
        expect(setupOriginFromHost('web.example.com', 'https')).toBe(
            'https://setup.example.com'
        )
        expect(setupOriginFromHost('web.example.com', null)).toBe(
            'https://setup.example.com'
        )
    })

    it('refuses to invent a host it was not given', () => {
        expect(setupOriginFromHost(null, 'https')).toBeNull()
        expect(setupOriginFromHost('console.example.com', 'https')).toBeNull()
    })
})
