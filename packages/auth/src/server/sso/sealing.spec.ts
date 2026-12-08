import { describe, expect, it } from 'vitest'

import {
    isSealedSsoSecret,
    openSsoSecret,
    sealSsoSecret,
    SsoSecretUnreadable,
} from './sealing'

describe('SSO secret sealing', () => {
    it('round-trips a secret and produces a versioned envelope', () => {
        const sealed = sealSsoSecret('platform-secret', 'client-secret')
        expect(isSealedSsoSecret(sealed)).toBe(true)
        expect(sealed).not.toContain('client-secret')
        expect(openSsoSecret('platform-secret', sealed)).toBe('client-secret')
    })

    it('produces a different envelope each time (fresh IV)', () => {
        expect(sealSsoSecret('p', 's')).not.toBe(sealSsoSecret('p', 's'))
    })

    it('fails closed with a rotated-away key or a tampered envelope', () => {
        const sealed = sealSsoSecret('old', 's')
        expect(() => openSsoSecret('new', sealed)).toThrow(SsoSecretUnreadable)
        const parts = sealed.split('.')
        const tampered = [parts[0], parts[1], parts[2], 'AAAA'].join('.')
        expect(() => openSsoSecret('old', tampered)).toThrow(
            SsoSecretUnreadable
        )
    })

    it('refuses an empty platform secret', () => {
        expect(() => sealSsoSecret('', 's')).toThrow(/platform secret is empty/)
    })
})
